# FIR Blockchain Integrity — Live Demonstration Runbook

**Thesis:** Design and Implementation of a Permissioned Blockchain-Based FIR Integrity and Audit Framework for Pakistan
**Duration:** about 8–10 minutes, plus questions
**Core message:** *The database can be changed. The blockchain proves it was changed.*

---

## Part 0 — One-time preparation (the day before)

### 0.1 Check the prerequisites

```powershell
node -v                  # v20 or newer
npm -v
Get-Service *postgres*   # Status should be Running
```

If PostgreSQL is stopped: `Start-Service postgresql-x64-16` (adjust to your installed version).

### 0.2 Install, configure and seed (one script)

All demo scripts live in `code\docs\scripts\` (see `code\docs\README.md`). If Windows blocks them, run `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` once.

```powershell
cd 'D:\Me\MS DS\thesis\code\docs\scripts'
.\setup.ps1
```

It installs dependencies, creates `backend\.env` and `frontend\.env.local` from the examples (on first run it stops so you can set `DATABASE_URL` and `JWT_SECRET`), applies migrations, seeds the demo users, and runs the contract tests.

Seeded accounts (all use the password **`ChangeMe123!`**):

| Role    | Email              |
|---------|--------------------|
| Citizen | citizen@local.test |
| Officer | officer@local.test |
| Admin   | admin@local.test   |

### 0.3 Tamper helper script

The demo uses `code/backend/scripts/demo-tamper.ts` (source in **Appendix A**), run through `docs\scripts\tamper.ps1`. It simulates an insider editing the database and can restore the original record.

### 0.4 Run the automated checks (optional, gives you confidence)

```powershell
cd 'D:\Me\MS DS\thesis\code\contracts'; npx hardhat test
cd 'D:\Me\MS DS\thesis\code';           npm run smoke
```

---

## Part 1 — Start the system (30 minutes before the demo)

### Quick start (one command)

```powershell
cd 'D:\Me\MS DS\thesis\code\docs\scripts'
.\start-demo.ps1 -ResetDb
```

In order, it:
1. opens the **blockchain** window (Hardhat node) and waits for port 8545;
2. **deploys** `FIRAnchor` and writes the new address into `backend\.env` automatically;
3. **cleans the database** (`-ResetDb`; old FIRs can't be verified on a fresh chain);
4. opens the **backend** window in batch mode with a **3-minute pending window** (`-Interval 180`);
5. opens the **frontend** and **Prisma Studio** windows, prints the health check and opens the browser.

Options: `-Mode single` (Phase I), `-Interval 300` (longer pending window), `-NoStudio`. Arrange the windows so the blockchain and backend windows are visible to the judge.

> **Warning:** Do **not** close the blockchain window. The chain lives in memory, so closing it erases every block and the deployed contract. To start again, run `.\stop-demo.ps1` and then `.\start-demo.ps1 -ResetDb`.

Individual scripts if you need to restart one piece: `start-chain.ps1`, `deploy-contract.ps1`, `reset-db.ps1`, `start-backend.ps1 [-Mode] [-Interval]`, `start-frontend.ps1`, `start-studio.ps1`, `health.ps1`, `stop-demo.ps1`.

### Manual start (fallback)

Open **five PowerShell terminals** and arrange them so the Hardhat terminal is visible to the judge.

#### Terminal 1 — Blockchain node (keep it open the whole time)

```powershell
cd 'D:\Me\MS DS\thesis\code\contracts'
npx hardhat node
```

Wait for: `Started HTTP and WebSocket JSON-RPC server at http://127.0.0.1:8545/`

> **Warning:** Do **not** close this terminal. The chain lives in memory, so closing it erases every block and the deployed contract.

#### Terminal 2 — Deploy the smart contract

```powershell
cd 'D:\Me\MS DS\thesis\code\contracts'
npx hardhat run scripts/deploy.ts --network localhost
```

Output: `FIRAnchor deployed to 0x...`. Copy that address.

> Always use `--network localhost`. The `npm run deploy:local` script uses `--network hardhat`, a temporary in-process chain that disappears when the script ends.

Open `code/backend/.env` and set:

```
FIR_CONTRACT_ADDRESS="0x...the address you just copied..."
```

(On a fresh node this is usually `0x5FbDB2315678afecb367f032d93F642f64180aa3`.)

#### Terminal 3 — Backend API (and the batch worker)

For the demo, start it with a **3-minute pending window** so there is time to show the Pending state and run the pending-window attack:

