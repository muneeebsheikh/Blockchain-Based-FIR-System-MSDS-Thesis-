# Prints the API health: database, anchor mode, and chain status (node, contract, signer authorisation).
. "$PSScriptRoot\_common.ps1"

try {
    $h = Invoke-RestMethod http://localhost:4000/health
} catch {
    Write-Host 'Backend not reachable on http://localhost:4000.' -ForegroundColor Red
    exit 1
}
Write-Host ("Database: {0}   Anchor mode: {1}" -f $h.db, $h.anchorMode)
if ($h.chain) {
    $c = $h.chain
    Write-Host ("Chain reachable: {0}   chainId: {1}   contract deployed: {2}   signer authorised: {3}" -f `
        $c.reachable, $c.chainId, $c.contractDeployed, $c.signerAuthorised)
    if (-not ($c.reachable -and $c.contractDeployed -and $c.signerAuthorised)) {
        Write-Host 'Chain not ready: run docs\scripts\deploy-contract.ps1, then restart the backend.' -ForegroundColor Yellow
    }
}
