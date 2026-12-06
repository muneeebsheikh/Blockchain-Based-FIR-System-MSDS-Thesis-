/**
 * Fires N citizen FIR submissions in parallel while Hardhat mines on a fixed interval, then reports
 * failures and (in single mode) distinct transaction hashes. Restores automine afterwards.
 *
 * Usage: npx tsx scripts/concurrency-check.ts [count=20] [blockMs=2000]
 * Needs the backend (any ANCHOR_MODE) and the Hardhat node running.
 */
import "dotenv/config";

const API = process.env.API_URL ?? "http://localhost:4000";
const RPC = process.env.RPC_URL ?? "http://127.0.0.1:8545";
const count = Number(process.argv[2] ?? 20);
const blockMs = Number(process.argv[3] ?? 2000);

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

async function main() {
  const health = (await (await fetch(`${API}/health`)).json()) as { anchorMode: string };
  console.log(`anchorMode=${health.anchorMode}, submissions=${count}, blockTime=${blockMs}ms`);

  const login = await fetch(`${API}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "citizen@local.test", password: "ChangeMe123!" }),
  });
  if (!login.ok) throw new Error(`login failed: HTTP ${login.status}`);
  const { token } = (await login.json()) as { token: string };

  await rpc("evm_setAutomine", [false]);
  await rpc("evm_setIntervalMining", [blockMs]);
  try {
    const started = Date.now();
    const results = await Promise.all(
      Array.from({ length: count }, async (_, i) => {
        const t0 = Date.now();
        const res = await fetch(`${API}/api/firs`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify({
            title: `Concurrency check ${i + 1}`,
            description: `Parallel submission ${i + 1} of ${count} for the nonce-ordering check.`,
          }),
        });
        const body = (await res.json()) as { chainTxHash?: string | null; chainBlockNumber?: number | null; error?: string };
        return { ok: res.status === 201, status: res.status, ms: Date.now() - t0, ...body };
      }),
    );
    const totalMs = Date.now() - started;

    const failed = results.filter((r) => !r.ok);
    const txHashes = new Set(results.map((r) => r.chainTxHash).filter(Boolean));
    const blocks = new Set(results.map((r) => r.chainBlockNumber).filter((b) => b != null));
    const latencies = results.map((r) => r.ms).sort((a, b) => a - b);
    const pct = (p: number) => latencies[Math.min(latencies.length - 1, Math.floor((p / 100) * latencies.length))];

    console.log(`succeeded: ${count - failed.length}/${count} in ${totalMs} ms`);
    console.log(`latency ms: p50=${pct(50)} p95=${pct(95)} max=${latencies.at(-1)}`);
    if (health.anchorMode === "single") {
      console.log(`distinct tx hashes: ${txHashes.size}, spread over ${blocks.size} block(s)`);
    }
    for (const f of failed) console.log(`  HTTP ${f.status}: ${f.error ?? "unknown error"}`);

    const passed = failed.length === 0 && (health.anchorMode !== "single" || txHashes.size === count);
    console.log(passed ? "PASS" : "FAIL");
    if (!passed) process.exitCode = 1;
  } finally {
    await rpc("evm_setIntervalMining", [0]);
    await rpc("evm_setAutomine", [true]);
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
