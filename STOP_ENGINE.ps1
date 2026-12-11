#requires -Version 5.1
[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$data = if ($env:PREMIERE_HUB_DATA_DIR) { $env:PREMIERE_HUB_DATA_DIR } else { Join-Path $env:USERPROFILE '.premiere-hub' }
$port = if ($env:PREMIERE_HUB_PORT) { [int]$env:PREMIERE_HUB_PORT } else { 47821 }
$file = Join-Path $data 'engine-token'
if (!(Test-Path -LiteralPath $file -PathType Leaf)) { Write-Host 'Engine inativa para este perfil.'; return }
$token = (Get-Content -LiteralPath $file -Raw).Trim()
$headers = @{ Authorization = "Bearer $token" }
$uri = "http://127.0.0.1:$port"
function Test-EngineListener {
    $address = [Regex]::Escape("127.0.0.1:$port")
    $rows = & (Join-Path $env:SystemRoot "System32\netstat.exe") -ano -p tcp
    if ($LASTEXITCODE -ne 0) { throw "Falha ao consultar conexoes TCP." }
    return [bool]($rows -match "^\s*TCP\s+$address\s+0\.0\.0\.0:0\s+\S+\s+\d+\s*$")
}
if (!(Test-EngineListener)) { Write-Host "Engine inativa."; return }
try { $health = Invoke-RestMethod "$uri/health" -Headers $headers -TimeoutSec 2 }
catch [System.Net.WebException] {
    if ($_.Exception.Status -eq [System.Net.WebExceptionStatus]::ConnectFailure -or !(Test-EngineListener)) { Write-Host 'Engine inativa.'; return }
    throw
}
if ($health.service -ne 'premiere-hub') { throw 'Servico na porta local nao reconhecido.' }
$result = Invoke-RestMethod "$uri/engine/shutdown" -Method Post -Headers $headers -ContentType 'application/json' -Body '{}' -TimeoutSec 2
if (!$result.ok) { throw 'A Engine recusou o encerramento.' }
for ($i = 0; $i -lt 15; $i++) {
    Start-Sleep -Milliseconds 200
    if (!(Get-Process -Id $health.pid -ErrorAction SilentlyContinue)) {
        Write-Host "Engine encerrada, PID $($health.pid)."
        return
    }
}
throw "A Engine recebeu o pedido, mas o PID $($health.pid) ainda esta ativo."
