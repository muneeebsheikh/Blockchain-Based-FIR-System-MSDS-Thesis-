# Local setup

Environment setup for the **MS thesis FIR integrity** research implementation (`code/`).

## Prerequisites

- **Node.js** 20 or newer (tested with Node 22+).
- **Git**
- **PostgreSQL** (local install), running as a Windows service.
- **Windows PowerShell** to run the scripts in `docs\scripts\`. If Windows blocks them, run once:
  `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`

## 1. Create the database

Example (adjust names and passwords):

```sql
CREATE DATABASE fir_blockchain;
CREATE USER fir_dev WITH ENCRYPTED PASSWORD 'change_me';
GRANT ALL PRIVILEGES ON DATABASE fir_blockchain TO fir_dev;
```

If your PostgreSQL version requires schema grants for the `public` schema, connect to `fir_blockchain` and run:

```sql
GRANT ALL ON SCHEMA public TO fir_dev;
```

## 2. Install, configure and seed

```powershell
cd code\docs\scripts
.\setup.ps1
```

On the first run it creates `backend\.env` from `backend\env.example` and stops. Set `DATABASE_URL` (the connection string for the database above) and `JWT_SECRET` (any random string of 16+ characters), then run `.\setup.ps1` again. It then:

- installs dependencies in `code/`, `contracts/`, `backend/` and `frontend/`;
- creates `frontend\.env.local` from `frontend\env.example`;
- generates the Prisma client, applies migrations, and seeds the demo users;
- compiles and tests the contract.

Seeded users (password `ChangeMe123!`): `citizen@local.test`, `officer@local.test`, `admin@local.test`.

## 3. Start the system

```powershell
.\start-demo.ps1 -ResetDb
```

See [README.md](README.md) for all scripts and [DEMO_RUNBOOK.md](DEMO_RUNBOOK.md) for the live demonstration.

## Backend settings worth knowing (`backend\.env`)

| Key | Meaning |
|---|---|
| `ANCHOR_MODE` | `batch` (default): save as Pending, worker anchors Merkle batches. `single`: anchor every FIR before saving (Phase I). `none`: benchmark baseline, no chain. |
| `BATCH_INTERVAL_SECONDS` | How long the oldest Pending FIR waits before a batch goes out. `start-backend.ps1 -Interval` overrides it per run. |
| `BATCH_MAX_SIZE` | A batch also goes out once this many FIRs are pending (1-64). |
| `FIR_CONTRACT_ADDRESS` | Written automatically by `deploy-contract.ps1`. |
