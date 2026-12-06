# Starts the local Hardhat blockchain on http://127.0.0.1:8545. Keep this window open:
# the chain lives in memory, so closing it erases every block and the deployed contract.
. "$PSScriptRoot\_common.ps1"
$Host.UI.RawUI.WindowTitle = 'FIR demo - blockchain (Hardhat)'

if (Test-PortListening 8545) { throw 'Port 8545 is already in use. Run docs\scripts\stop-demo.ps1 first.' }
Set-Location $ContractsDir
npx hardhat node
