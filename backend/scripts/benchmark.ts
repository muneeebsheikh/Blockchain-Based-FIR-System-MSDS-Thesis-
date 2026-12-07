/**
 * M7 benchmark runner. Fully isolated from the demo stack: starts its own Hardhat node (port 8546, one block every
 * 2 s by default), uses a separate PostgreSQL database (<db>_bench) and runs the backend on port 4100.
 *
 * Experiments:
 *   e1  registration latency, throughput and time-to-anchored for ANCHOR_MODE none / single / batch
 *   e2  gas per FIR versus batch size (contract level) and Merkle tree timings
 *   e3  verification latency (single hash, Merkle batch, pending, public receipt); runs at the end of e1
 *   e4  batch interval versus pending time, batch size and gas per FIR (steady arrivals)
 *   e5  randomised tamper campaign through the integrity suite
 *   e6  fault injection: chain outage (batch and single mode), backend crash while pending and during a flush
 *   e7  JMeter cross-check of registration load (benchmarks/jmeter/fir-registration.jmx, run in Docker; opt-in)
 *
 * Usage (from code/backend): npx tsx scripts/benchmark.ts [--only e1,e2,...] [--quick] [--block-ms 2000]
 *                                                        [--rpc http://host:port --key 0x...] [--label name]
 * --rpc uses an existing chain (for example Besu) instead of starting Hardhat; block time is then the chain's own.
 * Output: code/benchmarks/results/<timestamp>[-label]/ (CSV files, summary.md, summary.json, logs).
 */
import "dotenv/config";
import { execSync, spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PrismaClient } from "@prisma/client";
import { Contract, ContractFactory, JsonRpcProvider, NonceManager, Wallet, hexlify, randomBytes } from "ethers";
import { buildMerkleTree, merkleProofsForLeaves, verifyMerkleProof } from "../src/lib/merkle.js";

const backendDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const codeRoot = path.resolve(backendDir, "..");
const contractsDir = path.join(codeRoot, "contracts");

const HARDHAT_KEY0 = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const CHAIN_PORT = 8546;
const PROXY_PORT = 8547;
const API_PORT = 4100;
const API = `http://127.0.0.1:${API_PORT}`;
const PASS = "ChangeMe123!";

// ---------- arguments ----------
const argv = process.argv.slice(2);
const arg = (name: string) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
};
const quick = argv.includes("--quick");
const only = new Set((arg("only") ?? "e1,e2,e3,e4,e5,e6").split(",").map((s) => s.trim()));
const blockMs = Number(arg("block-ms") ?? 2000);
const externalRpc = arg("rpc");
const deployerKey = arg("key") ?? HARDHAT_KEY0;
const label = arg("label");
const RPC = externalRpc ?? `http://127.0.0.1:${CHAIN_PORT}`;
const useHardhat = !externalRpc;

const cfg = {
  e1Requests: quick ? 32 : 64,
  e1Concurrency: [1, 8, 32],
  e1BatchInterval: 10,
  e3Samples: quick ? 15 : 30,
  e4Intervals: quick ? [10, 30] : [10, 30, 60],
  e4DurationS: quick ? 45 : 90,
  e4ArrivalMs: 1000,
  e5Campaign: quick ? 40 : 100,
  e2Sizes: [1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024],
  e2SingleMax: 64,
  e6OutageS: 40,
  e7Image: "alpine/jmeter:5.6.3",
  e7Threads: [8, 32],
  e7RequestsPerRun: 64,
};

const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
const outDir = path.join(codeRoot, "benchmarks", "results", label ? `${stamp}-${label}` : stamp);
fs.mkdirSync(outDir, { recursive: true });

// ---------- helpers ----------
const children: ChildProcess[] = [];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const log = (s: string) => console.log(`[${new Date().toLocaleTimeString()}] ${s}`);

function pct(values: number[], p: number) {
  if (!values.length) return NaN;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))]!;
}
const mean = (v: number[]) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : NaN);
const max = (v: number[]) => (v.length ? Math.max(...v) : NaN);
const r1 = (n: number) => (Number.isFinite(n) ? Math.round(n * 10) / 10 : "");
const median = (v: number[]) => pct(v, 50);