```powershell
cd 'D:\Me\MS DS\thesis\code\backend'
$env:BATCH_INTERVAL_SECONDS='180'; npm run dev
```

Wait for: `API listening on http://localhost:4000 (ANCHOR_MODE=batch)`. The batch worker runs inside this process; there is no extra service to start. Keep this terminal visible next to Terminal 1.

Health check (from any terminal) — it should report `anchorMode: batch`:

```powershell
Invoke-RestMethod http://localhost:4000/health
```

> Plain `npm run dev` uses `BATCH_INTERVAL_SECONDS` from `.env` (30 s). The `$env:` override only lasts for that terminal session.

#### Terminal 4 — Frontend

```powershell
cd 'D:\Me\MS DS\thesis\code\frontend'
npm run dev
```

Open **http://localhost:5173**

#### Terminal 5 — Database viewer (Prisma Studio)

```powershell
cd 'D:\Me\MS DS\thesis\code\backend'
npx prisma studio
```

Opens **http://localhost:5555**. Keep the `Fir` table open.

### Browser setup

- **Window A (normal):** sign in as `citizen@local.test`
- **Window B (incognito/private):** sign in as `officer@local.test`
- **Tab C:** Prisma Studio

### Rehearsal check

Submit one practice FIR as the citizen and confirm it appears in the officer's **Queue** as pending, then turns **Secured** after the batch interval.
If you see "Submission failed", go to **Part 9 — Troubleshooting**.

Clean the practice data before the real demo (keeps the users):

```powershell
cd 'D:\Me\MS DS\thesis\code\docs\scripts'
.\reset-db.ps1
```

---

## Part 2 — Introduction (30 seconds)

> "In Pakistan, FIRs can be altered after registration: names changed, times moved, sections removed. My system doesn't stop someone with database access from editing a record. Instead, it makes **every edit detectable**. When an FIR is registered, the citizen immediately gets a receipt signed by the system. A background worker then anchors the FIR's SHA-256 fingerprint on a blockchain, batching many FIRs under one Merkle root. Verification recomputes the fingerprint and compares it with the chain and with the receipt."

---

## Part 3 — Register two FIRs and show the Pending state (about 2 minutes)

> **Timing:** the 3-minute window (`BATCH_INTERVAL_SECONDS=180`) starts when **FIR A** is submitted. Submit both FIRs within about 20 seconds, then go through Parts 3 and 4 before the batch goes out. Need more time? See **Timing controls** at the end of Part 5.

### 3a. Submit FIR A and FIR B

**Window A (Citizen) → Submit FIR.**

| Field       | FIR A (clean, used for the main tamper demo) | FIR B (used for the pending-window attack) |
|-------------|------------------------|------------------------|
| Title       | `Theft of motorcycle at Saddar` | `Mobile snatching at Committee Chowk` |
| Description | `Complainant Ali Raza reports his Honda CD-70 (LEB-1234) was stolen outside his shop at 9:30 PM.` | `Complainant Ali Raza reports his phone was snatched by two men on a motorcycle at 8:15 PM.` |
| Location    | `Saddar Bazaar, Rawalpindi` | `Committee Chowk, Rawalpindi` |
| Incident    | any recent date/time | any recent date/time |

> Both descriptions must contain **Ali Raza**. The tamper script replaces it with "Bilal Khan".

After each submit the success card says **FIR registered. Pending blockchain anchoring.** Click **Download receipt** each time and keep the files (`fir-receipt-<ref>.json`): call them **receipt A** and **receipt B**.

Note both FIR ids from the address bar when you open them (`/my-firs/<id>` for the citizen, `/firs/<id>` for the officer). You need them in Parts 4 and 6.

> "The FIR is registered instantly, and the citizen receives a receipt signed by the system's key. It is not on the blockchain yet; that happens in a batch."

### 3b. Show that the FIRs are pending

- **Window A → My FIRs:** both FIRs show **Pending anchoring**. The page refreshes itself every 5 seconds.
- **Terminal 1 (Hardhat):** no new transaction.
- **Chain page:** no new block.
- **Window B (Officer) → Queue → open FIR A:** the chain section says **Mode: pending batch**, with a snippet of the receipt signature. Click **Full verification (DB + chain)**:

```
Result: PENDING (pending)
Canonical JSON matches stored hash: true
DB columns match canonical JSON: true
Overall on-chain commitment OK: false
Still pending batch anchor — not marked TAMPERED solely for missing chain record.
```

