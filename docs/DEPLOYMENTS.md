# Deployments and chain inspection

Contract metadata is not shown in the web UI (apart from the Chain page). Use this file plus the generated JSON under `contracts/deployments/` after each deploy.

## Local Hardhat node

The quickest path is `docs\scripts\start-demo.ps1`, which does all of this. Step by step:

1. Start an RPC node (chain id `31337`, set in `contracts/hardhat.config.ts`):

   `docs\scripts\start-chain.ps1` (or `cd code/contracts && npx hardhat node`)

2. Deploy `FIRAnchor` and write its address into `backend/.env`:

   `docs\scripts\deploy-contract.ps1`

   Manual equivalent: `cd code/contracts && npx hardhat run scripts/deploy.ts --network localhost`, then copy `address` from `code/contracts/deployments/localhost/FIRAnchor.json` into `code/backend/.env` as `FIR_CONTRACT_ADDRESS`.

3. `RPC_URL` points at `http://127.0.0.1:8545` and `SIGNER_PRIVATE_KEY` is the well-known Hardhat dev key #0 (see `code/backend/env.example`, **local only**).

4. Restart the backend. On startup it checks that the node is reachable, the chain id matches `CHAIN_ID`, a contract exists at `FIR_CONTRACT_ADDRESS`, and the signer is an authorised anchorer. If any check fails it exits with a message saying what to fix.

Hardhat keeps the chain in memory: after every node restart, redeploy and restart the backend. Old FIRs can't be verified on the new chain, so clean them with `docs\scripts\reset-db.ps1`.

## Access control

- The deploying account becomes the contract `owner` and the first authorised anchorer.
- Only authorised anchorers can call `anchor` / `anchorBatch`; others revert with `NotAnchorer`.
- The owner manages the list with `addAnchorer`, `removeAnchorer` and `transferOwnership`. Each change emits an event.
- To authorise more signer accounts at deploy time: `docs\scripts\deploy-contract.ps1 -Anchorers '0xabc...,0xdef...'` (sets the `ANCHORERS` variable read by `contracts/scripts/deploy.ts`).
- The deployment JSON records `owner` and `anchorers`.

## Inspecting state without a product screen

- **Health:** `docs\scripts\health.ps1` (or `GET http://localhost:4000/health`) shows chain reachability, chain id, whether the contract exists, and whether the signer is authorised.
- **CLI:** `cd code/contracts && npx hardhat console --network localhost`, then call `FIRAnchor` view functions (`isAnchored`, `isBatchAnchored`, `isAnchorer`, `owner`) or query the `FIRAnchored` / `FIRBatchAnchored` events.
- **Artifacts:** the contract ABI and bytecode live under `code/contracts/artifacts/contracts/FIRAnchor.sol/FIRAnchor.json`.