function writeCsv(name: string, rows: Record<string, unknown>[]) {
  if (!rows.length) return;
  const cols = Object.keys(rows[0]!);
  const esc = (v: unknown) => {
    const s = v == null ? "" : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const body = [cols.join(","), ...rows.map((r) => cols.map((c) => esc(r[c])).join(","))].join("\n");
  fs.writeFileSync(path.join(outDir, name), body + "\n");
}

async function rpc(method: string, params: unknown[] = []) {
  const res = await fetch(RPC, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const body = (await res.json()) as { result?: unknown; error?: { message: string } };
  if (body.error) throw new Error(`${method}: ${body.error.message}`);
  return body.result;
}

async function setBlockTime(ms: number) {
  if (!useHardhat) return;
  if (ms <= 0) {
    await rpc("evm_setIntervalMining", [0]);
    await rpc("evm_setAutomine", [true]);
  } else {
    await rpc("evm_setAutomine", [false]);
    await rpc("evm_setIntervalMining", [ms]);
  }
}

async function http(method: string, url: string, token?: string, body?: unknown) {
  const res = await fetch(`${API}${url}`, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json: any;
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

function firBody(tag: string, i: number) {
  return {
    title: `Benchmark ${tag} #${i}`,
    description:
      `Complainant reports that on the evening of the incident a motorcycle parked outside a shop in Saddar was ` +
      `taken by two unidentified men. Witnesses saw them leave towards the main road. Reference ${tag}-${i}. ` +
      `The complainant requests registration of an FIR and recovery of the vehicle.`,
    locationText: "Saddar Bazaar, Rawalpindi",
    incidentAt: new Date().toISOString(),
  };
}

function portInUse(port: number) {
  try {
    const out = execSync(`netstat -ano -p tcp`, { encoding: "utf8" });
    return new RegExp(`[:.]${port}\\s+\\S+\\s+LISTENING`).test(out);
  } catch {
    return false;
  }
}

// ---------- environment ----------
function benchDatabaseUrl() {
  const u = new URL(process.env.DATABASE_URL!);
  const db = u.pathname.replace(/^\//, "") || "fir";
  u.pathname = `/${db.endsWith("_bench") ? db : `${db}_bench`}`;
  return u.toString();
}
const benchDbUrl = benchDatabaseUrl();
const prisma = new PrismaClient({ datasources: { db: { url: benchDbUrl } } });
let contractAddress = "";
let chainId = 0;

async function prepareDatabase() {
  log(`Preparing benchmark database ${new URL(benchDbUrl).pathname.slice(1)}`);
  const env = { ...process.env, DATABASE_URL: benchDbUrl };
  execSync("npx prisma migrate deploy", { cwd: backendDir, env, stdio: ["ignore", "ignore", "inherit"] });
  execSync("npx tsx prisma/seed.ts", { cwd: backendDir, env, stdio: ["ignore", "ignore", "inherit"] });
  if (!new URL(benchDbUrl).pathname.endsWith("_bench")) throw new Error("Refusing to clear a non-benchmark database");
  await prisma.$executeRawUnsafe(`TRUNCATE "AuditLog", "Fir"`);
}

async function startChain() {
  if (!useHardhat) {
    log(`Using external chain at ${RPC}`);
    return;
  }
  if (portInUse(CHAIN_PORT)) throw new Error(`Port ${CHAIN_PORT} is in use; stop whatever is running there.`);
  log(`Starting Hardhat node on port ${CHAIN_PORT}`);
  const fd = fs.openSync(path.join(outDir, "hardhat-node.log"), "a");
  const cli = path.join(contractsDir, "node_modules", "hardhat", "internal", "cli", "cli.js");
  const child = spawn(process.execPath, [cli, "node", "--port", String(CHAIN_PORT)], {
    cwd: contractsDir,
    stdio: ["ignore", fd, fd],
  });
  children.push(child);
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    try {
      await rpc("eth_chainId");
      return;
    } catch {
      await sleep(1000);
    }
  }
  throw new Error("Hardhat node did not start");
}

async function deployContract() {
  const provider = new JsonRpcProvider(RPC, undefined, { cacheTimeout: -1 });
  const wallet = new Wallet(deployerKey, provider);
  const artifact = JSON.parse(
    fs.readFileSync(path.join(contractsDir, "artifacts", "contracts", "FIRAnchor.sol", "FIRAnchor.json"), "utf8"),
  );
  const contract = await new ContractFactory(artifact.abi, artifact.bytecode, wallet).deploy();
  await contract.waitForDeployment();
  contractAddress = await contract.getAddress();
  chainId = Number((await provider.getNetwork()).chainId);
  log(`FIRAnchor deployed at ${contractAddress} (chainId ${chainId})`);
  return { provider, artifact };
}

let backend: ChildProcess | null = null;

async function startBackend(mode: "none" | "single" | "batch", intervalS: number, tag: string, rpcUrl = RPC) {
  if (portInUse(API_PORT)) throw new Error(`Port ${API_PORT} is in use.`);
  const fd = fs.openSync(path.join(outDir, `backend-${tag}.log`), "a");
  backend = spawn(process.execPath, ["--import", "tsx", "src/index.ts"], {
    cwd: backendDir,
    stdio: ["ignore", fd, fd],
    env: {
      ...process.env,
      PORT: String(API_PORT),
      DATABASE_URL: benchDbUrl,
      RPC_URL: rpcUrl,
      CHAIN_ID: String(chainId),
      FIR_CONTRACT_ADDRESS: contractAddress,
      SIGNER_PRIVATE_KEY: deployerKey,
      ANCHOR_MODE: mode,
      BATCH_INTERVAL_SECONDS: String(intervalS),
      BATCH_MAX_SIZE: "64",
    },
  });
  children.push(backend);
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    if (backend.exitCode != null) throw new Error(`Backend (${tag}) exited; see backend-${tag}.log`);
    try {
      const h = await http("GET", "/health");
      if (h.status === 200 && h.body.ok) return;
    } catch {
      /* not up yet */
    }
    await sleep(500);
  }
  throw new Error(`Backend (${tag}) did not become healthy`);
}

async function stopBackend(hard = false) {
  if (!backend) return;
  const b = backend;
  backend = null;
  b.kill(hard ? "SIGKILL" : "SIGTERM");
  for (let i = 0; i < 40 && b.exitCode == null && b.signalCode == null; i++) await sleep(250);
  for (let i = 0; i < 40 && portInUse(API_PORT); i++) await sleep(250);
}

/** Takes leftover PENDING rows out of the worker's queue so the next batch run measures only its own FIRs. */
async function parkPending() {
  await prisma.$executeRawUnsafe(
    `UPDATE "Fir" SET "integrityStatus" = 'BENCH_PARKED' WHERE "integrityStatus" = 'PENDING' AND "chainBlockNumber" IS NULL`,
  );
}

async function waitAnchored(ids: string[], maxMs: number) {
  const deadline = Date.now() + maxMs;
  while (Date.now() < deadline) {
    const n = await prisma.fir.count({ where: { id: { in: ids }, chainBlockNumber: { not: null } } });
    if (n === ids.length) return true;
    await sleep(1000);
  }
  return false;
}

const gasCache = new Map<string, number>();
async function gasOf(provider: JsonRpcProvider, tx: string) {
  if (!gasCache.has(tx)) {
    const rc = await provider.getTransactionReceipt(tx);
    gasCache.set(tx, rc ? Number(rc.gasUsed) : NaN);
  }
  return gasCache.get(tx)!;
}

// ---------- E1 + E3 ----------
type Sent = { i: number; latencyMs: number; status: number; id?: string; receipt?: unknown };

async function closedLoop(token: string, total: number, concurrency: number, tag: string) {
  let next = 0;
  const rows: Sent[] = [];
  const t0 = performance.now();
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      for (;;) {
        const i = next++;
        if (i >= total) return;
        const s = performance.now();
        const r = await http("POST", "/api/firs", token, firBody(tag, i));
        rows.push({ i, latencyMs: performance.now() - s, status: r.status, id: r.body.id, receipt: r.body.receipt });
      }
    }),
  );
  return { rows, wallMs: performance.now() - t0 };
}