- **Tab C (Prisma Studio) → `Fir`:** `integrityStatus = PENDING`, `receiptSignature` filled in, `chainBlockNumber` empty.

### 3c. Check the genuine receipt (no sign-in needed)

Open **http://localhost:5173/verify-receipt** (the **Verify receipt** link in the navigation) and upload or paste **receipt A**.

- ✓ Cryptographic signature is valid and matches the system signer
- ✓ An FIR with this reference exists in the database
- ✓ Receipt fingerprint still matches the database content hash
- … FIR has been anchored on the blockchain: **pending**
- Summary: *"Receipt is authentic. Blockchain anchoring is still pending for this FIR."*

> "Anyone holding the receipt, such as the citizen, a lawyer or a court, can check it without an account. The signature proves the system issued it, for exactly this fingerprint, at this time."

---

## Part 4 — Pending-window attack on FIR B (1 minute, before the batch goes out)

> "What if an insider changes an FIR in the gap before it reaches the blockchain? He also recomputes the hash, so the database looks consistent and the worker anchors his version."

```powershell
cd 'D:\Me\MS DS\thesis\code\backend'
npx tsx scripts/demo-tamper.ts <FIR_B_ID> smart
```

Do **not** use `naive` here. The worker would detect the mismatch, mark FIR B TAMPERED and leave it out of the batch. That's a valid result, but it muddles the story.

Leave FIR B tampered for the rest of the demo. Restoring it later doesn't help, because the chain will hold the forged fingerprint.

---

## Part 5 — The batch goes out (about 1.5 minutes)

### 5a. One transaction for many FIRs

When the 3 minutes are up (the worker checks every 5 seconds):

- **Terminal 1:** **one** `anchorBatch` transaction appears.
- **Window A → My FIRs:** both badges flip to **Secured on blockchain** without a page reload.
- **Chain page:** **one** teal Merkle-batch block holding both FIRs.

> "Many FIRs, one transaction, one Merkle root. Cost scales with time, not with the number of FIRs. Personal data stays off-chain."

### 5b. Show the anchor and verify FIR A

**Window B (Officer) → open FIR A** (refresh the page). The chain section now shows:

- **Mode: Merkle batch** (with the batch id)
- **Merkle root**, and the **proof length** (number of steps from this FIR to the root)
- **Tx** and **Block**, which match Terminal 1

Click **Full verification (DB + chain)**:

```
Result: OK (merkle_batch)
Canonical JSON matches stored hash: true
DB columns match canonical JSON: true
Overall on-chain commitment OK: true
Merkle proof valid (leaf → root): true
Batch root anchored on-chain: true
```

> "Verification recomputes the FIR's hash, walks its Merkle proof up to the root, and asks the smart contract whether that root was anchored. Everything matches, so the record is authentic."

### 5c. The citizen can check too

**Window A → My FIRs → View** on FIR A. The page runs an integrity check automatically:

- ✓ Your FIR text is unchanged since you submitted it
- ✓ Your FIR's proof links it to the batch recorded on the blockchain
- "Verified: your FIR is authentic and has not been altered."

> "The complainant doesn't have to trust the police database. They can check their own FIR against the blockchain at any time. A citizen can only see their own FIRs."

### 5d. The receipt exposes the pending-window attack

On **/verify-receipt**:

- **Receipt A:** every check is ✓, including *FIR has been anchored on the blockchain* and *Anchored database hash still matches the receipt fingerprint*. Summary: *"Receipt is authentic and the FIR matches the blockchain record."*
- **Receipt B:**
  - ✓ Cryptographic signature is valid and matches the system signer
  - ✗ Receipt fingerprint still matches the database content hash
  - ✗ Anchored database hash still matches the receipt fingerprint
  - Summary: *"Tamper detected: the database content hash no longer matches the receipt fingerprint."*

> "The database and the batch both accepted the forged version of FIR B. But the citizen's signed receipt proves what was originally registered. Even the gap before anchoring is covered."

### Timing controls

- **More time:** stop the backend (`Ctrl+C`) and restart it with a bigger value, for example `$env:BATCH_INTERVAL_SECONDS='300'; npm run dev`. Pending FIRs are stored in the database, so they survive the restart.
- **Trigger the batch yourself:** start the backend with `$env:BATCH_INTERVAL_SECONDS='3600'`. When you're ready for Part 5, restart it with `$env:BATCH_INTERVAL_SECONDS='10'; npm run dev`. The batch goes out within about 15 seconds.
- The timer runs from the **oldest** pending FIR, so FIRs submitted later are pending for less time.
- A batch also goes out early once `BATCH_MAX_SIZE` FIRs (64) are pending.
- **Phase I behaviour** (anchor every FIR immediately, no pending state): set `ANCHOR_MODE=single` in `code/backend/.env` and restart the API. Receipts are still issued.

