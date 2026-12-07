/**
 * Renders the M7 benchmark charts (PNG, 2x scale) from a results folder written by backend/scripts/benchmark.ts.
 * Usage (from code/): node benchmarks/charts.mjs [resultsDir]   (default: newest folder in benchmarks/results)
 * Writes <resultsDir>/charts/*.png and copies them to Report/figures and the LaTeX figures folder.
 * If a folder ending in "merkle-before-fix" exists, the Merkle chart compares it with this run.
 */
import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const codeRoot = path.join(here, "..");
const thesisRoot = path.join(codeRoot, "..");
const resultsRoot = path.join(here, "results");
const copyTargets = [
  path.join(thesisRoot, "Report", "figures"),
  path.join(thesisRoot, "Thesis II", "MS Report", "latex", "figures"),
];
const chartJs = fs.readFileSync(path.join(codeRoot, "node_modules", "chart.js", "dist", "chart.umd.js"), "utf8");

const folders = fs.readdirSync(resultsRoot).filter((f) => fs.statSync(path.join(resultsRoot, f)).isDirectory()).sort();
const dir = process.argv[2] ? path.resolve(process.argv[2]) : path.join(resultsRoot, folders.filter((f) => !f.endsWith("merkle-before-fix")).at(-1));
const baselineName = folders.filter((f) => f.endsWith("merkle-before-fix")).at(-1);
const baselineDir = baselineName ? path.join(resultsRoot, baselineName) : null;
const outDir = path.join(dir, "charts");
fs.mkdirSync(outDir, { recursive: true });

function readCsv(file) {
  if (!fs.existsSync(file)) return [];
  const [head, ...lines] = fs.readFileSync(file, "utf8").trim().split(/\r?\n/);
  const cols = head.split(",");
  return lines.map((line) => {
    const cells = [];
    let cur = "", q = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (q) {
        if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
        else if (ch === '"') q = false;
        else cur += ch;
      } else if (ch === '"') q = true;
      else if (ch === ",") { cells.push(cur); cur = ""; }
      else cur += ch;
    }
    cells.push(cur);
    return Object.fromEntries(cols.map((c, i) => [c, cells[i] === "" || isNaN(Number(cells[i])) ? cells[i] : Number(cells[i])]));
  });
}

const COLORS = { none: "#64748b", single: "#dc2626", batch: "#2563eb", extra: "#16a34a", extra2: "#d97706" };
const light = (hex) => hex + "88";
const charts = [];
const add = (name, config) => charts.push({ name, config });
const axisTitle = (text) => ({ display: true, text, font: { size: 14 } });
const base = (title, x, y, extra = {}) => ({
  responsive: false,
  animation: false,
  plugins: { title: { display: true, text: title, font: { size: 16, weight: "bold" } }, legend: { position: "bottom" } },
  scales: { x: { title: axisTitle(x), ...(extra.x ?? {}) }, y: { title: axisTitle(y), ...(extra.y ?? {}) } },
});

// E1 latency and throughput
const e1 = readCsv(path.join(dir, "e1_registration_summary.csv"));
if (e1.length) {
  const conc = [...new Set(e1.map((r) => r.concurrency))];
  const pick = (mode, key) => conc.map((c) => e1.find((r) => r.mode === mode && r.concurrency === c)?.[key] ?? null);
  const modes = ["none", "single", "batch"].filter((m) => e1.some((r) => r.mode === m));
  add("bench-e1-latency", {
    type: "bar",
    data: {
      labels: conc.map((c) => `${c} concurrent`),
      datasets: modes.flatMap((m) => [
        { label: `${m} p50`, data: pick(m, "latencyP50Ms"), backgroundColor: COLORS[m] },
        { label: `${m} p95`, data: pick(m, "latencyP95Ms"), backgroundColor: light(COLORS[m]) },
      ]),
    },
    options: base("FIR registration latency by anchoring mode", "Concurrent clients", "Response time (ms, log scale)", { y: { type: "logarithmic" } }),
  });
  add("bench-e1-throughput", {
    type: "bar",
    data: {
      labels: conc.map((c) => `${c} concurrent`),
      datasets: modes.map((m) => ({ label: m, data: pick(m, "throughputPerS"), backgroundColor: COLORS[m] })),
    },
    options: base("FIR registration throughput by anchoring mode", "Concurrent clients", "Registered FIRs per second"),
  });
}

// E1 time to anchored (CDF)
const e1raw = readCsv(path.join(dir, "e1_registration_raw.csv"));
if (e1raw.length) {
  const cdf = (mode) => {
    const v = e1raw.filter((r) => r.mode === mode && typeof r.msToAnchored === "number").map((r) => r.msToAnchored / 1000).sort((a, b) => a - b);
    return v.map((x, i) => ({ x, y: ((i + 1) / v.length) * 100 }));
  };
  add("bench-e1-anchored", {
    type: "line",
    data: {
      datasets: ["single", "batch"].map((m) => ({ label: m, data: cdf(m), borderColor: COLORS[m], backgroundColor: COLORS[m], pointRadius: 0, stepped: true, borderWidth: 2 })),
    },
    options: base("Time from registration to on-chain anchor (CDF)", "Seconds after registration", "FIRs anchored (%)", { x: { type: "linear", min: 0 }, y: { min: 0, max: 100 } }),
  });
}

