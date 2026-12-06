# Runs the full test set for the STD chapter and saves one log in docs\results:
#   1. smoke: contract unit tests, Merkle self-test, backend type check, frontend build
#   2. concurrency check: parallel submissions while the chain mines every 2 s
#   3. integrity suite: access control, receipts, pending window, batch anchoring, tamper detection
# Needs the demo stack running in batch mode (start-demo.ps1). Takes a few minutes: step 3 waits for a real batch.
param(
    [int]$Concurrency = 20,
    [int]$CampaignSize = 20,
    [int]$Seed = 4242,
    [switch]$SkipSmoke
)
. "$PSScriptRoot\_common.ps1"

$resultsDir = Join-Path $CodeRoot 'docs\results'
New-Item -ItemType Directory -Force -Path $resultsDir | Out-Null
$stamp = Get-Date -Format 'yyyy-MM-ddTHH-mm-ss'
$log = Join-Path $resultsDir "test-run-$stamp.log"

$steps = @()
if (-not $SkipSmoke) { $steps += @{ Name = 'Smoke (contracts, merkle, types, build)'; Dir = $CodeRoot; Cmd = 'npm run smoke' } }
$steps += @{ Name = "Concurrency check ($Concurrency parallel)"; Dir = $BackendDir; Cmd = "npx tsx scripts/concurrency-check.ts $Concurrency 2000" }
$steps += @{ Name = "Integrity suite (campaign $CampaignSize, seed $Seed)"; Dir = $BackendDir; Cmd = "npx tsx scripts/integrity-tests.ts $CampaignSize $Seed" }

$summary = @()
$ErrorActionPreference = 'Continue'
foreach ($s in $steps) {
    Write-Host "`n=== $($s.Name) ===" -ForegroundColor Cyan
    Add-Content -Path $log -Value "`n=== $($s.Name) ===" -Encoding UTF8
    Push-Location $s.Dir
    cmd /c "$($s.Cmd) 2>&1" | ForEach-Object { Write-Host $_; Add-Content -Path $log -Value $_ -Encoding UTF8 }
    $code = $LASTEXITCODE
    Pop-Location
    $summary += [pscustomobject]@{ Step = $s.Name; Result = $(if ($code -eq 0) { 'PASS' } else { "FAIL (exit $code)" }) }
}

Write-Host "`n=== Summary ===" -ForegroundColor Cyan
$table = $summary | Format-Table -AutoSize | Out-String
Write-Host $table
Add-Content -Path $log -Value $table -Encoding UTF8
Write-Host "Log: $log"
Write-Host "Integrity test table (Markdown): newest integrity-tests-*.md in $resultsDir"
if ($summary.Result -match 'FAIL') { exit 1 }
