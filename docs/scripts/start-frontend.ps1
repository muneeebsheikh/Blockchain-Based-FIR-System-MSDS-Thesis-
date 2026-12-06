# Starts the React frontend on http://localhost:5173.
. "$PSScriptRoot\_common.ps1"
$Host.UI.RawUI.WindowTitle = 'FIR demo - frontend'

if (Test-PortListening 5173) { throw 'Port 5173 is already in use. Run docs\scripts\stop-demo.ps1 first.' }
Set-Location $FrontendDir
npm run dev -- --host localhost --port 5173
