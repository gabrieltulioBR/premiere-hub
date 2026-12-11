#requires -Version 5.1
[CmdletBinding()]
param([switch]$Worker)
$ErrorActionPreference = 'Stop'
$node = Get-Command node.exe -ErrorAction Stop
$version = & $node.Source --version
if ($LASTEXITCODE -ne 0 -or [int]($version.TrimStart('v').Split('.')[0]) -lt 22) {
    throw 'Use Node.js externo 22 ou superior.'
}
if ($Worker) {
    Push-Location (Join-Path $PSScriptRoot 'cloudflare-worker')
    try {
        & npm.cmd ci --ignore-scripts
        if ($LASTEXITCODE -ne 0) { throw 'npm ci falhou.' }
        & npm.cmd run typecheck
        if ($LASTEXITCODE -ne 0) { throw 'Typecheck do Worker falhou.' }
    } finally { Pop-Location }
}
Write-Host "Node externo: $version"
& (Join-Path $PSScriptRoot 'DOCTOR.ps1')
