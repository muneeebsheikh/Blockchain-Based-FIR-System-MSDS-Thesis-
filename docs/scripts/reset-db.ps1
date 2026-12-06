# Deletes all FIRs and audit log rows (keeps the demo users) and removes tamper backup files.
# Use before a demo, and after every chain restart (old FIRs can't be verified on a fresh chain).
param([switch]$Force)
. "$PSScriptRoot\_common.ps1"

if (-not $Force) {
    $answer = Read-Host 'Delete ALL FIRs and audit logs from the database? (y/N)'
    if ($answer -notin @('y', 'Y', 'yes')) { Write-Host 'Cancelled.'; exit 0 }
}

Push-Location $BackendDir
try {
    'DELETE FROM "AuditLog"; DELETE FROM "Fir";' | npx prisma db execute --stdin --schema prisma/schema.prisma
    Remove-Item (Join-Path $BackendDir 'demo-backup-*.json') -ErrorAction SilentlyContinue
} finally { Pop-Location }
Write-Host 'Database cleaned (users kept).' -ForegroundColor Green