async function experimentRegistration(provider: JsonRpcProvider) {
  log("E1: registration latency, throughput and time to anchored");
  const raw: Record<string, unknown>[] = [];
  const summary: Record<string, unknown>[] = [];
  const gasRows: Record<string, unknown>[] = [];
  const idsByMode: Record<string, string[]> = { none: [], single: [], batch: [] };
  const receipts: unknown[] = [];

  for (const mode of ["single", "batch", "none"] as const) {
    if (mode === "batch") await parkPending();
    await startBackend(mode, cfg.e1BatchInterval, `e1-${mode}`);
    const citizen = await login("citizen@local.test");
    const maxC = Math.max(...cfg.e1Concurrency);
    const warm = await closedLoop(citizen, maxC, maxC, `warmup-${mode}`);
    if (mode === "batch") await waitAnchored(warm.rows.map((r) => r.id!).filter(Boolean), 120_000);

    for (const c of cfg.e1Concurrency) {
      log(`  ${mode}, concurrency ${c}, ${cfg.e1Requests} requests`);
      const { rows, wallMs } = await closedLoop(citizen, cfg.e1Requests, c, `${mode}-c${c}`);
      const okRows = rows.filter((r) => r.status === 201 && r.id);
      const ids = okRows.map((r) => r.id!);
      idsByMode[mode]!.push(...ids);
      if (mode === "batch") receipts.push(...okRows.map((r) => r.receipt));

      if (mode === "batch" && !(await waitAnchored(ids, 180_000))) log("  warning: not all batch FIRs anchored");
      const dbRows = await prisma.fir.findMany({
        where: { id: { in: ids } },
        select: { id: true, createdAt: true, anchoredAt: true, chainTxHash: true, chainBlockNumber: true },
      });
      const byId = new Map(dbRows.map((d) => [d.id, d]));
      const txCounts = new Map<string, number>();
      for (const d of dbRows) if (d.chainTxHash) txCounts.set(d.chainTxHash, (txCounts.get(d.chainTxHash) ?? 0) + 1);
      for (const [tx, n] of txCounts) {
        const gas = await gasOf(provider, tx);
        gasRows.push({ experiment: "e1", mode, concurrency: c, txHash: tx, firsInTx: n, gasUsed: gas, gasPerFir: r1(gas / n) });
      }

      const finality: number[] = [];
      for (const r of rows) {
        const d = r.id ? byId.get(r.id) : undefined;
        const anchorMs = d?.anchoredAt ? d.anchoredAt.getTime() - d.createdAt.getTime() : null;
        if (anchorMs != null) finality.push(anchorMs);
        raw.push({
          mode, concurrency: c, request: r.i, status: r.status, latencyMs: r1(r.latencyMs),
          msToAnchored: anchorMs ?? "", txHash: d?.chainTxHash ?? "", block: d?.chainBlockNumber ?? "",
        });
      }
      const lat = rows.map((r) => r.latencyMs);
      const gasPerFir = [...txCounts].map(([tx, n]) => (gasCache.get(tx) ?? NaN) / n);
      summary.push({
        mode, concurrency: c, requests: rows.length, ok: okRows.length, errors: rows.length - okRows.length,
        wallMs: Math.round(wallMs), throughputPerS: r1((okRows.length / wallMs) * 1000),
        latencyMeanMs: r1(mean(lat)), latencyP50Ms: r1(pct(lat, 50)), latencyP95Ms: r1(pct(lat, 95)), latencyP99Ms: r1(pct(lat, 99)),
        anchoredP50Ms: r1(pct(finality, 50)), anchoredP95Ms: r1(pct(finality, 95)), anchoredMaxMs: r1(max(finality)),
        transactions: txCounts.size, gasPerFirMean: r1(mean(gasPerFir)),
      });
    }

    if (mode === "none" && only.has("e3")) await experimentVerification(idsByMode, receipts);
    await stopBackend();
  }
  writeCsv("e1_registration_raw.csv", raw);
  writeCsv("e1_registration_summary.csv", summary);
  writeCsv("e1_gas_observed.csv", gasRows);
  return summary;
}

