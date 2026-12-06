import express from "express";
import cors from "cors";
import helmet from "helmet";
import { loadEnv, type Env } from "./env.js";
import { createAuthRouter } from "./routes/auth.js";
import { createFirsRouter } from "./routes/firs.js";
import { createReceiptsRouter } from "./routes/receipts.js";
import { startBatchWorker } from "./lib/batchWorker.js";
import { getChainClients, readChainStatus } from "./lib/chain.js";
import { prisma } from "./lib/prisma.js";

const env = loadEnv();

function chainClients(e: Env) {
  return getChainClients({
    rpcUrl: e.RPC_URL,
    signerKey: e.SIGNER_PRIVATE_KEY as `0x${string}`,
    contractAddress: e.FIR_CONTRACT_ADDRESS as `0x${string}`,
  });
}

/** Refuse to start against a missing node, wrong chain, stale contract address or unauthorised signer. */
async function assertChainReady(e: Env): Promise<void> {
  const status = await readChainStatus(chainClients(e));
  const problems: string[] = [];
  if (!status.reachable) {
    problems.push(`Blockchain node not reachable at ${e.RPC_URL}. Start it with: npx hardhat node`);
  } else {
    if (e.CHAIN_ID != null && status.chainId !== e.CHAIN_ID) {
      problems.push(`Chain id is ${status.chainId}, but CHAIN_ID in .env is ${e.CHAIN_ID}.`);
    }
    if (!status.contractDeployed) {
      problems.push(
        `No FIRAnchor contract at ${e.FIR_CONTRACT_ADDRESS}. Redeploy (npx hardhat run scripts/deploy.ts --network localhost) and update FIR_CONTRACT_ADDRESS in .env.`,
      );
    } else if (!status.signerAuthorised) {
      problems.push(
        `Signer ${status.signerAddress} is not an authorised anchorer. Deploy with this key, or have the owner call addAnchorer.`,
      );
    }
  }
  if (problems.length > 0) {
    console.error("Startup check failed:\n  - " + problems.join("\n  - "));
    process.exit(1);
  }
  console.log(
    `Chain OK: chainId=${status.chainId}, contract=${e.FIR_CONTRACT_ADDRESS}, signer=${status.signerAddress} (authorised)`,
  );
}

const app = express();
app.use(helmet());
app.use(express.json({ limit: "2mb" }));
app.use(
  cors({
    origin: env.CORS_ORIGIN.split(",").map((s) => s.trim()),
    credentials: true,
  }),
);

app.get("/health", async (_req, res) => {
  const chain = env.ANCHOR_MODE === "none" ? null : await readChainStatus(chainClients(env));
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ ok: true, db: true, anchorMode: env.ANCHOR_MODE, chain });
  } catch {
    res.status(503).json({ ok: false, db: false, anchorMode: env.ANCHOR_MODE, chain });
  }
});

app.use("/api/auth", createAuthRouter(env));
app.use("/api/firs", createFirsRouter(env));
app.use("/api/receipts", createReceiptsRouter(env));

app.use((_req, res) => res.status(404).json({ error: "Not found" }));

if (env.ANCHOR_MODE !== "none") {
  await assertChainReady(env);
}

app.listen(env.PORT, () => {
  console.log(`API listening on http://localhost:${env.PORT} (ANCHOR_MODE=${env.ANCHOR_MODE})`);
  if (env.ANCHOR_MODE === "batch") {
    startBatchWorker(env);
    console.log(
      `Batch worker started (interval=${env.BATCH_INTERVAL_SECONDS}s, max=${env.BATCH_MAX_SIZE})`,
    );
  }
  if (env.ANCHOR_MODE === "none") {
    console.log("ANCHOR_MODE=none: benchmark baseline, FIRs are never anchored on-chain.");
  }
});
