/**
 * Live demo of contract-level permissioning on the running chain:
 * an outside account is refused, the owner authorises it, it can anchor, the owner revokes it, it is refused again.
 *
 * Run via docs\scripts\permission-demo.ps1, or:
 *   FIR_CONTRACT_ADDRESS=0x... npx hardhat run scripts/permission-demo.ts --network localhost
 * PERMISSION_DEMO_NOPAUSE=1 skips the "press Enter" pauses.
 */
import { ethers, network } from "hardhat";
import * as fs from "fs";
import * as path from "path";
import * as readline from "readline";

const noPause = process.env.PERMISSION_DEMO_NOPAUSE === "1";

const c = {
  ok: (s: string) => `\x1b[32m${s}\x1b[0m`,
  bad: (s: string) => `\x1b[31m${s}\x1b[0m`,
  head: (s: string) => `\x1b[36m${s}\x1b[0m`,
  dim: (s: string) => `\x1b[90m${s}\x1b[0m`,
};

const lines: string[] = [];
const waiters: (() => void)[] = [];
const rl = noPause ? null : readline.createInterface({ input: process.stdin });
rl?.on("line", (l) => (waiters.length ? waiters.shift()!() : lines.push(l)));

async function pause() {
  if (!rl) return;
  process.stdout.write(c.dim("\n  Press Enter to continue..."));
  if (lines.length) {
    lines.shift();
    process.stdout.write("\n");
    return;
  }
  await new Promise<void>((resolve) => waiters.push(resolve));
}

function step(n: number, title: string) {
  console.log(`\n${c.head(`Step ${n}. ${title}`)}`);
}

function contractAddress(): string {
  if (process.env.FIR_CONTRACT_ADDRESS) return process.env.FIR_CONTRACT_ADDRESS;
  const file = path.join(__dirname, "..", "deployments", network.name, "FIRAnchor.json");
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, "utf8")).address;
  throw new Error("Set FIR_CONTRACT_ADDRESS or deploy first (docs\\scripts\\deploy-contract.ps1).");
}

/** Sends a transaction expected to revert; prints the custom error name. */
async function expectRevert(label: string, send: () => Promise<unknown>) {
  try {
    await send();
    console.log(`  ${c.bad("UNEXPECTED: transaction succeeded")} (${label})`);
  } catch (e: any) {
    const decoded = e?.revert ? `${e.revert.name}(${[...e.revert.args].join(", ")})` : null;
    const fromMessage = String(e?.message ?? e).match(/custom error '([^']+)'/)?.[1]?.replace(/"/g, "");
    console.log(`  ${c.ok("Refused by the contract:")} ${decoded ?? fromMessage ?? e?.shortMessage ?? String(e)}`);
  }
}

async function main() {
  const address = contractAddress();
  if ((await ethers.provider.getCode(address)) === "0x") {
    throw new Error(`No contract at ${address} on ${network.name}. Run docs\\scripts\\deploy-contract.ps1.`);
  }
  const [authority, stationB] = await ethers.getSigners();
  const fir = await ethers.getContractAt("FIRAnchor", address);
  const asStationB = fir.connect(stationB!);
  const stamp = Date.now();

  console.log(c.head("Permissioned anchoring demo"));
  console.log(`  Network ${network.name} (chainId ${(await ethers.provider.getNetwork()).chainId}), FIRAnchor at ${address}`);

  step(1, "Who may write to the FIR contract?");
  const owner = await fir.owner();
  console.log(`  Owner (police authority):        ${owner}`);
  console.log(`  Authority is an anchorer:        ${c.ok(String(await fir.isAnchorer(authority!.address)))}  (the backend signs with this key)`);
  console.log(`  Station B account:               ${stationB!.address}`);
  console.log(`  Station B is an anchorer:        ${c.bad(String(await fir.isAnchorer(stationB!.address)))}`);
  console.log(c.dim("  Station B is a funded account on the same chain: it can read everything, but has no write permission."));
  await pause();

  step(2, "Station B tries to anchor a batch of FIR fingerprints");
  await expectRevert("unauthorised anchor", async () =>
    (await asStationB.anchorBatch(ethers.id(`forged root ${stamp}`), `station-b-forged-${stamp}`)).wait(),
  );
  await pause();

  step(3, "Station B tries to authorise itself");
  await expectRevert("self-authorisation", async () => (await asStationB.addAnchorer(stationB!.address)).wait());
  await pause();

  step(4, "The authority grants Station B anchoring rights");
  const addTx = await fir.addAnchorer(stationB!.address);
  const addRcpt = await addTx.wait();
  console.log(`  addAnchorer mined in block #${addRcpt!.blockNumber}, tx ${addTx.hash}`);
  console.log(`  Station B is an anchorer:        ${c.ok(String(await fir.isAnchorer(stationB!.address)))}`);
  await pause();

  step(5, "Station B anchors a batch");
  const root = ethers.id(`station b root ${stamp}`);
  const batchTx = await asStationB.anchorBatch(root, `station-b-${stamp}`);
  const batchRcpt = await batchTx.wait();
  console.log(`  ${c.ok("Accepted:")} anchorBatch mined in block #${batchRcpt!.blockNumber}`);
  console.log(`  Root ${root} anchored: ${c.ok(String(await fir.isBatchAnchored(root)))}`);
  await pause();

  step(6, "The authority revokes Station B");
  const rmTx = await fir.removeAnchorer(stationB!.address);
  const rmRcpt = await rmTx.wait();
  console.log(`  removeAnchorer mined in block #${rmRcpt!.blockNumber}`);
  console.log(`  Station B is an anchorer:        ${c.bad(String(await fir.isAnchorer(stationB!.address)))}`);
  await pause();

  step(7, "Station B tries again after revocation");
  await expectRevert("revoked anchor", async () =>
    (await asStationB.anchorBatch(ethers.id(`late root ${stamp}`), `station-b-late-${stamp}`)).wait(),
  );
  await pause();

  step(8, "Every permission change is itself on the chain");
  const added = await fir.queryFilter(fir.filters.AnchorerAdded());
  const removed = await fir.queryFilter(fir.filters.AnchorerRemoved());
  const events = [
    ...added.map((e) => ({ block: e.blockNumber, text: `AnchorerAdded   ${e.args[0]}` })),
    ...removed.map((e) => ({ block: e.blockNumber, text: `AnchorerRemoved ${e.args[0]}` })),
  ].sort((a, b) => a.block - b.block);
  for (const e of events) console.log(`  block #${String(e.block).padEnd(4)} ${e.text}`);
  console.log(c.dim("\n  These blocks also appear on the Chain page of the web app."));
}

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(() => rl?.close());
