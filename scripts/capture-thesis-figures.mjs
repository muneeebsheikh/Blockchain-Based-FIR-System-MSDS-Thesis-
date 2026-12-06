/**
 * Captures the thesis report screenshots by walking the batch-mode demo flow.
 *
 * Prerequisites: chain + deployed FIRAnchor, backend in batch mode, frontend on :5173, seeded users.
 * Use a short batch interval so the run doesn't wait long:
 *   docs\scripts\start-backend.ps1 -Interval 20
 * A clean database gives tidier screenshots: docs\scripts\reset-db.ps1
 *
 * Run from `code/`: npm run figures:capture
 * Output: Report/figures (THESIS_FIGURES_DIR overrides) and a copy in Thesis II/MS Report/latex/figures.
 */
import { execSync } from "node:child_process";
import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const codeRoot = path.join(__dirname, "..");
const backendDir = path.join(codeRoot, "backend");
const thesisRoot = path.join(codeRoot, "..");
const FIGURES = process.env.THESIS_FIGURES_DIR || path.join(thesisRoot, "Report", "figures");
const LATEX_FIGURES = path.join(thesisRoot, "Thesis II", "MS Report", "latex", "figures");
const BASE = process.env.BASE_URL || "http://localhost:5173";
const API = process.env.API_URL || "http://localhost:4000";
const PASS = "ChangeMe123!";
const VIEWPORT = { width: 1280, height: 900 };

const FIR_A = {
  title: "Theft of motorcycle at Saddar",
  description:
    "Complainant Ali Raza reports his Honda CD-70 (LEB-1234) was stolen outside his shop at 9:30 PM.",
  location: "Saddar Bazaar, Rawalpindi",
};
const FIR_B = {
  title: "Mobile snatching at Committee Chowk",
  description:
    "Complainant Ali Raza reports his phone was snatched by two men on a motorcycle at 8:15 PM.",
  location: "Committee Chowk, Rawalpindi",
};

const written = [];

async function shot(page, name) {
  const file = path.join(FIGURES, name);
  await page.screenshot({ path: file, fullPage: true });
  written.push(name);
  console.log("  saved", name);
}