let e3Summary: Record<string, unknown>[] = [];
async function experimentVerification(idsByMode: Record<string, string[]>, receipts: unknown[]) {
  log("E3: verification latency");
  const officer = await login("officer@local.test");
  const raw: Record<string, unknown>[] = [];
  const sets: [string, string[]][] = [
    ["single_hash", idsByMode.single!.slice(0, cfg.e3Samples)],
    ["merkle_batch", idsByMode.batch!.slice(0, cfg.e3Samples)],
    ["pending", idsByMode.none!.slice(0, cfg.e3Samples)],
  ];
  for (const [kind, ids] of sets) {
    for (const id of ids) {
      const s = performance.now();
      const r = await http("POST", `/api/firs/${id}/verify`, officer);
      raw.push({ kind, latencyMs: r1(performance.now() - s), status: r.status, result: r.body.integrityStatus, mode: r.body.verificationMode });
    }
  }
  for (const receipt of receipts.slice(0, cfg.e3Samples)) {
    const s = performance.now();
    const r = await http("POST", "/api/receipts/verify", undefined, receipt);
    const ok = r.body.signatureValid && r.body.signerMatchesSystem && r.body.anchoredHashMatchesReceipt;
    raw.push({ kind: "public_receipt", latencyMs: r1(performance.now() - s), status: r.status, result: ok ? "OK" : "MISMATCH", mode: "receipt" });
  }
  writeCsv("e3_verification_raw.csv", raw);
  e3Summary = ["single_hash", "merkle_batch", "pending", "public_receipt"].map((kind) => {
    const rows = raw.filter((r) => r.kind === kind);
    const lat = rows.map((r) => Number(r.latencyMs));
    return {
      kind, samples: rows.length, expectedResultCount: rows.filter((r) => r.result === (kind === "pending" ? "PENDING" : "OK")).length,
      latencyMeanMs: r1(mean(lat)), latencyP50Ms: r1(pct(lat, 50)), latencyP95Ms: r1(pct(lat, 95)),
    };
  });
  writeCsv("e3_verification_summary.csv", e3Summary);
}

// ---------- E2 ----------
async function experimentGas(provider: JsonRpcProvider, abi: unknown[]) {
  log("E2: gas versus batch size and Merkle timings");
  await setBlockTime(0);
  const signer = new NonceManager(new Wallet(deployerKey, provider));
  const contract = new Contract(contractAddress, abi as any, signer);
  const singleGas: number[] = [];
  const rows: Record<string, unknown>[] = [];

  for (const n of cfg.e2Sizes) {
    const leaves = Array.from({ length: n }, () => hexlify(randomBytes(32)));
    const buildMs: number[] = [];
    for (let k = 0; k < 3; k++) {
      const s = performance.now();
      buildMerkleTree(leaves);
      buildMs.push(performance.now() - s);
    }
    const proofRuns = n <= 256 ? 3 : 1;
    const proofMs: number[] = [];
    let items: ReturnType<typeof merkleProofsForLeaves> | null = null;
    for (let k = 0; k < proofRuns; k++) {
      const s = performance.now();
      items = merkleProofsForLeaves(leaves);
      proofMs.push(performance.now() - s);
    }
    const proofLen = Math.max(...items!.items.map((it) => it.proof.length));
    const vs = performance.now();
    for (let k = 0; k < 1000; k++) verifyMerkleProof(items!.items[0]!.leaf, items!.items[0]!.proof, items!.root);
    const verifyUs = ((performance.now() - vs) / 1000) * 1000;

    const btx = await contract.anchorBatch(items!.root, randomUUID());
    const batchGas = Number((await btx.wait()).gasUsed);

    let singleTotal: number;
    let measured = n <= cfg.e2SingleMax;
    if (measured) {
      const txs = [];
      for (let k = 0; k < n; k++) txs.push(await contract.anchor(hexlify(randomBytes(32)), randomUUID()));
      const rcs = await Promise.all(txs.map((t) => t.wait()));
      const gas = rcs.map((rc) => Number(rc.gasUsed));
      singleGas.push(...gas);
      singleTotal = gas.reduce((a, b) => a + b, 0);
    } else {
      singleTotal = Math.round(mean(singleGas) * n);
    }
    rows.push({
      batchSize: n, singleTotalGas: singleTotal, singleMeasured: measured, batchTxGas: batchGas,
      gasPerFirSingle: r1(singleTotal / n), gasPerFirBatch: r1(batchGas / n),
      savingPct: r1((1 - batchGas / singleTotal) * 100), transactionsSingle: n, transactionsBatch: 1,
      proofLength: proofLen, treeBuildMs: Math.round(median(buildMs) * 1000) / 1000, allProofsMs: r1(median(proofMs)),
      verifyProofUs: r1(verifyUs),
    });
    log(`  n=${n}: batch ${batchGas} gas, single ${singleTotal} gas${measured ? "" : " (extrapolated)"}, proofs ${r1(median(proofMs))} ms`);
  }
  writeCsv("e2_gas_vs_batch.csv", rows);
  await setBlockTime(blockMs);
  return rows;
}

