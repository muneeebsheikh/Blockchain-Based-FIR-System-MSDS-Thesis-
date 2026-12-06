# Opens Prisma Studio (database viewer) on http://localhost:5555. Keep the Fir table open during the demo.
. "$PSScriptRoot\_common.ps1"
$Host.UI.RawUI.WindowTitle = 'FIR demo - Prisma Studio'

Set-Location $BackendDir
npx prisma studio --port 5555