---

## Part 6 — Tamper with a secured FIR (2 minutes, the key moment)

All commands in this part use **FIR A**, which is now **Secured** in a Merkle batch. `<FIR_ID>` below means FIR A's id.

> Tip: open the **Chain** page in a third window first, so the judge can watch FIR A's node turn red live.

### Attack 1 — Naive insider edits the FIR text

**Option 1 (visual): Tab C (Prisma Studio) → `Fir` table → FIR A's row.** Change `description` from `...Ali Raza...` to `...Bilal Khan...` → **Save 1 change**.

**Option 2 (script):**

```powershell
cd 'D:\Me\MS DS\thesis\code\backend'
npx tsx scripts/demo-tamper.ts <FIR_ID> naive
```

> "I'm now a corrupt insider with direct database access, and I've changed the complainant's name."

Back in **Window B**, refresh the page. A tamper warning appears, and **Database columns (unchecked — edited outside anchored snapshot)** shows the altered text next to the original anchored record.

Click **Full verification**:

```
Result: TAMPERED (merkle_batch)
Canonical JSON matches stored hash: true
DB columns match canonical JSON: false      <- the visible text was changed
```

> "The edited record no longer matches the fingerprint that was anchored on the blockchain. Tampering detected."

**Tip:** in **Window A → My FIRs → View**, click **Check again**. The citizen sees ✗ and a warning, with the altered text next to what they originally submitted.

Restore the record before Attack 2:

```powershell
cd 'D:\Me\MS DS\thesis\code\backend'
npx tsx scripts/demo-tamper.ts <FIR_ID> restore
```

> If you edited in Prisma Studio (Option 1), the script has no backup to restore. Either change the text back by hand in Prisma Studio, or use Option 2 so restore works.

### Attack 2 — Smart insider also rewrites the stored hash

> "A smarter attacker would edit the text, rebuild the JSON, and recompute the hash, so the database looks internally consistent."

```powershell
cd 'D:\Me\MS DS\thesis\code\backend'
npx tsx scripts/demo-tamper.ts <FIR_ID> smart
```

The script prints the original hash and the forged hash.

In **Window B**, refresh, then click **Full verification**:

```
Result: TAMPERED (merkle_batch)
Canonical JSON matches stored hash: true     <- database is self-consistent
DB columns match canonical JSON:   true      <- database is self-consistent
Overall on-chain commitment OK:    false
Merkle proof valid (leaf → root):  false     <- the forged hash doesn't lead to the anchored root
Batch root anchored on-chain:      true      <- the original batch is still on-chain
```

> "Inside the database everything looks perfect. But the forged fingerprint no longer leads, through its Merkle proof, to the root recorded on the blockchain in block N. **The database can be rewritten, but the chain's history cannot.**"

On the **Chain** page, FIR A turns **red with ✗ tampered**.

Restore afterwards (or after Part 7):

```powershell
npx tsx scripts/demo-tamper.ts <FIR_ID> restore
```

Click **Full verification** again → **OK (merkle_batch)**, and FIR A turns green on the Chain page.

---

## Part 7 — Show the blockchain itself (1 minute)

### 7a. Visual chain (UI)

