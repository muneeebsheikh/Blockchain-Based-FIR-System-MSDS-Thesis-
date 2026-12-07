import { Contract, JsonRpcProvider, Wallet, type EventLog, type Log } from "ethers";

const FIR_ANCHOR_ABI = [
  "function anchor(bytes32 contentHash, string externalId)",
  "function isAnchored(bytes32 contentHash) view returns (bool)",
  "function anchorBatch(bytes32 merkleRoot, string batchId)",
  "function isBatchAnchored(bytes32 merkleRoot) view returns (bool)",
  "function isAnchorer(address account) view returns (bool)",
  "function owner() view returns (address)",
  "event FIRAnchored(bytes32 indexed contentHash, address indexed submitter, uint256 timestamp, string externalId)",
  "event FIRBatchAnchored(bytes32 indexed merkleRoot, address indexed submitter, uint256 timestamp, string batchId)",
  "error AlreadyAnchored(bytes32 contentHash)",
  "error AlreadyBatchAnchored(bytes32 merkleRoot)",
  "error NotAnchorer(address caller)",
  "error NotOwner(address caller)",
] as const;

export type ChainClients = {
  contract: Contract;
  provider: JsonRpcProvider;
  signerAddress: string;
};

export class ContractMissingError extends Error {
  constructor(address: string) {
    super(
      `No FIRAnchor contract at ${address}. Redeploy the contract and update FIR_CONTRACT_ADDRESS in backend/.env.`,
    );
    this.name = "ContractMissingError";
  }
}

const clientCache = new Map<string, ChainClients>();
/** How often tx.wait() polls for new blocks; ethers defaults to 4 s, longer than a 2 s block period. */
const POLLING_INTERVAL_MS = Number(process.env.CHAIN_POLL_MS ?? 1000);

/** One provider/wallet/contract per configuration, shared by every route and the batch worker. */
export function getChainClients(opts: {
  rpcUrl: string;
  signerKey: `0x${string}`;
  contractAddress: `0x${string}`;
}): ChainClients {
  const key = `${opts.rpcUrl}|${opts.contractAddress.toLowerCase()}|${opts.signerKey}`;
  const cached = clientCache.get(key);
  if (cached) return cached;
  // ethers caches identical calls for 250 ms by default, which would hand back-to-back sends the same nonce.
  const provider = new JsonRpcProvider(opts.rpcUrl, undefined, {
    cacheTimeout: -1,
    pollingInterval: POLLING_INTERVAL_MS,
  });
  const wallet = new Wallet(opts.signerKey, provider);
  const contract = new Contract(opts.contractAddress, FIR_ANCHOR_ABI, wallet);
  const clients = { contract, provider, signerAddress: wallet.address };
  clientCache.set(key, clients);
  return clients;
}

let sendQueue: Promise<unknown> = Promise.resolve();

/**
 * Runs `fn` after every previously queued send has been broadcast. All transactions come from one
 * key, so nonce lookup and broadcast must not interleave; waiting for the receipt happens outside.
 */
function withSendLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = sendQueue.then(fn, fn);
  sendQueue = run.catch(() => undefined);
  return run;
}

/** Checked before every send: a transaction to an address without code would "succeed" and anchor nothing. */
export async function ensureContractDeployed(contract: Contract): Promise<void> {
  if ((await contract.getDeployedCode()) === null) {
    throw new ContractMissingError(String(contract.target));
  }
}

export type ChainStatus = {
  reachable: boolean;
  chainId: number | null;
  contractDeployed: boolean;
  signerAddress: string;
  signerAuthorised: boolean;
};

export async function readChainStatus(clients: ChainClients): Promise<ChainStatus> {
  const status: ChainStatus = {
    reachable: false,
    chainId: null,
    contractDeployed: false,
    signerAddress: clients.signerAddress,
    signerAuthorised: false,
  };
  try {
    status.chainId = Number((await clients.provider.getNetwork()).chainId);
    status.reachable = true;
    status.contractDeployed = (await clients.contract.getDeployedCode()) !== null;
    if (status.contractDeployed) {
      status.signerAuthorised = Boolean(await clients.contract.isAnchorer(clients.signerAddress));
    }
  } catch {
    // leave the remaining fields false
  }
  return status;
}

