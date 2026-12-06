# Deploys FIRAnchor to the running local chain and writes the new address into backend\.env.
# Run after every chain restart. Optional: -Anchorers '0xabc...,0xdef...' authorises extra signer accounts.
param([string]$Anchorers = '')
. "$PSScriptRoot\_common.ps1"

if (-not (Test-PortListening 8545)) { throw 'The chain is not running. Start it with docs\scripts\start-chain.ps1.' }
if (-not (Test-Path $BackendEnv)) { throw "Missing $BackendEnv. Run docs\scripts\setup.ps1 first." }

Push-Location $ContractsDir
try {
    if ($Anchorers) { $env:ANCHORERS = $Anchorers }
    # npm prints warnings on stderr; with 2>&1 and 'Stop' Windows PowerShell would treat them as fatal.
    $ErrorActionPreference = 'Continue'
    $output = npx hardhat run scripts/deploy.ts --network localhost 2>&1 | Out-String
    $ErrorActionPreference = 'Stop'
} finally {
    Remove-Item Env:ANCHORERS -ErrorAction SilentlyContinue
    Pop-Location
}
Write-Host $output

$match = [regex]::Match($output, 'deployed to (0x[0-9a-fA-F]{40})')
if (-not $match.Success) { throw 'Deploy failed: no contract address in the output above.' }
$address = $match.Groups[1].Value

Set-EnvValue $BackendEnv 'FIR_CONTRACT_ADDRESS' $address
Write-Host "FIR_CONTRACT_ADDRESS=$address written to backend\.env. Restart the backend if it is running." -ForegroundColor Green