// ---------- E4 ----------
async function experimentInterval(provider: JsonRpcProvider) {
  log("E4: batch interval versus pending time");
  const raw: Record<string, unknown>[] = [];
  const summary: Record<string, unknown>[] = [];
  for (const interval of cfg.e4Intervals) {
    await parkPending();
    await startBackend("batch", interval, `e4-${interval}s`);
    const citizen = await login("citizen@local.test");
    log(`  interval ${interval} s: one FIR every ${cfg.e4ArrivalMs} ms for ${cfg.e4DurationS} s`);
    const pending: Promise<{ status: number; body: any }>[] = [];
    const end = Date.now() + cfg.e4DurationS * 1000;
    let i = 0;
    while (Date.now() < end) {
      pending.push(http("POST", "/api/firs", citizen, firBody(`e4-${interval}`, i++)));
      await sleep(cfg.e4ArrivalMs);
    }
    const ids = (await Promise.all(pending)).filter((r) => r.status === 201).map((r) => r.body.id as string);
    await waitAnchored(ids, (interval + 90) * 1000);
    const dbRows = await prisma.fir.findMany({
      where: { id: { in: ids } },
      select: { createdAt: true, anchoredAt: true, batchId: true, chainTxHash: true },
    });
    const pend: number[] = [];
    const batches = new Map<string, { n: number; tx: string }>();
    for (const d of dbRows) {
      const ms = d.anchoredAt ? d.anchoredAt.getTime() - d.createdAt.getTime() : null;
      if (ms != null) pend.push(ms);
      if (d.batchId && d.chainTxHash) batches.set(d.batchId, { n: (batches.get(d.batchId)?.n ?? 0) + 1, tx: d.chainTxHash });
      raw.push({ intervalS: interval, msToAnchored: ms ?? "", batchId: d.batchId ?? "" });
    }
    let totalGas = 0;
    for (const b of batches.values()) totalGas += await gasOf(provider, b.tx);
    const sizes = [...batches.values()].map((b) => b.n);
    summary.push({
      intervalS: interval, firs: ids.length, anchored: pend.length, batches: batches.size,
      meanBatchSize: r1(mean(sizes)), pendingMeanS: r1(mean(pend) / 1000), pendingP50S: r1(pct(pend, 50) / 1000),
      pendingP95S: r1(pct(pend, 95) / 1000), pendingMaxS: r1(max(pend) / 1000), gasPerFir: r1(totalGas / pend.length),
    });
    await stopBackend();
  }
  writeCsv("e4_interval_raw.csv", raw);
  writeCsv("e4_interval_summary.csv", summary);
  return summary;
}

// ---------- E5 ----------
async function experimentTamper() {
  log(`E5: tamper campaign (${cfg.e5Campaign} FIRs)`);
  await parkPending();
  await startBackend("batch", cfg.e1BatchInterval, "e5");
  const env = {
    ...process.env,
    API_URL: API,
    DATABASE_URL: benchDbUrl,
    RPC_URL: RPC,
    FIR_CONTRACT_ADDRESS: contractAddress,
    RESULTS_DIR: outDir,
  };
  try {
    execSync(`npx tsx scripts/integrity-tests.ts ${cfg.e5Campaign} 4242`, {
      cwd: backendDir, env, stdio: ["ignore", fs.openSync(path.join(outDir, "e5-integrity.log"), "a"), "inherit"],
    });
  } catch {
    log("  integrity suite reported failures; see e5-integrity.log");
  }
  await stopBackend();
  const file = fs.readdirSync(outDir).find((f) => f.startsWith("integrity-tests-") && f.endsWith(".json"));
  return file ? JSON.parse(fs.readFileSync(path.join(outDir, file), "utf8")) : null;
}

// ---------- E6 ----------
/** TCP relay between the backend and the chain; down() refuses connections like an unreachable node. */
class RpcProxy {
  private server: net.Server | null = null;
  private sockets = new Set<net.Socket>();
  constructor(private target: URL) {}

  up() {
    return new Promise<void>((resolve) => {
      this.server = net.createServer((client) => {
        const upstream = net.connect(Number(this.target.port || 80), this.target.hostname);
        this.sockets.add(client).add(upstream);
        const close = () => {
          client.destroy();
          upstream.destroy();
          this.sockets.delete(client);
          this.sockets.delete(upstream);
        };
        client.on("error", close).on("close", close);
        upstream.on("error", close).on("close", close);
        client.pipe(upstream).pipe(client);
      });
      this.server.listen(PROXY_PORT, "127.0.0.1", () => resolve());
    });
  }

  down() {
    return new Promise<void>((resolve) => {
      for (const s of this.sockets) s.destroy();
      this.sockets.clear();
      if (!this.server) return resolve();
      this.server.close(() => resolve());
      this.server = null;
    });
  }
}

