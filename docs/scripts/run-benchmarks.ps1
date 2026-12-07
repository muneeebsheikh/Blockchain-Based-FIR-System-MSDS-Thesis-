# Runs the M7 benchmarks, then renders the charts. Isolated from the demo stack: it starts its own Hardhat node
# (port 8546), backend (port 4100) and uses a separate <db>_bench database. Only PostgreSQL must be running.
# A full run takes about 20 minutes; -Quick about 10. Results: code\benchmarks\results\<timestamp>-<label>\
#   -Only e1,e2,...   pick experiments (default e1-e6)
#   -Jmeter           also run the JMeter cross-check (e7, needs Docker Desktop running)
#   -Rpc / -Key       benchmark an existing chain instead of Hardhat (for example the Besu network)
param(
    [switch]$Quick,
    [string]$Only = '',
    [switch]$Jmeter,
    [string]$Label = 'hardhat',
    [string]$Rpc = '',
    [string]$Key = ''
)
. "$PSScriptRoot\_common.ps1"

$runnerArgs = @('tsx', 'scripts/benchmark.ts', '--label', $Label)
if ($Quick) { $runnerArgs += '--quick' }
$experiments = $Only
if ($Jmeter) { $experiments = $(if ($experiments) { "$experiments,e7" } else { 'e1,e2,e3,e4,e5,e6,e7' }) }
if ($experiments) { $runnerArgs += @('--only', $experiments) }
if ($Rpc) { $runnerArgs += @('--rpc', $Rpc) }
if ($Key) { $runnerArgs += @('--key', $Key) }

$ErrorActionPreference = 'Continue'
Push-Location $BackendDir
try { npx @runnerArgs; $code = $LASTEXITCODE } finally { Pop-Location }
if ($code -ne 0) { Write-Host 'Benchmark run failed; charts not generated.' -ForegroundColor Red; exit $code }

Push-Location $CodeRoot
try { node benchmarks/charts.mjs } finally { Pop-Location }