async function apiLogin(email) {
  const res = await fetch(`${API}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: PASS }),
  });
  if (!res.ok) throw new Error(`API login failed for ${email}: HTTP ${res.status}`);
  return (await res.json()).token;
}

async function uiLogin(page, email, urlPattern) {
  await page.goto(`${BASE}/login`, { waitUntil: "networkidle" });
  await page.locator('input[type="email"]').fill(email);
  await page.locator('input[type="password"]').fill(PASS);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.waitForURL(urlPattern, { timeout: 30_000 });
}

/** Submits an FIR through the UI, downloads its receipt, returns { id, receiptText }. */
async function submitFir(page, fir) {
  await page.goto(`${BASE}/submit`, { waitUntil: "networkidle" });
  await page.locator('label:has-text("Title") input').fill(fir.title);
  await page.locator('label:has-text("Description") textarea').fill(fir.description);
  await page.locator('label:has-text("Location") input').fill(fir.location);
  await page.locator('form button[type="submit"]').click();
  await page.getByText("FIR registered. Pending blockchain anchoring.").waitFor({ timeout: 30_000 });

  const href = await page.getByRole("link", { name: /View your FIR/ }).getAttribute("href");
  const id = href.split("/").pop();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download receipt" }).click(),
  ]);
  const receiptText = fs.readFileSync(await download.path(), "utf8");
  return { id, receiptText };
}

function tamper(id, mode) {
  execSync(`npx tsx scripts/demo-tamper.ts ${id} ${mode}`, { cwd: backendDir, stdio: "inherit", shell: true });
}

async function waitAnchored(officerToken, id, maxMs) {
  const start = Date.now();
  while (Date.now() - start < maxMs) {
    const res = await fetch(`${API}/api/firs/${id}`, { headers: { Authorization: `Bearer ${officerToken}` } });
    const fir = await res.json();
    if (fir.chainBlockNumber != null) return fir;
    await new Promise((r) => setTimeout(r, 3000));
  }
  throw new Error(`FIR ${id} was not anchored within ${maxMs / 1000}s. Is the batch worker running?`);
}

async function officerVerify(page, id, expected) {
  await page.goto(`${BASE}/firs/${id}`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: /Full verification/ }).click();
  await page.getByText(new RegExp(`Result:\\s*${expected}`)).waitFor({ timeout: 60_000 });
}

async function verifyReceiptPage(page, receiptText, verdict) {
  await page.goto(`${BASE}/verify-receipt`, { waitUntil: "networkidle" });
  await page.locator('label:has-text("Receipt JSON") textarea').fill(receiptText);
  await page.getByRole("button", { name: "Verify receipt" }).click();
  await page.getByText(verdict).waitFor({ timeout: 30_000 });
}

async function main() {
  fs.mkdirSync(FIGURES, { recursive: true });

  const health = await fetch(`${API}/health`).then((r) => r.json()).catch(() => null);
  if (!health?.ok) throw new Error(`Backend not healthy at ${API}/health. Start the stack first.`);
  if (health.anchorMode !== "batch") throw new Error(`Backend is in ${health.anchorMode} mode; start it in batch mode.`);
  if (!health.chain?.contractDeployed || !health.chain?.signerAuthorised) {
    throw new Error("Chain not ready (contract missing or signer not authorised). Run docs\\scripts\\deploy-contract.ps1.");
  }
  const officerToken = await apiLogin("officer@local.test");

  const browser = await chromium.launch({ headless: true });
  const citizenCtx = await browser.newContext({ viewport: VIEWPORT, acceptDownloads: true });
  const officerCtx = await browser.newContext({ viewport: VIEWPORT });
  const publicCtx = await browser.newContext({ viewport: VIEWPORT });
  const citizen = await citizenCtx.newPage();
  const officer = await officerCtx.newPage();
  const visitor = await publicCtx.newPage();

  console.log("Login and submission (FIRs pending)");
  await visitor.goto(`${BASE}/login`, { waitUntil: "networkidle" });
  await shot(visitor, "S1-login.png");

  await uiLogin(citizen, "citizen@local.test", /\/my-firs/);
  const a = await submitFir(citizen, FIR_A);
  await shot(citizen, "S2-submit-fir.png");
  const b = await submitFir(citizen, FIR_B);
  fs.writeFileSync(path.join(FIGURES, "receipt-A.json"), a.receiptText);
  fs.writeFileSync(path.join(FIGURES, "receipt-B.json"), b.receiptText);

  await citizen.goto(`${BASE}/my-firs`, { waitUntil: "networkidle" });
  await citizen.getByText("Pending anchoring").first().waitFor();
  await shot(citizen, "S10-citizen-pending.png");

  await uiLogin(officer, "officer@local.test", /\/queue/);
  await officer.getByRole("heading", { name: /FIR queue/i }).waitFor();
  await shot(officer, "S3-officer-queue.png");
  await officerVerify(officer, a.id, "PENDING");
  await shot(officer, "S11-officer-verify-pending.png");

  await verifyReceiptPage(visitor, a.receiptText, "Blockchain anchoring is still pending");
  await shot(visitor, "S12-receipt-pending.png");

  console.log("Pending-window attack on FIR B");
  tamper(b.id, "smart");

  console.log("Waiting for the batch worker to anchor both FIRs...");
  await waitAnchored(officerToken, a.id, 6 * 60_000);
  await waitAnchored(officerToken, b.id, 60_000);

  console.log("After anchoring");
  await citizen.goto(`${BASE}/my-firs`, { waitUntil: "networkidle" });
  await citizen.getByText(/Secured/).first().waitFor({ timeout: 30_000 });
  await shot(citizen, "S8-citizen-my-firs.png");
  await citizen.goto(`${BASE}/my-firs/${a.id}`, { waitUntil: "networkidle" });
  await citizen.getByText("Verified: your FIR is authentic").waitFor({ timeout: 60_000 });
  await shot(citizen, "S9-citizen-fir-detail.png");

  await officerVerify(officer, a.id, "OK");
  await shot(officer, "S4-fir-detail-verify.png");

  await verifyReceiptPage(visitor, a.receiptText, "Receipt is authentic and the FIR matches the blockchain record.");
  await shot(visitor, "S13-receipt-valid.png");
  await verifyReceiptPage(visitor, b.receiptText, "Tamper detected");
  await shot(visitor, "S14-receipt-tampered.png");

  console.log("Smart tamper on secured FIR A");
  tamper(a.id, "smart");
  await officerVerify(officer, a.id, "TAMPERED");
  await shot(officer, "S15-officer-verify-tampered.png");
  await officer.goto(`${BASE}/chain`, { waitUntil: "networkidle" });
  await officer.getByText(/\d+ tampered/).waitFor({ timeout: 30_000 });
  await shot(officer, "S7-chain-view.png");
  tamper(a.id, "restore");

  const healthPage = await publicCtx.newPage();
  await healthPage.goto(`${API}/health`, { waitUntil: "domcontentloaded" });
  await shot(healthPage, "S6-health.png");

  console.log("Smoke pipeline (S5)");
  let smokeOut = "";
  try {
    smokeOut = execSync("npm run smoke", { cwd: codeRoot, encoding: "utf8", maxBuffer: 10_000_000, shell: true });
  } catch (e) {
    smokeOut = `${e.stdout || ""}${e.stderr || ""}\n${e.message || e}`;
  }
  const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const smokePage = await publicCtx.newPage();
  await smokePage.setViewportSize({ width: 900, height: 1200 });
  await smokePage.setContent(
    `<!DOCTYPE html><html><head><meta charset="utf-8"/><style>
      body { margin:0; padding:16px; font: 13px/1.4 Consolas, monospace; background:#0c0c0c; color:#d4d4d4; }
      pre { white-space: pre-wrap; word-break: break-word; margin:0; }
      h1 { font: 600 14px Segoe UI, sans-serif; color:#fff; margin:0 0 12px; }
    </style></head><body><h1>npm run smoke (code workspace)</h1><pre>${esc(smokeOut)}</pre></body></html>`,
  );
  await shot(smokePage, "S5-smoke-terminal.png");

  await browser.close();

  if (fs.existsSync(LATEX_FIGURES) && path.resolve(LATEX_FIGURES) !== path.resolve(FIGURES)) {
    for (const name of written) fs.copyFileSync(path.join(FIGURES, name), path.join(LATEX_FIGURES, name));
    console.log("Copied", written.length, "figures to", LATEX_FIGURES);
  }
  console.log("Figures written to", FIGURES);
  console.log(`FIR A (restored, OK): ${a.id}\nFIR B (pending-window attack, receipt shows tamper): ${b.id}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
