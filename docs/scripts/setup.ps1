# One-time setup: install dependencies, create .env files from the examples, prepare the database.
# Requires Node.js 20+ and a running PostgreSQL with the database from docs/LOCAL_SETUP.md.
. "$PSScriptRoot\_common.ps1"

foreach ($dir in $CodeRoot, $ContractsDir, $BackendDir, $FrontendDir) {
    Write-Host "`n== npm install in $dir" -ForegroundColor Cyan
    Push-Location $dir; try { npm install } finally { Pop-Location }
}

if (-not (Test-Path $BackendEnv)) {
    Copy-Item (Join-Path $BackendDir 'env.example') $BackendEnv
    Write-Host "`nCreated backend\.env from env.example. Set DATABASE_URL and JWT_SECRET, then run this script again." -ForegroundColor Yellow
    exit 1
}
$frontendEnv = Join-Path $FrontendDir '.env.local'
if (-not (Test-Path $frontendEnv)) {
    Copy-Item (Join-Path $FrontendDir 'env.example') $frontendEnv
    Write-Host "Created frontend\.env.local from env.example."
}

Write-Host "`n== Prisma: generate client, apply migrations, seed demo users" -ForegroundColor Cyan
Push-Location $BackendDir
try {
    npx prisma generate
    npx prisma migrate deploy
    npx prisma db seed
} finally { Pop-Location }

Write-Host "`n== Compile and test the contract" -ForegroundColor Cyan
Push-Location $ContractsDir; try { npx hardhat test } finally { Pop-Location }

Write-Host "`nSetup complete. Start the demo with: docs\scripts\start-demo.ps1" -ForegroundColor Green
