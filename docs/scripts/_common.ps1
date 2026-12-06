# Shared paths and helpers, dot-sourced by the other scripts.
$ErrorActionPreference = 'Stop'

$CodeRoot     = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$ContractsDir = Join-Path $CodeRoot 'contracts'
$BackendDir   = Join-Path $CodeRoot 'backend'
$FrontendDir  = Join-Path $CodeRoot 'frontend'
$BackendEnv   = Join-Path $BackendDir '.env'

function Test-PortListening([int]$Port) {
    return @(Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue).Count -gt 0
}

function Wait-ForPort([int]$Port, [int]$TimeoutSeconds = 90, [string]$Name = "port $Port") {
    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    while (-not (Test-PortListening $Port)) {
        if ((Get-Date) -gt $deadline) { throw "$Name did not start within $TimeoutSeconds s." }
        Start-Sleep -Milliseconds 500
    }
}

# Opens a new PowerShell window that runs one of the scripts in this folder and stays open.
function Start-ScriptWindow([string]$ScriptName, [string[]]$ScriptArgs = @()) {
    $path = Join-Path $PSScriptRoot $ScriptName
    $argList = @('-NoExit', '-ExecutionPolicy', 'Bypass', '-File', "`"$path`"") + $ScriptArgs
    Start-Process powershell -ArgumentList $argList | Out-Null
}

function Set-EnvValue([string]$File, [string]$Key, [string]$Value) {
    $text = [IO.File]::ReadAllText($File)
    $line = "$Key=`"$Value`""
    if ($text -match "(?m)^$Key=.*$") {
        $text = [regex]::Replace($text, "(?m)^$Key=.*$", $line)
    } else {
        $text = $text.TrimEnd() + "`r`n$line`r`n"
    }
    [IO.File]::WriteAllText($File, $text, (New-Object System.Text.UTF8Encoding $false))
}
