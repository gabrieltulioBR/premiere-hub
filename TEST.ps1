#requires -Version 5.1
[CmdletBinding()]
param([switch]$Worker, [switch]$Distribution)
$ErrorActionPreference = 'Stop'
Push-Location $PSScriptRoot
try {
    foreach ($file in @('PremiereHub/engine/server.js','PremiereHub/engine/local-access.js','PremiereHub/engine/release-metadata.js','PremiereHub/js/app.js','PremiereHub/js/CSInterface.js')) {
        & node --check $file
        if ($LASTEXITCODE -ne 0) { throw "Sintaxe invalida em $file" }
    }
    Get-Content -LiteralPath 'PremiereHub/jsx/premiere.jsx' -Raw -Encoding UTF8 | & node --check
    if ($LASTEXITCODE -ne 0) { throw 'Sintaxe ExtendScript invalida.' }
    & node scripts/check-version.js
    if ($LASTEXITCODE -ne 0) { throw 'Validacao de versao falhou.' }
    & node --test tests/stabilization.test.js tests/cloud-socket.test.js tests/update-download.test.js tests/waveform.test.js tests/caption-segments.test.js tests/task-scheduler.test.js tests/autocut-intervals.test.js tests/audio-analysis-cache.test.js tests/resource-profiles.test.js tests/chapter-edit.test.js tests/autozoom-planner.test.js
    if ($LASTEXITCODE -ne 0) { throw 'Testes da Engine falharam.' }
    & python -B tests/local_release_test.py
    if ($LASTEXITCODE -ne 0) { throw 'Testes locais do pacote falharam.' }
    & (Join-Path $PSScriptRoot 'tests/install-recovery.ps1')
    & (Join-Path $PSScriptRoot 'tests/update-installer.ps1')
    & (Join-Path $PSScriptRoot 'tests/installer-port-free.ps1')
    if ($Distribution) {
        & python scripts/package_release.py --verify
        if ($LASTEXITCODE -ne 0) { throw 'Distribuicao divergente.' }
        & python -B tests/distribution_test.py
        if ($LASTEXITCODE -ne 0) { throw 'Teste dos instaladores empacotados falhou.' }
    }
    if ($Worker) {
        & npm.cmd --prefix cloudflare-worker run typecheck
        if ($LASTEXITCODE -ne 0) { throw 'Typecheck do Worker falhou.' }
    }
} finally { Pop-Location }