**Window B (Officer) → Chain** (top navigation, or http://localhost:5173/chain).

The page draws the chain as a flow chart, refreshing every 5 seconds:

- Each **node is a block**: block number, block hash, previous hash (`prev`), and time.
- **Green arrows labelled "linked"** mean the block's `prev` equals the previous block's `hash`. This is the hash chain.
- Node colours: grey = genesis, purple = contract deploy, blue = single FIR anchor, teal = Merkle batch.
- Anchor blocks list the **FIR title** (click it to open the FIR), the FIR's hash, and **✓ matches chain**.
- After a tamper (Part 6), that FIR turns **red with ✗ tampered**, and its block gets a red border, because the database record no longer leads to the value anchored on-chain. After `restore`, it turns green again.
- FIR B still shows **✓ matches chain** here, because its forged fingerprint was the one batched. This is why the citizen's receipt (Part 5d) matters for the pending window.

> "Here is the chain itself. Every block points to the one before it. My FIR is in block N with its fingerprint. If anyone edits the database, the FIR turns red here, because the chain still holds the original fingerprint."

Tip: keep this page open in a third window during Part 6 so the judge watches the node turn red live.

### 7b. Low-level proof (Hardhat console, optional)

New terminal:

```powershell
cd 'D:\Me\MS DS\thesis\code\contracts'
npx hardhat console --network localhost
```

Then paste these lines one at a time:

```js
// 1. The chain's latest block
const latest = await ethers.provider.getBlock("latest"); latest

// 2. Blocks are linked: each block stores the previous block's hash
const prev = await ethers.provider.getBlock(latest.number - 1)
prev.hash === latest.parentHash        // -> true

// 3. Connect to the deployed contract (use your FIR_CONTRACT_ADDRESS from code/backend/.env)
const c = await ethers.getContractAt("FIRAnchor", "<FIR_CONTRACT_ADDRESS>")

// 4. Ledger of every Merkle batch anchored by the worker
const bev = await c.queryFilter(c.filters.FIRBatchAnchored())
bev.map(e => ({ block: e.blockNumber, root: e.args[0], batchId: e.args[3], time: new Date(Number(e.args[2]) * 1000).toISOString() }))

// 5. Ask the chain directly: is FIR A's batch root anchored? (root from the officer FIR page)
await c.isBatchAnchored("<paste the Merkle root>")   // -> true

// 6. Single-FIR anchors (only exist if you used ANCHOR_MODE=single)
const evs = await c.queryFilter(c.filters.FIRAnchored())
evs.map(e => ({ block: e.blockNumber, hash: e.args[0], ref: e.args[3], time: new Date(Number(e.args[2]) * 1000).toISOString() }))
```

Type `.exit` to leave.

> In batch mode only the **Merkle root** goes on-chain, not each FIR's hash, so `c.isAnchored("<FIR hash>")` returns **false** even for an untouched batched FIR. Use `isBatchAnchored(root)` instead. Checking that an FIR belongs to the root is done with its Merkle proof, which the Verify button does.

> "Each block contains the hash of the previous one. Changing an old block would break every block after it. The contract's event log is an append-only ledger of every batch root and when it was recorded."

**If asked "Couldn't the attacker just anchor the forged hash too?":**

> "No. The contract only accepts anchors from authorised police signer accounts; anyone else is rejected with `NotAnchorer`. Even an authorised insider can't backdate: a forged anchor would appear in a *later* block, with a *later* timestamp, as an extra entry in the ledger in step 4, and it wouldn't match the citizen's signed receipt."

Optional proof in the console (account #1 is not authorised):

```js
const [, outsider] = await ethers.getSigners()
await c.isAnchorer(outsider.address)                                  // -> false
await c.connect(outsider).anchor(ethers.ZeroHash, "forged")           // -> reverts: NotAnchorer
```

### 7c. Permissioned writing (scripted, about 2 minutes)

Shows who is allowed to write to the chain. In a new PowerShell window:

```powershell
cd 'D:\Me\MS DS\thesis\code\docs\scripts'
.\permission-demo.ps1
```

It pauses after each step; press Enter to move on. "Station B" is Hardhat account #1: a funded account on the same chain, standing in for a second police station.

| Step | What happens | Say |
|---|---|---|
| 1 | Shows the owner (police authority) and that only the authority's key is an anchorer | "Anyone on the network can read; only authorised keys can write." |
| 2 | Station B calls `anchorBatch` | Refused: `NotAnchorer(0x7099…)` |
| 3 | Station B tries `addAnchorer` on itself | Refused: `NotOwner(0x7099…)`. "It can't grant itself rights." |
| 4 | Authority calls `addAnchorer(Station B)` | Mined in a block. "Onboarding a station is an on-chain act." |
| 5 | Station B anchors a batch | Accepted, root recorded |
| 6 | Authority calls `removeAnchorer(Station B)` | "A compromised or decommissioned key is revoked." |
| 7 | Station B tries again | Refused: `NotAnchorer` |
| 8 | Lists every `AnchorerAdded` / `AnchorerRemoved` event with its block | "Membership changes are themselves in the tamper-evident ledger." |

Afterwards, the new blocks are visible on the Chain page. Run this after Part 6 so the extra blocks don't distract from the batch story.

> "This is permissioning at the contract level, which runs today. On a production network (Hyperledger Besu with QBFT), the nodes themselves are permissioned too: only validators held by police, judiciary and prosecution produce blocks."

---

## Part 8 — Officer bulk import (1–2 minutes, optional)

Citizen FIRs are already batched automatically (Part 5). This optional step shows an officer importing several FIRs at once: they are anchored **immediately** in one `anchorBatch` call, without waiting for the worker.

> "One transaction per FIR doesn't scale nationally. A station can commit up to 64 FIRs under a single Merkle root, which is one transaction. Each FIR keeps a short proof linking it to that root."

Run `.\bulk-import.ps1` from `code\docs\scripts`, or paste this into a PowerShell terminal:

```powershell
$api = 'http://localhost:4000'
$login = Invoke-RestMethod -Method Post -Uri "$api/api/auth/login" -ContentType 'application/json' `
  -Body (@{ email = 'officer@local.test'; password = 'ChangeMe123!' } | ConvertTo-Json)
$headers = @{ Authorization = "Bearer $($login.token)" }

$body = @{
  items = @(
    @{ title = 'Mobile snatching, Blue Area';    description = 'Complainant reports phone snatched by two men on a motorcycle.';   locationText = 'Blue Area, Islamabad' },
    @{ title = 'House burglary, G-9';            description = 'Jewellery and cash stolen while family was away for the weekend.'; locationText = 'G-9/2, Islamabad' },
    @{ title = 'Vehicle theft, F-10 Markaz';     description = 'Toyota Corolla ABC-567 stolen from parking area at night.';         locationText = 'F-10 Markaz, Islamabad' },
    @{ title = 'Fraud complaint, online';        description = 'Complainant defrauded of PKR 50,000 through a fake online seller.'; locationText = 'Online' },
    @{ title = 'Shop break-in, Committee Chowk'; description = 'Shutter lock broken and electronics stolen from the shop overnight.'; locationText = 'Committee Chowk, Rawalpindi' }
  )
} | ConvertTo-Json -Depth 5

$batch = Invoke-RestMethod -Method Post -Uri "$api/api/firs/batch" -Headers $headers -ContentType 'application/json' -Body $body
$batch | ConvertTo-Json -Depth 5
```

Point out:

- **Five FIRs**, one `merkleRoot`, one `chainTxHash`, one block. Terminal 1 shows a **single** `anchorBatch` transaction.
- Each item has a `proofLength` of 2–3 (about log2 5).

In **Window B → Queue**, open any batch FIR and click **Full verification**:

```
Result: OK (merkle_batch)
Merkle proof valid (leaf -> root): true
Batch root anchored on-chain: true
Proof length: 3
```

> "Verification hashes the FIR, walks the proof up to the root, and checks that the root is on-chain. Five FIRs, one transaction. With 64 FIRs, it's still one transaction and at most 6 proof steps."

**Optional:** tamper with a batch FIR using `npx tsx scripts/demo-tamper.ts <id> smart`. Verify shows `Merkle proof valid: false`, because the forged leaf no longer leads to the anchored root. Run `restore` afterwards.

---

## Part 9 — Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| "Submission failed…" and `ECONNREFUSED 127.0.0.1:8545` in Terminal 3 | Hardhat node not running | Restart Terminal 1, **redeploy** (Terminal 2), update `.env`, restart backend |
| Backend exits with `Startup check failed: No FIRAnchor contract at 0x...` | Hardhat was restarted, or `FIR_CONTRACT_ADDRESS` is stale | Redeploy, copy the new address into `.env`, restart backend |
| Backend exits with `Signer 0x... is not an authorised anchorer` | `SIGNER_PRIVATE_KEY` is not the deployer key | Use the deployer key, or redeploy with `ANCHORERS=<address>` set |
| Backend exits with `Blockchain node not reachable` | Hardhat node not running | Start Terminal 1, deploy, then the backend |
| Worker logs `contract not found at the configured address` | Chain restarted while the backend was running | FIRs stay Pending (nothing is lost). Redeploy, update `.env`, restart the backend |
| `EADDRINUSE :4000` / `:5173` / `:8545` | An old process is still running | `Get-NetTCPConnection -LocalPort 4000 \| Select OwningProcess` then `Stop-Process -Id <id>` |
| Login fails | Users not seeded | `npx prisma db seed` in `code/backend` |
| Prisma error about a `merkleRoot` column | Migration not applied | `npx prisma migrate deploy` in `code/backend` |
| Old FIRs show TAMPERED / not on-chain | Hardhat was restarted; chain wiped | Expected. Submit fresh FIRs for the demo. |
| Browser CORS error | Frontend running on another port | Make sure `CORS_ORIGIN` in `.env` includes that port |
| `No backup found; nothing to restore` | Restore run without a prior script tamper | Edit the text back in Prisma Studio, or tamper via the script first |
| FIRs stay **Pending anchoring** too long | Interval longer than expected, or worker failing | Check Terminal 3 for worker errors; restart with `$env:BATCH_INTERVAL_SECONDS='10'; npm run dev` |
| FIRs turn Secured before you're ready | Interval too short (plain `npm run dev` uses 30 s) | Restart the backend with `$env:BATCH_INTERVAL_SECONDS='180'` (or `'3600'` and trigger manually) |
| `/health` shows `anchorMode: single`, no pending state | `ANCHOR_MODE=single` in `.env` | Set `ANCHOR_MODE=batch` and restart the backend |
| Prisma error about a `receiptSignature` column | Migration not applied | `npx prisma migrate deploy` in `code/backend` |
| `c.isAnchored(hash)` returns false for a good FIR | Batched FIRs only anchor the Merkle root | Use `c.isBatchAnchored(root)` (Part 7b) |

**Golden rule:** start everything in this order: Hardhat node → deploy → update `.env` → backend → frontend.

---

## Part 10 — Likely judge questions

**Why not store the whole FIR on the blockchain?**
Privacy (FIRs contain personal data), cost, and size. A 32-byte SHA-256 hash is enough to prove the content hasn't changed. This is the standard off-chain-data / on-chain-proof pattern.

**Isn't Hardhat just running on your laptop?**
Yes, it's the development network for the prototype. The same Solidity contract deploys unchanged to a permissioned EVM network (for example Hyperledger Besu with QBFT consensus) whose validator nodes are held by independent institutions: police, judiciary, and prosecution. No single party can then rewrite history. (See `Report/Thesis_II_Increment_Plan.md`, EVM vs Fabric.)

**What if someone deletes the FIR from the database?**
The on-chain batch root remains, with its batch id and timestamp (Part 7 ledger), and the citizen still holds the signed receipt with the FIR reference and fingerprint. Together they prove the FIR existed, so the deletion is detectable.

**Why SHA-256 and canonical JSON?**
Canonical JSON (fixed key order) makes sure the same FIR always produces the same bytes, so the hash is deterministic. SHA-256 is collision-resistant: finding a different FIR with the same hash is computationally infeasible.

**Why Merkle trees?**
One transaction anchors N FIRs. Each proof is only log2(N) hashes, and any FIR can be verified independently without revealing the other FIRs in the batch.

**Why not anchor each FIR immediately?**
A transaction per FIR is slow and expensive at national scale. Registration is instant, the citizen gets a signed receipt, and a background worker anchors pending FIRs every few seconds or minutes in one Merkle batch. `ANCHOR_MODE=single` keeps the immediate Phase I path for comparison.

**What protects an FIR while it is pending?**
The signed receipt. It contains the reference, the fingerprint and the registration time, signed with the system's key. If anyone changes the FIR before or after it is batched, the receipt no longer matches (Part 5d). The receipt itself can't be edited, because changing it breaks the signature.

**What if two workers run at once?**
Each worker claims pending rows with `FOR UPDATE SKIP LOCKED`, so no FIR can be put into two batches. If anchoring fails, the rows are released and retried in the next batch.

**Can anyone write to the contract?**
No. `anchor` and `anchorBatch` only accept authorised anchorer accounts (police signers), and only the contract owner can add or remove them; every change is logged as an `AnchorerAdded` / `AnchorerRemoved` event. A multi-node permissioned network (M2) would add institutional validators on top of this.

**What does the audit log contain?**
Every create (`FIR_CREATED_PENDING`, or `FIR_CREATED_ANCHORED` in single mode), batch (`FIR_BATCH_ANCHORED`, from the worker or an officer import), and verification (`FIR_VERIFY`), with actor, time, and hash details. It's visible in Prisma Studio → `AuditLog`.

---

## Part 11 — Shut down after the demo

Press `Ctrl+C` in Terminals 1, 3, 4, and 5. If anything is still holding a port:

```powershell
foreach ($p in 8545,4000,5173,5555) {
  Get-NetTCPConnection -LocalPort $p -ErrorAction SilentlyContinue |
    ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }
}
```

---

## Appendix A — `code/backend/scripts/demo-tamper.ts`

Simulates an insider attack for the demo. **Local demo use only.**

| Mode      | What it does |
|-----------|--------------|
| `naive`   | Changes `description` only; the stored hash is left untouched |
| `smart`   | Changes `description`, rebuilds the canonical JSON, and recomputes `contentHash` |
| `restore` | Puts back the original text, JSON, and hash from `demo-backup-<id>.json` |

```ts
import { PrismaClient } from "@prisma/client";
import fs from "node:fs";
import path from "node:path";
import { canonicalizePayload, firContentHash, type FirPayload } from "../src/lib/hashCanonical.js";

const prisma = new PrismaClient();
const [, , firId, mode] = process.argv;

if (!firId || !["naive", "smart", "restore"].includes(mode ?? "")) {
  console.log("Usage: npx tsx scripts/demo-tamper.ts <firId> naive|smart|restore");
  process.exit(1);
}

const backupFile = path.join(process.cwd(), `demo-backup-${firId}.json`);

async function main() {
  const fir = await prisma.fir.findUnique({ where: { id: firId } });
  if (!fir) throw new Error(`FIR ${firId} not found`);

  if (mode === "restore") {
    if (!fs.existsSync(backupFile)) throw new Error("No backup found; nothing to restore");
    const b = JSON.parse(fs.readFileSync(backupFile, "utf8"));
    await prisma.fir.update({
      where: { id: firId },
      data: {
        description: b.description,
        canonicalPayloadJson: b.canonicalPayloadJson,
        contentHash: b.contentHash,
        integrityStatus: "OK",
      },
    });
    fs.unlinkSync(backupFile);
    console.log("Restored original record. Hash:", b.contentHash);
    return;
  }

  if (!fs.existsSync(backupFile)) {
    fs.writeFileSync(
      backupFile,
      JSON.stringify({
        description: fir.description,
        canonicalPayloadJson: fir.canonicalPayloadJson,
        contentHash: fir.contentHash,
      }),
    );
  }

  const forgedDescription = fir.description.replace(/Ali Raza/g, "Bilal Khan") + " [altered]";

  if (mode === "naive") {
    await prisma.fir.update({ where: { id: firId }, data: { description: forgedDescription } });
    console.log("NAIVE tamper: description changed; hash left untouched.");
    return;
  }

  const original = JSON.parse(fir.canonicalPayloadJson) as FirPayload;
  const forgedPayload: FirPayload = { ...original, description: forgedDescription };
  const forgedHash = firContentHash(forgedPayload);
  await prisma.fir.update({
    where: { id: firId },
    data: {
      description: forgedDescription,
      canonicalPayloadJson: canonicalizePayload(forgedPayload),
      contentHash: forgedHash,
    },
  });
  console.log("SMART tamper: text, canonical JSON and hash all rewritten.");
  console.log("  original hash:", fir.contentHash);
  console.log("  forged hash:  ", forgedHash);
}

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
```

---

## Appendix B — One-page cheat sheet

```
All from code\docs\scripts:
Start:   .\start-demo.ps1 -ResetDb      (chain, deploy + .env, clean DB, backend 180s, frontend, Studio)
Check:   .\health.ps1
Stop:    .\stop-demo.ps1
Web:     http://localhost:5173          Prisma Studio: http://localhost:5555

Logins: citizen@ / officer@ / admin@local.test    password: ChangeMe123!

Demo (3-minute window starts at FIR A):
  Submit FIR A + FIR B (both "Ali Raza") -> download receipt A + B
  -> My FIRs: Pending anchoring; Officer Verify: PENDING; /verify-receipt A: authentic, pending
  -> tamper smart FIR B (pending-window attack)
  -> wait: ONE anchorBatch in the chain window; badges -> Secured; Chain: one teal batch block
  -> Officer Verify FIR A: OK (merkle_batch)
  -> /verify-receipt A: all OK;  B: signature valid, hash mismatch = TAMPER
  -> FIR A: naive -> TAMPERED -> restore -> smart -> TAMPERED (Merkle proof false) -> restore -> OK
  -> Chain page (FIR A red, then green) -> hardhat console (optional)
  -> permissioned writing: .\permission-demo.ps1 (Enter between steps)
  -> officer bulk import (optional): .\bulk-import.ps1

Tamper:            .\tamper.ps1 -Id <id> -Mode naive|smart|restore
Trigger batch now: close the backend window, then .\start-backend.ps1 -Interval 10
Phase I mode:      close the backend window, then .\start-backend.ps1 -Mode single
```