/** User-facing message for chain errors raised while reading or anchoring. */
export function chainErrorMessage(e: unknown): string {
  if (e instanceof ContractMissingError) return "FIRAnchor contract not found at the configured address";
  const code = (e as { code?: string } | null)?.code;
  if (code === "BAD_DATA") return "FIRAnchor contract not found at the configured address";
  if (code === "ECONNREFUSED" || code === "NETWORK_ERROR") return "Blockchain node unreachable";
  const reason = (e as { revert?: { name?: string } } | null)?.revert?.name;
  if (reason === "NotAnchorer") return "Backend signer is not an authorised anchorer on the contract";
  return "Blockchain node unreachable or contract call failed";
}

export type ChainAnchorEvent = {
  kind: "single" | "batch";
  /** contentHash for single anchors, Merkle root for batches. */
  hash: string;
  /** externalId (FIR reference) for single anchors, batchId for batches. */
  ref: string;
  submitter: string;
  timestamp: number;
  txHash: string;
  blockNumber: number;
};

export type ChainTx = {
  hash: string;
  from: string;
  to: string | null;
};

export type ChainBlock = {
  number: number;
  hash: string;
  parentHash: string;
  timestamp: number;
  transactions: ChainTx[];
};

/** Reads the most recent `maxBlocks` blocks plus every FIRAnchor event from the node. */
export async function readChainOverview(
  provider: JsonRpcProvider,
  contract: Contract,
  maxBlocks: number,
): Promise<{ chainId: number; latestBlock: number; blocks: ChainBlock[]; events: ChainAnchorEvent[] }> {
  const [network, latestBlock] = await Promise.all([provider.getNetwork(), provider.getBlockNumber()]);
  const from = Math.max(0, latestBlock - maxBlocks + 1);
  const numbers = Array.from({ length: latestBlock - from + 1 }, (_, i) => from + i);

  const blocks = await Promise.all(
    numbers.map(async (n): Promise<ChainBlock | null> => {
      const b = await provider.getBlock(n, true);
      if (!b || !b.hash) return null;
      return {
        number: b.number,
        hash: b.hash,
        parentHash: b.parentHash,
        timestamp: b.timestamp,
        transactions: b.prefetchedTransactions.map((t) => ({ hash: t.hash, from: t.from, to: t.to })),
      };
    }),
  );

  const toEvent =
    (kind: ChainAnchorEvent["kind"]) =>
    (e: EventLog | Log): ChainAnchorEvent | null => {
      if (!("args" in e)) return null;
      return {
        kind,
        hash: String(e.args[0]).toLowerCase(),
        submitter: String(e.args[1]),
        timestamp: Number(e.args[2]),
        ref: String(e.args[3]),
        txHash: e.transactionHash,
        blockNumber: e.blockNumber,
      };
    };

  const [singles, batches] = await Promise.all([
    contract.queryFilter(contract.filters.FIRAnchored(), 0, "latest"),
    contract.queryFilter(contract.filters.FIRBatchAnchored(), 0, "latest"),
  ]);
  const events = [...singles.map(toEvent("single")), ...batches.map(toEvent("batch"))].filter(
    (e): e is ChainAnchorEvent => e !== null,
  );

  return {
    chainId: Number(network.chainId),
    latestBlock,
    blocks: blocks.filter((b): b is ChainBlock => b !== null),
    events,
  };
}

export async function anchorOnChain(
  contract: Contract,
  contentHash: `0x${string}`,
  externalId: string,
): Promise<{ txHash: string; blockNumber: number }> {
  await ensureContractDeployed(contract);
  const tx = await withSendLock(() => contract.anchor(contentHash, externalId));
  const receipt = await tx.wait();
  if (!receipt) throw new Error("Missing transaction receipt");
  return { txHash: receipt.hash, blockNumber: receipt.blockNumber };
}

export async function readIsAnchored(contract: Contract, contentHash: `0x${string}`): Promise<boolean> {
  return Boolean(await contract.isAnchored(contentHash));
}

export async function anchorBatchOnChain(
  contract: Contract,
  merkleRoot: `0x${string}`,
  batchId: string,
): Promise<{ txHash: string; blockNumber: number }> {
  await ensureContractDeployed(contract);
  const tx = await withSendLock(() => contract.anchorBatch(merkleRoot, batchId));
  const receipt = await tx.wait();
  if (!receipt) throw new Error("Missing transaction receipt");
  return { txHash: receipt.hash, blockNumber: receipt.blockNumber };
}

export async function readIsBatchAnchored(
  contract: Contract,
  merkleRoot: `0x${string}`,
): Promise<boolean> {
  return Boolean(await contract.isBatchAnchored(merkleRoot));
}
