#requires -Version 5.1
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$installer = Join-Path $root 'INSTALL.ps1'
$tokens = $null
$parseErrors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile($installer,[ref]$tokens,[ref]$parseErrors)
if ($parseErrors.Count) { throw 'INSTALL.ps1 nao pode ser analisado.' }
$source = Get-Content -LiteralPath $installer -Raw -Encoding UTF8
if ($source -match 'Get-NetTCPConnection\s+-LocalPort\s+47821') {
    throw 'A consulta filtrada por LocalPort voltou a ser usada e pode falhar quando a porta esta livre.'
}
$functionAst = $ast.Find({ param($node) $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq 'Stop-InstalledEngineIfOwned' }, $true)
if (!$functionAst) { throw 'Funcao de encerramento da Engine nao encontrada.' }
function Get-NetTCPConnection {
    [CmdletBinding()]
    param([string]$State)
    return @()
}
Invoke-Expression $functionAst.Extent.Text
Stop-InstalledEngineIfOwned (Join-Path $env:TEMP 'PremiereHub-test')
Write-Host 'Porta livre: instalador continua sem excecao e sem encerrar processos.'
