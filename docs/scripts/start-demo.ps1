# Starts the whole demo stack in order, each service in its own window:
# chain -> deploy contract (updates backend\.env) -> [reset database] -> backend -> frontend -> Prisma Studio.
#   -Mode      batch (default) | single | none
#   -Interval  pending window in seconds before a batch goes out (default 180)
#   -ResetDb   delete old FIRs first (recommended: they can't be verified on the fresh chain)
#   -NoStudio  skip Prisma Studio
param(
    [ValidateSet('batch', 'single', 'none')][string]$Mode = 'batch',
    [int]$Interval = 180,
    [switch]$ResetDb,
    [switch]$NoStudio
)
. "$PSScriptRoot\_common.ps1"

foreach ($port in 8545, 4000, 5173) {
    if (Test-PortListening $port) { throw "Port $port is already in use. Run docs\scripts\stop-demo.ps1 first." }
}

Write-Host '1/5 Starting the blockchain...' -ForegroundColor Cyan
Start-ScriptWindow 'start-chain.ps1'
Wait-ForPort 8545 -Name 'Hardhat node'

Write-Host '2/5 Deploying FIRAnchor...' -ForegroundColor Cyan
& "$PSScriptRoot\deploy-contract.ps1"

if ($ResetDb) {
    Write-Host '3/5 Cleaning the database...' -ForegroundColor Cyan
    & "$PSScriptRoot\reset-db.ps1" -Force
} else {
    Write-Host '3/5 Keeping existing FIRs (use -ResetDb to clean them).' -ForegroundColor DarkGray
}

Write-Host "4/5 Starting the backend ($Mode, ${Interval}s)..." -ForegroundColor Cyan
Start-ScriptWindow 'start-backend.ps1' @('-Mode', $Mode, '-Interval', "$Interval")
Wait-ForPort 4000 -Name 'Backend API'

Write-Host '5/5 Starting the frontend...' -ForegroundColor Cyan
Start-ScriptWindow 'start-frontend.ps1'
if (-not $NoStudio) { Start-ScriptWindow 'start-studio.ps1' }
Wait-ForPort 5173 -Name 'Frontend'

& "$PSScriptRoot\health.ps1"
Write-Host "`nDemo ready: http://localhost:5173  (Prisma Studio: http://localhost:5555)" -ForegroundColor Green
Write-Host 'Logins: citizen@local.test / officer@local.test / admin@local.test   Password: ChangeMe123!'
Start-Process 'http://localhost:5173'
