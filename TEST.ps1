#requires -Version 5.1
[CmdletBinding()]
param([switch]$Worker)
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
    & node --test tests/stabilization.test.js
    if ($LASTEXITCODE -ne 0) { throw 'Testes da Engine falharam.' }
    if ($Worker) {
        & npm.cmd --prefix cloudflare-worker run typecheck
        if ($LASTEXITCODE -ne 0) { throw 'Typecheck do Worker falhou.' }
    }
} finally { Pop-Location }