async function anchoredStats(ids: string[]) {
  const rows = await prisma.fir.findMany({
    where: { id: { in: ids } },
    select: { chainBlockNumber: true, anchoredAt: true, batchId: true, merkleRoot: true },
  });
  const anchored = rows.filter((r) => r.chainBlockNumber != null);
  const lastAnchored = Math.max(...anchored.map((r) => r.anchoredAt?.getTime() ?? 0), 0);
  return { anchored: anchored.length, lost: ids.length - anchored.length, batches: new Set(anchored.map((r) => r.batchId)).size, lastAnchored };
}

async function experimentFaults() {
  log("E6: fault injection");
  const rows: Record<string, unknown>[] = [];
  const proxy = new RpcProxy(new URL(RPC));
  const proxyUrl = `http://127.0.0.1:${PROXY_PORT}`;
  await proxy.up();
  try {
    // F1: chain unreachable while citizens keep registering (batch mode)
    await parkPending();
    await startBackend("batch", cfg.e1BatchInterval, "e6-outage-batch", proxyUrl);
    let citizen = await login("citizen@local.test");
    const before = await closedLoop(citizen, 10, 5, "f1-before");
    await proxy.down();
    const outageStart = Date.now();
    log(`  F1: chain unreachable for ${cfg.e6OutageS} s (batch mode)`);
    const during = await closedLoop(citizen, 20, 5, "f1-during");
    await sleep(Math.max(0, cfg.e6OutageS * 1000 - (Date.now() - outageStart)));
    await proxy.up();
    const restored = Date.now();
    const f1Ids = [...before.rows, ...during.rows].filter((r) => r.status === 201).map((r) => r.id!);
    await waitAnchored(f1Ids, 180_000);
    const f1 = await anchoredStats(f1Ids);
    rows.push({
      scenario: "F1 chain outage, batch mode", faultS: cfg.e6OutageS, submittedDuringFault: during.rows.length,
      acceptedDuringFault: during.rows.filter((r) => r.status === 201).length, firsAffected: f1Ids.length,
      anchoredAfterRecovery: f1.anchored, lost: f1.lost, batches: f1.batches,
      recoveryS: f1.lastAnchored ? r1((f1.lastAnchored - restored) / 1000) : "",
    });
    await stopBackend();

    // F2: same outage in single mode, where anchoring is part of the request
    await startBackend("single", cfg.e1BatchInterval, "e6-outage-single", proxyUrl);
    citizen = await login("citizen@local.test");
    await proxy.down();
    log("  F2: chain unreachable (single mode)");
    const f2 = await closedLoop(citizen, 10, 5, "f2-during");
    await proxy.up();
    const codes = [...new Set(f2.rows.map((r) => r.status))].join("/");
    rows.push({
      scenario: "F2 chain outage, single mode", faultS: "", submittedDuringFault: f2.rows.length,
      acceptedDuringFault: f2.rows.filter((r) => r.status === 201).length, firsAffected: 0,
      anchoredAfterRecovery: "", lost: "", batches: "", recoveryS: "", httpStatus: codes,
    });
    await stopBackend();

    // F3: backend killed while FIRs wait for their batch
    await parkPending();
    await startBackend("batch", 30, "e6-crash-pending");
    citizen = await login("citizen@local.test");
    const f3Sent = await closedLoop(citizen, 20, 5, "f3");
    log("  F3: backend killed with 20 pending FIRs");
    await stopBackend(true);
    await sleep(3000);
    const f3Restart = Date.now();
    await startBackend("batch", 30, "e6-crash-pending-restart");
    const f3Ids = f3Sent.rows.filter((r) => r.status === 201).map((r) => r.id!);
    await waitAnchored(f3Ids, 180_000);
    const f3 = await anchoredStats(f3Ids);
    rows.push({
      scenario: "F3 backend crash with pending FIRs", faultS: 3, submittedDuringFault: 0, acceptedDuringFault: "",
      firsAffected: f3Ids.length, anchoredAfterRecovery: f3.anchored, lost: f3.lost, batches: f3.batches,
      recoveryS: f3.lastAnchored ? r1((f3.lastAnchored - f3Restart) / 1000) : "",
    });
    await stopBackend();

    // F4: backend killed after the worker claimed a batch but before the anchor was recorded
    await parkPending();
    await startBackend("batch", 5, "e6-crash-flush");
    citizen = await login("citizen@local.test");
    const f4Sent = await closedLoop(citizen, 20, 5, "f4");
    const f4Ids = f4Sent.rows.filter((r) => r.status === 201).map((r) => r.id!);
    let caught = false;
    const deadline = Date.now() + 60_000;
    while (Date.now() < deadline) {
      const claimed = await prisma.fir.count({ where: { id: { in: f4Ids }, batchId: { not: null }, chainBlockNumber: null } });
      if (claimed > 0) {
        await stopBackend(true);
        caught = true;
        break;
      }
      await sleep(20);
    }
    const stranded = await prisma.fir.count({ where: { id: { in: f4Ids }, batchId: { not: null }, chainBlockNumber: null } });
    log(`  F4: backend killed mid-flush (${caught ? `${stranded} FIRs stranded in a claimed batch` : "flush not caught"})`);
    if (!caught) await stopBackend(true);
    await sleep(3000);
    const f4Restart = Date.now();
    await startBackend("batch", 5, "e6-crash-flush-restart");
    await waitAnchored(f4Ids, 120_000);
    const f4 = await anchoredStats(f4Ids);
    rows.push({
      scenario: "F4 backend crash during a batch flush", faultS: 3, submittedDuringFault: 0, acceptedDuringFault: "",
      firsAffected: f4Ids.length, anchoredAfterRecovery: f4.anchored, lost: f4.lost, batches: f4.batches,
      recoveryS: f4.lastAnchored ? r1((f4.lastAnchored - f4Restart) / 1000) : "", strandedAtCrash: stranded,
    });
    await stopBackend();

    // F5: state left by a crash after anchorBatch was mined but before the database was updated
    // (window too short to hit with a real kill, so the claimed rows and the on-chain root are created directly)
    await parkPending();
    await startBackend("none", 5, "e6-crash-after-tx-register");
    citizen = await login("citizen@local.test");
    const f5Sent = await closedLoop(citizen, 20, 5, "f5");
    await stopBackend();
    const f5Ids = f5Sent.rows.filter((r) => r.status === 201).map((r) => r.id!);
    const claimedBatch = randomUUID();
    await prisma.fir.updateMany({ where: { id: { in: f5Ids } }, data: { batchId: claimedBatch } });
    const claimedRows = await prisma.fir.findMany({ where: { id: { in: f5Ids } }, select: { id: true, contentHash: true, createdAt: true } });
    claimedRows.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id));
    const { root } = merkleProofsForLeaves(claimedRows.map((r) => r.contentHash));
    const provider = new JsonRpcProvider(RPC, undefined, { cacheTimeout: -1, pollingInterval: 500 });
    const anchorer = new Contract(contractAddress, ["function anchorBatch(bytes32 merkleRoot, string batchId)"], new Wallet(deployerKey, provider));
    const minedBlock = (await (await anchorer.anchorBatch(root, claimedBatch)).wait()).blockNumber;
    log(`  F5: batch root mined in block ${minedBlock}, database not updated; restarting backend`);
    const f5Restart = Date.now();
    await startBackend("batch", 5, "e6-crash-after-tx-restart");
    await waitAnchored(f5Ids, 60_000);
    const f5 = await anchoredStats(f5Ids);
    const f5Rows = await prisma.fir.findMany({ where: { id: { in: f5Ids } }, select: { batchId: true, chainBlockNumber: true } });
    const reused = f5Rows.every((r) => r.batchId === claimedBatch && r.chainBlockNumber === minedBlock);
    rows.push({
      scenario: "F5 crash after anchor mined, before database update", faultS: "", submittedDuringFault: 0, acceptedDuringFault: "",
      firsAffected: f5Ids.length, anchoredAfterRecovery: f5.anchored, lost: f5.lost, batches: f5.batches,
      recoveryS: f5.lastAnchored ? r1((f5.lastAnchored - f5Restart) / 1000) : "", strandedAtCrash: f5Ids.length,
      reusedOnChainBatch: reused,
    });
    await stopBackend();
  } finally {
    await proxy.down();
  }
  const cols = ["scenario", "faultS", "submittedDuringFault", "acceptedDuringFault", "firsAffected", "anchoredAfterRecovery", "lost", "batches", "recoveryS", "httpStatus", "strandedAtCrash", "reusedOnChainBatch"];
  const normalised = rows.map((r) => Object.fromEntries(cols.map((c) => [c, r[c] ?? ""])));
  writeCsv("e6_faults.csv", normalised);
  return normalised;
}

