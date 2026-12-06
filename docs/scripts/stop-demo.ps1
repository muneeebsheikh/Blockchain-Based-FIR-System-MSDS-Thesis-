# Stops everything holding the demo ports: chain 8545, backend 4000, frontend 5173, Prisma Studio 5555.
. "$PSScriptRoot\_common.ps1"

foreach ($port in 8545, 4000, 5173, 5555) {
    $conns = @(Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue)
    foreach ($c in $conns) {
        Stop-Process -Id $c.OwningProcess -Force -ErrorAction SilentlyContinue
    }
    if ($conns.Count -gt 0) { Write-Host "Stopped port $port" } else { Write-Host "Port $port was free" -ForegroundColor DarkGray }
}
Write-Host 'Note: the chain was in memory. Next start needs a redeploy (start-demo.ps1 does it).' -ForegroundColor Yellow
