#requires -Version 5.1
[CmdletBinding()]
param([switch]$Installed)
$ErrorActionPreference = 'Stop'
$data = if ($env:PREMIERE_HUB_DATA_DIR) { $env:PREMIERE_HUB_DATA_DIR } else { Join-Path $env:USERPROFILE '.premiere-hub' }
$port = if ($env:PREMIERE_HUB_PORT) { [int]$env:PREMIERE_HUB_PORT } else { 47821 }
$root = if ($Installed) { Join-Path $env:APPDATA 'Adobe\CEP\extensions\PremiereHub' } else { Join-Path $PSScriptRoot 'PremiereHub' }
$scriptPath = Join-Path $root 'engine\server.js'
$node = Get-Command node.exe -ErrorAction Stop
if (!(Test-Path -LiteralPath $scriptPath -PathType Leaf)) { throw "Engine ausente: $scriptPath" }
function Get-EngineStatus {
    $file = Join-Path $data 'engine-token'
    if (!(Test-Path -LiteralPath $file -PathType Leaf)) { return }
    try {
        $token = (Get-Content -LiteralPath $file -Raw).Trim()
        $status = Invoke-RestMethod "http://127.0.0.1:$port/health" -Headers @{Authorization = "Bearer $token"} -TimeoutSec 2
        if ($status.service -eq 'premiere-hub') { return $status }
    } catch {}
}
$status = Get-EngineStatus
if ($status) { Write-Host "Engine em execucao, PID $($status.pid)."; return }
New-Item -ItemType Directory -Path $data -Force | Out-Null
$logId = [Guid]::NewGuid().ToString('N')
$process = Start-Process -FilePath $node.Source -ArgumentList ('"' + $scriptPath + '"') -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $data "start-$logId.out.log") -RedirectStandardError (Join-Path $data "start-$logId.err.log")
for ($i = 0; $i -lt 20; $i++) {
    Start-Sleep -Milliseconds 250
    $status = Get-EngineStatus
    if ($status) { Write-Host "Engine pronta, PID $($status.pid)."; return }
    if ($process.HasExited) { break }
}
throw "Engine indisponivel na porta $port. Consulte start-$logId.err.log em $data."
