# Simulates an insider editing an FIR in the database (demo only).
#   naive    change the description only (hash left as is)
#   smart    change the description and recompute the stored hash
#   restore  put the original record back
# Example: .\tamper.ps1 -Id <FIR_ID> -Mode smart
param(
    [Parameter(Mandatory = $true)][string]$Id,
    [Parameter(Mandatory = $true)][ValidateSet('naive', 'smart', 'restore')][string]$Mode
)
. "$PSScriptRoot\_common.ps1"

Push-Location $BackendDir
try { npx tsx scripts/demo-tamper.ts $Id $Mode } finally { Pop-Location }
