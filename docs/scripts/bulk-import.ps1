# Optional demo step: an officer imports 5 FIRs that are anchored immediately in one anchorBatch transaction.
. "$PSScriptRoot\_common.ps1"

$api = 'http://localhost:4000'
$login = Invoke-RestMethod -Method Post -Uri "$api/api/auth/login" -ContentType 'application/json' `
    -Body (@{ email = 'officer@local.test'; password = 'ChangeMe123!' } | ConvertTo-Json)
$headers = @{ Authorization = "Bearer $($login.token)" }

$items = @(
    @{ title = 'Mobile snatching, Blue Area';    description = 'Complainant reports phone snatched by two men on a motorcycle.';   locationText = 'Blue Area, Islamabad' },
    @{ title = 'House burglary, G-9';            description = 'Jewellery and cash stolen while family was away for the weekend.'; locationText = 'G-9/2, Islamabad' },
    @{ title = 'Vehicle theft, F-10 Markaz';     description = 'Toyota Corolla ABC-567 stolen from parking area at night.';         locationText = 'F-10 Markaz, Islamabad' },
    @{ title = 'Fraud complaint, online';        description = 'Complainant defrauded of PKR 50,000 through a fake online seller.'; locationText = 'Online' },
    @{ title = 'Shop break-in, Committee Chowk'; description = 'Shutter lock broken and electronics stolen from the shop overnight.'; locationText = 'Committee Chowk, Rawalpindi' }
)
$body = @{ items = $items } | ConvertTo-Json -Depth 5

$batch = Invoke-RestMethod -Method Post -Uri "$api/api/firs/batch" -Headers $headers -ContentType 'application/json' -Body $body
Write-Host ("Batch {0}: {1} FIRs, one transaction {2} in block {3}" -f `
    $batch.batchId, $batch.items.Count, $batch.chainTxHash, $batch.chainBlockNumber) -ForegroundColor Green
Write-Host "Merkle root: $($batch.merkleRoot)"
$rows = for ($i = 0; $i -lt $batch.items.Count; $i++) {
    [pscustomobject]@{ Title = $items[$i].title; Id = $batch.items[$i].id; ProofLength = $batch.items[$i].proofLength }
}
$rows | Format-Table -AutoSize
