import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import type { Env } from "../env.js";
import { prisma } from "./prisma.js";
import { firContentHash, type FirPayload } from "./hashCanonical.js";
import { merkleProofsForLeaves } from "./merkle.js";
import { anchorBatchOnChain, chainErrorMessage, getChainClients } from "./chain.js";

const TICK_MS = 5_000;

type ClaimedRow = {
  id: string;
  contentHash: string;
  canonicalPayloadJson: string;
  createdAt: Date;
};

/**
 * Background worker: claims PENDING FIRs and anchors them under one Merkle root.
 * Flush when oldest pending FIR is >= BATCH_INTERVAL_SECONDS old, or pending count >= BATCH_MAX_SIZE.
 */
export function startBatchWorker(env: Env): () => void {
  let running = false;
  let stopped = false;

  let recovered = false;

  const tick = async () => {
    if (stopped || running || env.ANCHOR_MODE !== "batch") return;
    running = true;
    try {
      if (!recovered) {
        await recoverInterruptedBatches(env);
        recovered = true;
      }
      await flushIfNeeded(env);
    } catch (e) {
      console.error("[batchWorker] tick failed", e);
    } finally {
      running = false;
    }
  };

  const timer = setInterval(() => void tick(), TICK_MS);
  void tick();

  return () => {
    stopped = true;
    clearInterval(timer);
  };
}

async function flushIfNeeded(env: Env): Promise<void> {
  const pending = await prisma.fir.findMany({
    where: { integrityStatus: "PENDING", batchId: null, chainBlockNumber: null },
    orderBy: { createdAt: "asc" },
    select: { id: true, createdAt: true },
    take: env.BATCH_MAX_SIZE,
  });
  if (pending.length === 0) return;

  const oldestAgeSec = (Date.now() - pending[0]!.createdAt.getTime()) / 1000;
  const full = pending.length >= env.BATCH_MAX_SIZE;
  const due = oldestAgeSec >= env.BATCH_INTERVAL_SECONDS;
  if (!full && !due) return;

  await processBatch(env);
}

async function processBatch(env: Env): Promise<void> {
  const batchId = randomUUID();

  const claimed = await prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<ClaimedRow[]>`
      UPDATE "Fir"
      SET "batchId" = ${batchId}
      WHERE id IN (
        SELECT id FROM "Fir"
        WHERE "integrityStatus" = 'PENDING'
          AND "batchId" IS NULL
          AND "chainBlockNumber" IS NULL
        ORDER BY "createdAt" ASC
        LIMIT ${env.BATCH_MAX_SIZE}
        FOR UPDATE SKIP LOCKED
      )
      RETURNING id, "contentHash", "canonicalPayloadJson", "createdAt"
    `;
    return rows;
  });

  if (claimed.length === 0) return;
  claimed.sort(byCreatedThenId);

  const valid: ClaimedRow[] = [];
  for (const row of claimed) {
    try {
      const payload = JSON.parse(row.canonicalPayloadJson) as FirPayload;
      if (firContentHash(payload) !== row.contentHash) {
        console.warn(`[batchWorker] skipping corrupted FIR ${row.id}: hash mismatch`);
        await prisma.fir.update({
          where: { id: row.id },
          data: { batchId: null, integrityStatus: "TAMPERED" },
        });
        continue;
      }
      valid.push(row);
    } catch (e) {
      console.warn(`[batchWorker] skipping unreadable FIR ${row.id}`, e);
      await prisma.fir.update({
        where: { id: row.id },
        data: { batchId: null, integrityStatus: "TAMPERED" },
      });
    }
  }

  if (valid.length === 0) return;

  const leafHashes = valid.map((r) => r.contentHash);
  const { root, items: proofs } = merkleProofsForLeaves(leafHashes);

  try {
    const { contract } = getChainClients({
      rpcUrl: env.RPC_URL,
      signerKey: env.SIGNER_PRIVATE_KEY as `0x${string}`,
      contractAddress: env.FIR_CONTRACT_ADDRESS as `0x${string}`,
    });
    const chainReceipt = await anchorBatchOnChain(contract, root, batchId);
    await finalizeBatch(batchId, valid, root, proofs, chainReceipt.txHash, chainReceipt.blockNumber, "worker");
  } catch (e) {
    console.error(
      `[batchWorker] chain anchor failed (${chainErrorMessage(e)}); releasing ${valid.length} FIR(s) for retry`,
      e,
    );
    await prisma.fir.updateMany({
      where: { batchId, integrityStatus: "PENDING" },
      data: { batchId: null },
    });
  }
}

function byCreatedThenId(a: ClaimedRow, b: ClaimedRow) {
  return a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id);
}

async function finalizeBatch(
  batchId: string,
  rows: ClaimedRow[],
  root: string,
  proofs: ReturnType<typeof merkleProofsForLeaves>["items"],
  txHash: string,
  blockNumber: number,
  source: "worker" | "recovery",
): Promise<void> {
  const anchoredAt = new Date();
  for (let i = 0; i < rows.length; i++) {
    await prisma.fir.update({
      where: { id: rows[i]!.id },
      data: {
        merkleRoot: root,
        merkleProof: proofs[i]!.proof as unknown as Prisma.InputJsonValue,
        batchId,
        chainTxHash: txHash,
        chainBlockNumber: blockNumber,
        anchoredAt,
        integrityStatus: "OK",
      },
    });
  }
  await prisma.auditLog.create({
    data: {
      action: "FIR_BATCH_ANCHORED",
      details: { source, batchId, merkleRoot: root, chainTxHash: txHash, chainBlockNumber: blockNumber, count: rows.length, firIds: rows.map((r) => r.id) },
    },
  });
  console.log(`[batchWorker] anchored ${rows.length} FIR(s) batch=${batchId} root=${root} block=${blockNumber} (${source})`);
}

/**
 * A crash between claiming rows and recording the anchor leaves them PENDING with a batchId, which the normal
 * flush never picks up again. On startup, finish those batches whose root reached the chain and release the rest.
 * Assumes a single backend instance runs the worker.
 */
async function recoverInterruptedBatches(env: Env): Promise<void> {
  const stranded = await prisma.fir.findMany({
    where: { integrityStatus: "PENDING", batchId: { not: null }, chainBlockNumber: null },
    select: { id: true, contentHash: true, canonicalPayloadJson: true, createdAt: true, batchId: true },
  });
  if (stranded.length === 0) return;

  const { contract } = getChainClients({
    rpcUrl: env.RPC_URL,
    signerKey: env.SIGNER_PRIVATE_KEY as `0x${string}`,
    contractAddress: env.FIR_CONTRACT_ADDRESS as `0x${string}`,
  });
  const byBatch = new Map<string, ClaimedRow[]>();
  for (const r of stranded) byBatch.set(r.batchId!, [...(byBatch.get(r.batchId!) ?? []), r]);

  for (const [batchId, rows] of byBatch) {
    rows.sort(byCreatedThenId);
    const { root, items } = merkleProofsForLeaves(rows.map((r) => r.contentHash));
    const events = await contract.queryFilter(contract.filters.FIRBatchAnchored!(root));
    const event = events[0];
    if (event) {
      await finalizeBatch(batchId, rows, root, items, event.transactionHash, event.blockNumber, "recovery");
    } else {
      await prisma.fir.updateMany({ where: { batchId, integrityStatus: "PENDING" }, data: { batchId: null } });
      console.warn(`[batchWorker] released ${rows.length} FIR(s) from interrupted batch ${batchId}`);
    }
  }
}
