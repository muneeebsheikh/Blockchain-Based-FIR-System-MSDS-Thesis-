/**
 * End-to-end integrity test suite for the System Test Document (STD) table.
 * Drives the running backend (batch mode) over HTTP, tampers rows directly in PostgreSQL like an insider would,
 * and writes the results to docs/results/integrity-tests-<timestamp>.{md,json}.
 *
 * Usage: npx tsx scripts/integrity-tests.ts [campaignSize=20] [seed]
 * Needs: chain + deployed contract, backend in batch mode, seeded users. Waits for one real batch.
 */
import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { Contract, JsonRpcProvider, Wallet, id as keccakId } from "ethers";
import { canonicalizePayload, firContentHash, type FirPayload } from "../src/lib/hashCanonical.js";

const API = process.env.API_URL ?? "http://localhost:4000";
const RPC = process.env.RPC_URL ?? "http://127.0.0.1:8545";
const PASS = "ChangeMe123!";
/** Hardhat default account #1: funded locally but never added as an anchorer. */
const OUTSIDER_KEY = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d";
const campaignSize = Number(process.argv[2] ?? 20);
const seed = Number(process.argv[3] ?? Date.now() % 1_000_000);

const prisma = new PrismaClient();

type Result = { id: string; area: string; scenario: string; expected: string; actual: string; pass: boolean };
const results: Result[] = [];

function record(id: string, area: string, scenario: string, expected: string, actual: string, pass: boolean) {
  results.push({ id, area, scenario, expected, actual, pass });
  console.log(`${pass ? "PASS" : "FAIL"} ${id} ${scenario}\n      expected: ${expected}\n      actual:   ${actual}`);
}

function mulberry32(a: number) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(seed);

