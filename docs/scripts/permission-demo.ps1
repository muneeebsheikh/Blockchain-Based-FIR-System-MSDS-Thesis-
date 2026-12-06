# Live permissioning demo on the running chain: Station B (Hardhat account #1) is refused, the authority grants it
# anchoring rights, it anchors a batch, the authority revokes it, and it is refused again. Pauses between steps.
# Needs the chain running and FIRAnchor deployed (FIR_CONTRACT_ADDRESS in backend\.env).
# Example: .\permission-demo.ps1            (pauses for narration)
#          .\permission-demo.ps1 -NoPause   (runs straight through)
param([switch]$NoPause)
. "$PSScriptRoot\_common.ps1"

if (-not (Test-PortListening 8545)) {
    Write-Host 'Chain not running on port 8545. Start it with start-chain.ps1 (or start-demo.ps1).' -ForegroundColor Red
    exit 1
}
$line = Select-String -Path $BackendEnv -Pattern '^FIR_CONTRACT_ADDRESS=' | Select-Object -First 1
if (-not $line) {
    Write-Host 'FIR_CONTRACT_ADDRESS not set in backend\.env. Run deploy-contract.ps1 first.' -ForegroundColor Red
    exit 1
}
$env:FIR_CONTRACT_ADDRESS = ($line.Line -split '=', 2)[1].Trim().Trim('"')
$env:PERMISSION_DEMO_NOPAUSE = $(if ($NoPause) { '1' } else { '0' })

Push-Location $ContractsDir
$ErrorActionPreference = 'Continue'
try { npx hardhat run scripts/permission-demo.ts --network localhost } finally { Pop-Location }