// ---------- E7 ----------
function readJtl(file: string) {
  const [head, ...lines] = fs.readFileSync(file, "utf8").trim().split(/\r?\n/);
  const cols = head!.split(",");
  const iTs = cols.indexOf("timeStamp");
  const iEl = cols.indexOf("elapsed");
  const iOk = cols.indexOf("success");
  return lines.map((l) => {
    const c = l.split(",");
    return { ts: Number(c[iTs]), elapsed: Number(c[iEl]), ok: c[iOk] === "true" };
  });
}

async function experimentJmeter() {
  log("E7: JMeter cross-check (Docker)");
  const planDir = path.join(codeRoot, "benchmarks", "jmeter");
  const rows: Record<string, unknown>[] = [];
  for (const mode of ["batch", "single"] as const) {
    await parkPending();
    await startBackend(mode, cfg.e1BatchInterval, `e7-${mode}`);
    const token = await login("citizen@local.test");
    const maxT = Math.max(...cfg.e7Threads);
    const warm = await closedLoop(token, maxT, maxT, `e7-warmup-${mode}`);
    if (mode === "batch") await waitAnchored(warm.rows.map((r) => r.id!).filter(Boolean), 120_000);
    for (const threads of cfg.e7Threads) {
      const loops = Math.max(1, Math.round(cfg.e7RequestsPerRun / threads));
      const name = `e7-jmeter-${mode}-t${threads}`;
      log(`  ${mode}, ${threads} threads x ${loops} loops`);
      execSync(
        `docker run --rm -v "${outDir}:/out" -v "${planDir}:/plan" ${cfg.e7Image} -n -t /plan/fir-registration.jmx ` +
          `-Jhost=host.docker.internal -Jport=${API_PORT} -Jtoken=${token} -Jthreads=${threads} -Jloops=${loops} ` +
          `-l /out/${name}.jtl -j /out/${name}.log`,
        { stdio: ["ignore", "ignore", "inherit"] },
      );
      const samples = readJtl(path.join(outDir, `${name}.jtl`));
      const lat = samples.map((s) => s.elapsed);
      const start = Math.min(...samples.map((s) => s.ts));
      const end = Math.max(...samples.map((s) => s.ts + s.elapsed));
      const ok = samples.filter((s) => s.ok).length;
      rows.push({
        tool: "JMeter 5.6.3", mode, threads, requests: samples.length, ok, errors: samples.length - ok,
        throughputPerS: r1((ok / (end - start)) * 1000), latencyP50Ms: pct(lat, 50), latencyP95Ms: pct(lat, 95), latencyP99Ms: pct(lat, 99),
      });
    }
    await stopBackend();
  }
  writeCsv("e7_jmeter_summary.csv", rows);
  return rows;
}

