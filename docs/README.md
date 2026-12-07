# Docs and demo scripts

| File | What it's for |
|---|---|
| [LOCAL_SETUP.md](LOCAL_SETUP.md) | Prerequisites, database creation, first-time setup |
| [DEPLOYMENTS.md](DEPLOYMENTS.md) | Deploying `FIRAnchor`, access control, inspecting the chain |
| [DEMO_RUNBOOK.md](DEMO_RUNBOOK.md) | Full live-demo script with narration, expected results, troubleshooting and judge questions |
| [DEMO_SCRIPTS.txt](DEMO_SCRIPTS.txt) | Just the commands, in demo order |

## Scripts (`docs\scripts\`, Windows PowerShell)

Run them from any folder; they find the project relative to their own location.

| Script | What it does |
|---|---|
| `setup.ps1` | One-time: npm install, create `.env` files from the examples, Prisma generate / migrate / seed, contract tests |
| `start-demo.ps1 [-ResetDb] [-Mode batch\|single\|none] [-Interval 180] [-NoStudio]` | Starts everything in order, each service in its own window, and opens the browser |
| `start-chain.ps1` | Hardhat node on port 8545 (keep the window open) |
| `deploy-contract.ps1 [-Anchorers '0x..,0x..']` | Deploys `FIRAnchor` and writes `FIR_CONTRACT_ADDRESS` into `backend\.env` |
| `start-backend.ps1 [-Mode] [-Interval]` | API on port 4000 (batch worker included); mode and interval override `.env` for that window |
| `start-frontend.ps1` | Web app on http://localhost:5173 |
| `start-studio.ps1` | Prisma Studio on http://localhost:5555 |
| `health.ps1` | Database, anchor mode, chain, contract and signer status |
| `reset-db.ps1 [-Force]` | Deletes all FIRs and audit logs (keeps users) and tamper backups; asks first unless `-Force` |
| `tamper.ps1 -Id <FIR_ID> -Mode naive\|smart\|restore` | Simulates an insider edit, or restores the original |
| `permission-demo.ps1 [-NoPause]` | Live contract permissioning: an unauthorised account is refused, granted rights, anchors, is revoked and refused again; lists the membership events |
| `bulk-import.ps1` | Officer imports 5 FIRs anchored in one `anchorBatch` transaction |
| `stop-demo.ps1` | Stops whatever holds ports 8545, 4000, 5173 and 5555 |
| `run-benchmarks.ps1 [-Quick] [-Only e1,e2] [-Jmeter] [-Rpc url -Key 0x..] [-Label name]` | M7 benchmarks (registration latency/throughput per anchoring mode, gas vs batch size, verification latency, batch interval, tamper campaign, fault injection, optional JMeter) and charts. Isolated from the demo: own chain on 8546, backend on 4100, `<db>_bench` database. Results in `benchmarks\results\` |
| `run-tests.ps1 [-Concurrency 20] [-CampaignSize 20] [-Seed 4242] [-SkipSmoke]` | Smoke, concurrency check and the end-to-end integrity suite (20 test cases); saves a log and a Markdown results table in `docs\results\`. Needs the stack running in batch mode; waits for one real batch |

Typical demo day:

```powershell
cd code\docs\scripts
.\start-demo.ps1 -ResetDb
# ... demo (see DEMO_RUNBOOK.md) ...
.\stop-demo.ps1
```

Developer check for concurrent submissions (backend and chain running): `cd code\backend; npx tsx scripts/concurrency-check.ts 20 2000`.