async function http(method: string, url: string, token?: string, body?: unknown) {
  const res = await fetch(`${API}${url}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text };
  }
  return { status: res.status, body: json };
}

async function login(email: string) {
  const r = await http("POST", "/api/auth/login", undefined, { email, password: PASS });
  if (r.status !== 200) throw new Error(`login ${email}: HTTP ${r.status}`);
  return r.body.token as string;
}

async function submit(token: string, n: string) {
  return http("POST", "/api/firs", token, {
    title: `Integrity test ${n}`,
    description: `Complainant Ali Raza reports incident ${n} for the automated integrity test suite.`,
    locationText: "Test location",
  });
}

type Backup = { description: string; canonicalPayloadJson: string; contentHash: string; integrityStatus: string };
const backups = new Map<string, Backup>();

async function tamper(firId: string, mode: "naive" | "smart") {
  const fir = await prisma.fir.findUniqueOrThrow({ where: { id: firId } });
  if (!backups.has(firId)) {
    backups.set(firId, {
      description: fir.description,
      canonicalPayloadJson: fir.canonicalPayloadJson,
      contentHash: fir.contentHash,
      integrityStatus: fir.integrityStatus,
    });
  }
  const forged = fir.description.replace(/Ali Raza/g, "Bilal Khan") + " [altered]";
  if (mode === "naive") {
    await prisma.fir.update({ where: { id: firId }, data: { description: forged } });
    return;
  }
  const payload: FirPayload = { ...(JSON.parse(fir.canonicalPayloadJson) as FirPayload), description: forged };
  await prisma.fir.update({
    where: { id: firId },
    data: { description: forged, canonicalPayloadJson: canonicalizePayload(payload), contentHash: firContentHash(payload) },
  });
}

async function restore(firId: string) {
  const b = backups.get(firId);
  if (!b) return;
  const fir = await prisma.fir.findUniqueOrThrow({ where: { id: firId } });
  await prisma.fir.update({
    where: { id: firId },
    data: {
      description: b.description,
      canonicalPayloadJson: b.canonicalPayloadJson,
      contentHash: b.contentHash,
      integrityStatus: fir.chainBlockNumber == null ? "PENDING" : "OK",
    },
  });
  backups.delete(firId);
}

async function waitAnchored(ids: string[], maxMs: number) {
  const start = Date.now();
  while (Date.now() - start < maxMs) {
    const rows = await prisma.fir.findMany({ where: { id: { in: ids } }, select: { chainBlockNumber: true } });
    if (rows.every((r) => r.chainBlockNumber != null)) return Date.now() - start;
    await new Promise((r) => setTimeout(r, 2000));
  }
  return null;
}

async function main() {
  const health = (await http("GET", "/health")).body;
  if (!health?.ok || health.anchorMode !== "batch") {
    throw new Error(`Backend must be healthy and in batch mode (got ${JSON.stringify(health)})`);
  }
  console.log(`Integrity tests: campaignSize=${campaignSize}, seed=${seed}\n`);
  const citizen = await login("citizen@local.test");
  const officer = await login("officer@local.test");
  const other = (await http("POST", "/api/auth/register", undefined, {
    email: `tester-${Date.now()}@local.test`,
    password: PASS,
  })).body.token as string;

  // ---- Registration, validation and access control ----
  const a = await submit(citizen, "A (honest)");
  const okCreate =
    a.status === 201 && a.body.status === "PENDING" && !!a.body.receipt?.signature && a.body.chainTxHash == null;
  record("TC-01", "Registration", "Citizen registers an FIR in batch mode",
    "201, status PENDING, signed receipt, no transaction yet",
    `${a.status}, status ${a.body.status}, receipt ${a.body.receipt?.signature ? "signed" : "missing"}, tx ${a.body.chainTxHash ?? "none"}`,
    okCreate);

  const bad = await http("POST", "/api/firs", citizen, { title: "x", description: "short" });
  record("TC-02", "Validation", "FIR with too-short title and description", "400 Bad Request", String(bad.status), bad.status === 400);

  const noAuth = await http("POST", "/api/firs", undefined, { title: "No token", description: "Should be rejected." });
  record("TC-03", "Access control", "Submit FIR without a token", "401 Unauthorized", String(noAuth.status), noAuth.status === 401);

  const citizenList = await http("GET", "/api/firs", citizen);
  record("TC-04", "Access control", "Citizen opens the officer FIR queue", "403 Forbidden", String(citizenList.status), citizenList.status === 403);

  const officerSubmit = await submit(officer, "by officer");
  record("TC-05", "Access control", "Officer uses the citizen registration endpoint", "403 Forbidden", String(officerSubmit.status), officerSubmit.status === 403);

  const foreign = await http("GET", `/api/firs/mine/${a.body.id}`, other);
  record("TC-06", "Access control", "Citizen opens another citizen's FIR", "404 Not Found", String(foreign.status), foreign.status === 404);

  // ---- Receipts and the pending window ----
  const rv = (await http("POST", "/api/receipts/verify", undefined, a.body.receipt)).body;
  record("TC-07", "Receipt", "Public verification of a fresh receipt (pending)",
    "signature valid, signer = system, FIR found, hash matches, not yet anchored",
    `signature ${rv.signatureValid && rv.signerMatchesSystem}, found ${rv.firFound}, hash ${rv.hashMatchesCurrentRecord}, anchored ${rv.anchored}`,
    rv.signatureValid && rv.signerMatchesSystem && rv.firFound && rv.hashMatchesCurrentRecord && rv.anchored === false);

  const forgedReceipt = { ...a.body.receipt, contentHash: keccakId("forged content") };
  const fv = (await http("POST", "/api/receipts/verify", undefined, forgedReceipt)).body;
  record("TC-08", "Receipt", "Receipt whose fingerprint was edited by the holder",
    "signature does not match the system signer",
    `signer matches ${fv.signerMatchesSystem}`, fv.signerMatchesSystem === false);

  const pv = (await http("POST", `/api/firs/${a.body.id}/verify`, officer)).body;
  record("TC-09", "Pending window", "Officer verifies an FIR awaiting its batch",
    "PENDING (mode pending), not TAMPERED", `${pv.integrityStatus} (${pv.verificationMode})`,
    pv.integrityStatus === "PENDING" && pv.verificationMode === "pending");

  const c = await submit(citizen, "C (naive pending tamper)");
  await tamper(c.body.id, "naive");
  const cv = (await http("POST", `/api/firs/${c.body.id}/verify`, officer)).body;
  record("TC-10", "Pending window", "Text edited in the database while pending (hash untouched)",
    "TAMPERED: columns no longer match the hashed JSON", `${cv.integrityStatus}, columns match ${cv.rowMatchesCanonicalPayload}`,
    cv.integrityStatus === "TAMPERED" && cv.rowMatchesCanonicalPayload === false);
  await restore(c.body.id);

  const b = await submit(citizen, "B (smart pending tamper)");
  await tamper(b.body.id, "smart");

  const campaign: string[] = [];
  const created = await Promise.all(Array.from({ length: campaignSize }, (_, i) => submit(citizen, `campaign ${i + 1}`)));
  for (const r of created) if (r.status === 201) campaign.push(r.body.id);

  // ---- Batch anchoring ----
  const all = [a.body.id, b.body.id, c.body.id, ...campaign];
  console.log(`\nWaiting for the batch worker to anchor ${all.length} FIRs...`);
  const waited = await waitAnchored(all, 10 * 60_000);
  const rows = await prisma.fir.findMany({ where: { id: { in: all } }, select: { merkleRoot: true, chainTxHash: true } });
  const roots = new Set(rows.map((r) => r.merkleRoot));
  const txs = new Set(rows.map((r) => r.chainTxHash));
  record("TC-11", "Batch anchoring", `Worker anchors ${all.length} pending FIRs`,
    "all anchored, sharing Merkle roots and transactions",
    waited == null ? "not anchored within 10 minutes" : `anchored after ${(waited / 1000).toFixed(0)} s in ${txs.size} transaction(s), ${roots.size} root(s)`,
    waited != null && txs.size < all.length);

  const av = (await http("POST", `/api/firs/${a.body.id}/verify`, officer)).body;
  record("TC-12", "Verification", "Officer verifies an unaltered anchored FIR",
    "OK (merkle_batch), proof valid, root on chain",
    `${av.integrityStatus} (${av.verificationMode}), proof ${av.merkleProofValid}, root on chain ${av.batchAnchoredOnChain}`,
    av.integrityStatus === "OK" && av.verificationMode === "merkle_batch" && av.merkleProofValid && av.batchAnchoredOnChain);

  const ctz = (await http("POST", `/api/firs/mine/${a.body.id}/verify`, citizen)).body;
  record("TC-13", "Verification", "Citizen verifies their own anchored FIR", "OK", String(ctz.integrityStatus), ctz.integrityStatus === "OK");

  const cv2 = (await http("POST", `/api/firs/${c.body.id}/verify`, officer)).body;
  record("TC-14", "Verification", "FIR restored after a pending tamper is anchored and verified", "OK", String(cv2.integrityStatus), cv2.integrityStatus === "OK");

  // ---- Tampering after anchoring ----
  await tamper(a.body.id, "naive");
  const an = (await http("POST", `/api/firs/${a.body.id}/verify`, officer)).body;
  record("TC-15", "Tamper detection", "Text edited after anchoring (hash untouched)",
    "TAMPERED", `${an.integrityStatus}, columns match ${an.rowMatchesCanonicalPayload}`, an.integrityStatus === "TAMPERED");
  await restore(a.body.id);

  await tamper(a.body.id, "smart");
  const as = (await http("POST", `/api/firs/${a.body.id}/verify`, officer)).body;
  record("TC-16", "Tamper detection", "Text, JSON and hash rewritten consistently after anchoring",
    "TAMPERED: Merkle proof fails against the on-chain root", `${as.integrityStatus}, proof ${as.merkleProofValid}`,
    as.integrityStatus === "TAMPERED" && as.merkleProofValid === false);
  await restore(a.body.id);
  const ar = (await http("POST", `/api/firs/${a.body.id}/verify`, officer)).body;
  record("TC-17", "Tamper detection", "Original record restored and verified again", "OK", String(ar.integrityStatus), ar.integrityStatus === "OK");

  const bv = (await http("POST", `/api/firs/${b.body.id}/verify`, officer)).body;
  const br = (await http("POST", "/api/receipts/verify", undefined, b.body.receipt)).body;
  record("TC-18", "Pending window", "Consistent rewrite before anchoring (forged hash was batched)",
    "database-to-chain check OK (known limit); receipt check detects the change",
    `officer verify ${bv.integrityStatus}; receipt signature ${br.signatureValid && br.signerMatchesSystem}, receipt hash matches ${br.anchoredHashMatchesReceipt}`,
    bv.integrityStatus === "OK" && br.signatureValid && br.signerMatchesSystem && br.anchoredHashMatchesReceipt === false);
  await restore(b.body.id);

  // ---- Contract permissioning ----
  const provider = new JsonRpcProvider(RPC);
  const outsider = new Wallet(OUTSIDER_KEY, provider);
  const contract = new Contract(
    process.env.FIR_CONTRACT_ADDRESS!,
    ["function anchorBatch(bytes32 merkleRoot, string batchId)", "error NotAnchorer(address account)"],
    outsider,
  );
  let revertName = "no revert";
  try {
    await contract.anchorBatch.staticCall(keccakId("outsider root"), "outsider");
  } catch (e: any) {
    revertName = e?.revert?.name ?? e?.shortMessage ?? String(e);
  }
  record("TC-19", "Permissioning", "Unauthorised account calls anchorBatch on the contract",
    "reverted with NotAnchorer", revertName, revertName === "NotAnchorer");

  // ---- Randomised tamper campaign ----
  const plan = campaign.map((fid) => {
    const r = rand();
    return { fid, mode: r < 0.25 ? "naive" : r < 0.5 ? "smart" : "none" } as const;
  });
  for (const p of plan) if (p.mode !== "none") await tamper(p.fid, p.mode);
  let tp = 0, fn = 0, fp = 0, tn = 0;
  for (const p of plan) {
    const v = (await http("POST", `/api/firs/${p.fid}/verify`, officer)).body;
    const flagged = v.integrityStatus === "TAMPERED";
    if (p.mode !== "none") flagged ? tp++ : fn++;
    else flagged ? fp++ : tn++;
  }
  for (const p of plan) await restore(p.fid);
  const tampered = tp + fn;
  record("TC-20", "Tamper campaign", `${campaign.length} anchored FIRs, random naive/smart tampers (seed ${seed})`,
    "every tampered FIR flagged, no honest FIR flagged",
    `detected ${tp}/${tampered} tampered (${tampered ? ((100 * tp) / tampered).toFixed(1) : "n/a"}%), false positives ${fp}/${fp + tn}`,
    fn === 0 && fp === 0 && tampered > 0);

  writeReport({ tp, fn, fp, tn });
}

function writeReport(campaign: { tp: number; fn: number; fp: number; tn: number }) {
  const outDir = process.env.RESULTS_DIR ?? path.join(process.cwd(), "..", "docs", "results");
  fs.mkdirSync(outDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const passed = results.filter((r) => r.pass).length;
  const json = { generatedAt: new Date().toISOString(), seed, campaignSize, passed, total: results.length, campaign, results };
  fs.writeFileSync(path.join(outDir, `integrity-tests-${stamp}.json`), JSON.stringify(json, null, 2));
  const esc = (s: string) => s.replace(/\|/g, "\\|");
  const md = [
    `# Integrity test results`,
    ``,
    `Generated ${json.generatedAt}. Seed ${seed}, campaign size ${campaignSize}. **${passed}/${results.length} passed.**`,
    ``,
    `| ID | Area | Scenario | Expected | Actual | Result |`,
    `|---|---|---|---|---|---|`,
    ...results.map((r) => `| ${r.id} | ${r.area} | ${esc(r.scenario)} | ${esc(r.expected)} | ${esc(r.actual)} | ${r.pass ? "Pass" : "Fail"} |`),
    ``,
  ].join("\n");
  const mdFile = path.join(outDir, `integrity-tests-${stamp}.md`);
  fs.writeFileSync(mdFile, md);
  console.log(`\n${passed}/${results.length} passed. Results: ${mdFile}`);
  if (passed !== results.length) process.exitCode = 1;
}

main()
  .catch(async (e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(async () => {
    for (const fid of [...backups.keys()]) await restore(fid).catch(() => undefined);
    await prisma.$disconnect();
  });