// ---------- report ----------
function mdTable(rows: Record<string, unknown>[]) {
  if (!rows.length) return "_not run_\n";
  const cols = Object.keys(rows[0]!);
  return [`| ${cols.join(" | ")} |`, `|${cols.map(() => "---").join("|")}|`, ...rows.map((r) => `| ${cols.map((c) => r[c] ?? "").join(" | ")} |`)].join("\n") + "\n";
}

function environment() {
  let commit = "";
  try {
    commit = execSync("git rev-parse --short HEAD", { cwd: codeRoot, encoding: "utf8" }).trim();
  } catch {
    /* not a git checkout */
  }
  return {
    date: new Date().toISOString(),
    os: `${os.type()} ${os.release()} (${os.arch()})`,
    cpu: os.cpus()[0]?.model ?? "unknown",
    logicalCores: os.cpus().length,
    memoryGB: r1(os.totalmem() / 1024 ** 3),
    node: process.version,
    chain: useHardhat ? `Hardhat node, interval mining ${blockMs} ms` : `external RPC ${RPC}`,
    chainId,
    database: "PostgreSQL (separate _bench database)",
    batchMaxSize: 64,
    commit,
    quick,
  };
}

async function main() {
  const env0 = environment();
  log(`Benchmark output: ${outDir}`);
  await prepareDatabase();
  await startChain();
  const { provider, artifact } = await deployContract();
  await setBlockTime(blockMs);

  const results: Record<string, unknown> = {};
  if (only.has("e2")) results.e2 = await experimentGas(provider, artifact.abi);
  if (only.has("e1")) results.e1 = await experimentRegistration(provider);
  if (only.has("e3")) results.e3 = e3Summary;
  if (only.has("e4")) results.e4 = await experimentInterval(provider);
  if (only.has("e5")) results.e5 = await experimentTamper();
  if (only.has("e6")) results.e6 = await experimentFaults();
  if (only.has("e7")) results.e7 = await experimentJmeter();

  const env = { ...env0, chainId };
  fs.writeFileSync(path.join(outDir, "summary.json"), JSON.stringify({ environment: env, config: cfg, results }, null, 2));
  const e5 = results.e5 as any;
  const md = [
    `# Benchmark results`,
    ``,
    `Environment: ${env.os}, ${env.cpu} (${env.logicalCores} logical cores), ${env.memoryGB} GB RAM, Node ${env.node}.`,
    `Chain: ${env.chain} (chainId ${env.chainId}). Commit ${env.commit}. ${quick ? "Quick run." : ""}`,
    ``,
    `## E1 Registration (ANCHOR_MODE none / single / batch; batch interval ${cfg.e1BatchInterval} s)`,
    mdTable((results.e1 as Record<string, unknown>[]) ?? []),
    `## E2 Gas per FIR versus batch size`,
    mdTable((results.e2 as Record<string, unknown>[]) ?? []),
    `## E3 Verification latency`,
    mdTable((results.e3 as Record<string, unknown>[]) ?? []),
    `## E4 Batch interval (one FIR every ${cfg.e4ArrivalMs} ms for ${cfg.e4DurationS} s)`,
    mdTable((results.e4 as Record<string, unknown>[]) ?? []),
    `## E5 Tamper campaign`,
    e5
      ? `${e5.passed}/${e5.total} integrity test cases passed. Campaign of ${e5.campaignSize} anchored FIRs (seed ${e5.seed}): ` +
        `${e5.campaign.tp}/${e5.campaign.tp + e5.campaign.fn} tampered FIRs detected, ` +
        `${e5.campaign.fp}/${e5.campaign.fp + e5.campaign.tn} false positives.\n`
      : "_not run_\n",
    `## E6 Fault injection`,
    mdTable((results.e6 as Record<string, unknown>[]) ?? []),
    `## E7 JMeter cross-check`,
    mdTable((results.e7 as Record<string, unknown>[]) ?? []),
  ].join("\n");
  fs.writeFileSync(path.join(outDir, "summary.md"), md);
  log(`Done. Summary: ${path.join(outDir, "summary.md")}`);
}

function cleanup() {
  for (const c of children) if (c.exitCode == null) c.kill();
}
process.on("SIGINT", () => {
  cleanup();
  process.exit(130);
});

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.stack ?? e.message : e);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (useHardhat) await setBlockTime(0).catch(() => undefined);
    cleanup();
    await prisma.$disconnect();
  });
