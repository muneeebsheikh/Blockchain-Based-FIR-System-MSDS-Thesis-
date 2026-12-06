# Starts the Express API on http://localhost:4000 (the batch worker runs inside it in batch mode).
#   -Mode      batch (default) | single (Phase I, anchor every FIR immediately) | none (benchmark baseline, no chain)
#   -Interval  seconds an FIR waits as Pending before the batch goes out (demo default 180)
# These override backend\.env for this window only.
param(
    [ValidateSet('batch', 'single', 'none')][string]$Mode = 'batch',
    [int]$Interval = 180
)
. "$PSScriptRoot\_common.ps1"
$Host.UI.RawUI.WindowTitle = "FIR demo - backend ($Mode, ${Interval}s)"

if (Test-PortListening 4000) { throw 'Port 4000 is already in use. Run docs\scripts\stop-demo.ps1 first.' }
$env:ANCHOR_MODE = $Mode
$env:BATCH_INTERVAL_SECONDS = "$Interval"
Set-Location $BackendDir
npm run dev
