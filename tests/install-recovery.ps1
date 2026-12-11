# Run the installer transaction against a private fixture and inject a validation failure.
$ErrorActionPreference = 'Stop'
$installer = Join-Path (Split-Path -Parent $PSScriptRoot) 'INSTALL.ps1'
$ast = [Management.Automation.Language.Parser]::ParseFile($installer, [ref]$null, [ref]$null)
$transaction = $ast.Find({ param($item)
    $item -is [Management.Automation.Language.FunctionDefinitionAst] -and
    $item.Name -eq 'Install-StagedDirectory'
}, $true)
if (!$transaction) { throw 'Transacao ausente no instalador' }
. ([scriptblock]::Create($transaction.Extent.Text))
function Assert-Bundle([string]$Root) {
    if ((Get-Content -LiteralPath (Join-Path $Root 'version.txt')) -ne 'valid') { throw 'fixture-invalid' }
}
$lab = Join-Path $PSScriptRoot ('.scratch-install-' + [guid]::NewGuid().ToString('N'))
try {
    $stage = Join-Path $lab 'stage'
    $dest = Join-Path $lab 'installed'
    $backup = Join-Path $lab 'backup'
    New-Item -ItemType Directory -Path $stage,$dest -Force | Out-Null
    Set-Content -LiteralPath (Join-Path $dest 'version.txt') -Value 'previous'
    Set-Content -LiteralPath (Join-Path $stage 'version.txt') -Value 'invalid'
    try { Install-StagedDirectory $stage $dest $backup; throw 'Falha esperada ausente' }
    catch { if ($_.Exception.Message -ne 'fixture-invalid') { throw } }
    if ((Get-Content "$dest/version.txt") -ne 'previous' -or (Get-Content "$stage/version.txt") -ne 'invalid') {
        throw 'Rollback nao restaurou o estado anterior.'
    }
    Set-Content -LiteralPath "$stage/version.txt" -Value 'valid'
    Install-StagedDirectory $stage $dest $backup
    if ((Get-Content "$dest/version.txt") -ne 'valid' -or (Get-Content "$backup/version.txt") -ne 'previous') {
        throw 'Reinstalacao apos rollback falhou.'
    }
    Write-Host 'Rollback e nova tentativa em diretorio descartavel aprovados.'
} finally {
    if (Test-Path -LiteralPath $lab) {
        $resolved = (Resolve-Path -LiteralPath $lab).Path
        if ((Split-Path -Parent $resolved) -ne $PSScriptRoot -or (Split-Path -Leaf $resolved) -notmatch '^\.scratch-install-[0-9a-f]{32}$') { throw 'Destino temporario inesperado.' }
        Remove-Item -LiteralPath $resolved -Recurse -Force
    }
}