// E2 gas
const e2 = readCsv(path.join(dir, "e2_gas_vs_batch.csv"));
if (e2.length) {
  add("bench-e2-gas", {
    type: "line",
    data: {
      labels: e2.map((r) => r.batchSize),
      datasets: [
        { label: "one transaction per FIR (anchor)", data: e2.map((r) => r.gasPerFirSingle), borderColor: COLORS.single, backgroundColor: COLORS.single },
        { label: "one transaction per batch (anchorBatch)", data: e2.map((r) => r.gasPerFirBatch), borderColor: COLORS.batch, backgroundColor: COLORS.batch },
      ],
    },
    options: base("Gas per FIR versus batch size", "FIRs per batch", "Gas per FIR (log scale)", { y: { type: "logarithmic" } }),
  });
  const before = baselineDir ? readCsv(path.join(baselineDir, "e2_gas_vs_batch.csv")) : [];
  add("bench-e2-merkle", {
    type: "line",
    data: {
      labels: e2.map((r) => r.batchSize),
      datasets: [
        ...(before.length ? [{ label: "all proofs, before optimisation", data: before.map((r) => r.allProofsMs), borderColor: COLORS.single, backgroundColor: COLORS.single }] : []),
        { label: "all proofs" + (before.length ? ", after optimisation" : ""), data: e2.map((r) => r.allProofsMs), borderColor: COLORS.batch, backgroundColor: COLORS.batch },
        { label: "tree build", data: e2.map((r) => r.treeBuildMs), borderColor: COLORS.extra, backgroundColor: COLORS.extra },
      ],
    },
    options: base("Merkle tree and proof generation time", "FIRs per batch", "Milliseconds (log scale)", { y: { type: "logarithmic" } }),
  });
}

// E3 verification
const e3 = readCsv(path.join(dir, "e3_verification_summary.csv"));
if (e3.length) {
  add("bench-e3-verify", {
    type: "bar",
    data: {
      labels: e3.map((r) => r.kind.replace("_", " ")),
      datasets: [
        { label: "p50", data: e3.map((r) => r.latencyP50Ms), backgroundColor: COLORS.batch },
        { label: "p95", data: e3.map((r) => r.latencyP95Ms), backgroundColor: light(COLORS.batch) },
      ],
    },
    options: base("Verification latency by verification path", "Verification path", "Response time (ms)"),
  });
}

// E4 interval
const e4 = readCsv(path.join(dir, "e4_interval_summary.csv"));
if (e4.length) {
  add("bench-e4-interval", {
    type: "bar",
    data: {
      labels: e4.map((r) => `${r.intervalS} s`),
      datasets: [
        { label: "mean pending time (s)", data: e4.map((r) => r.pendingMeanS), backgroundColor: COLORS.batch, yAxisID: "y" },
        { label: "p95 pending time (s)", data: e4.map((r) => r.pendingP95S), backgroundColor: light(COLORS.batch), yAxisID: "y" },
        { label: "mean FIRs per batch", data: e4.map((r) => r.meanBatchSize), type: "line", borderColor: COLORS.extra2, backgroundColor: COLORS.extra2, yAxisID: "y1" },
      ],
    },
    options: {
      ...base("Batch interval: pending window versus batch size", "BATCH_INTERVAL_SECONDS", "Pending time (s)"),
      scales: {
        x: { title: axisTitle("BATCH_INTERVAL_SECONDS") },
        y: { title: axisTitle("Pending time (s)"), beginAtZero: true },
        y1: { position: "right", title: axisTitle("FIRs per batch"), beginAtZero: true, grid: { drawOnChartArea: false } },
      },
    },
  });
}

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1000, height: 560 }, deviceScaleFactor: 2 });
for (const { name, config } of charts) {
  await page.setContent(
    `<!DOCTYPE html><html><body style="margin:0;background:#fff"><canvas id="c" width="1000" height="560"></canvas>
     <script>${chartJs}</script>
     <script>Chart.defaults.font.family = "Segoe UI, Arial, sans-serif"; Chart.defaults.font.size = 13;
       new Chart(document.getElementById("c"), ${JSON.stringify(config)});</script></body></html>`,
  );
  const file = path.join(outDir, `${name}.png`);
  await page.locator("#c").screenshot({ path: file });
  for (const t of copyTargets) if (fs.existsSync(t)) fs.copyFileSync(file, path.join(t, `${name}.png`));
  console.log("chart", name);
}
await browser.close();
console.log(`Charts in ${outDir}${baselineDir ? ` (Merkle baseline: ${baselineName})` : ""}`);
