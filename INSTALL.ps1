#requires -Version 5.1
[CmdletBinding(SupportsShouldProcess)]
param([switch]$EnableCepDebug, [string]$ExtensionsRoot = (Join-Path $env:APPDATA 'Adobe\CEP\extensions'), [switch]$EnableCefDebugger)
$ErrorActionPreference = 'Stop'
$source = Join-Path $PSScriptRoot 'PremiereHub'
$manifest = Get-Content (Join-Path $source 'version.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$files = @('CSXS','js','jsx','engine','assets','index.html','version.json')
if ($EnableCefDebugger) { $files += '.debug' }
function Assert-Bundle([string]$Root) {
    $meta = Get-Content (Join-Path $Root 'version.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    [xml]$xml = Get-Content (Join-Path $Root 'CSXS\manifest.xml') -Raw -Encoding UTF8
    if ($meta.version -ne $manifest.version -or $xml.ExtensionManifest.ExtensionBundleVersion -ne $meta.version -or
        $xml.ExtensionManifest.ExtensionList.Extension.Version -ne $meta.version) { throw 'Versao do pacote inconsistente.' }
    foreach ($file in @('index.html','js\app.js','jsx\premiere.jsx','engine\server.js','engine\local-access.js')) {
        if (!(Test-Path -LiteralPath (Join-Path $Root $file) -PathType Leaf)) { throw "Arquivo ausente: $file" }
    }
}
function Assert-RegularTree([string]$Root) {
    $item = Get-Item -LiteralPath $Root -Force
    if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Vinculo de filesystem recusado: $Root" }
    if ($item.PSIsContainer) {
        foreach ($child in Get-ChildItem -LiteralPath $Root -Force) { Assert-RegularTree $child.FullName }
    }
}
Assert-Bundle $source
$root = [IO.Path]::GetFullPath($ExtensionsRoot)
$destination = Join-Path $root 'PremiereHub'
if (Get-Process -Name 'Adobe Premiere Pro' -ErrorAction SilentlyContinue) { throw 'Feche o Adobe Premiere Pro antes da instalacao.' }
if (!$PSCmdlet.ShouldProcess($destination, "Instalar Premiere Hub v$($manifest.version) com backup")) { return }
New-Item -ItemType Directory -Path $root -Force | Out-Null
if ((Get-Item -LiteralPath $root).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Raiz CEP aponta para um vinculo.' }
$tag = [Guid]::NewGuid().ToString('N')
# Outside the CEP scan directory, on the same volume for directory renames.
$work = Join-Path (Split-Path -Parent $root) 'PremiereHub-installations'
New-Item -ItemType Directory -Path $work -Force | Out-Null
if ((Get-Item -LiteralPath $work).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Diretorio de backup aponta para um vinculo.' }
$stage = Join-Path $work "stage-$tag"
$backup = Join-Path $work "backup-$tag"
$lock = [IO.File]::Open((Join-Path $work 'install.lock'), 'OpenOrCreate', 'ReadWrite', 'None')
try {
    New-Item -ItemType Directory -Path $stage | Out-Null
    foreach ($file in $files) {
        $entry = Join-Path $source $file
        Assert-RegularTree $entry
        Copy-Item -LiteralPath $entry -Destination $stage -Recurse
    }
    if (Test-Path -LiteralPath $destination) {
        if ((Get-Item -LiteralPath $destination).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Instalacao aponta para um vinculo.' }
        foreach ($file in @('bin','presets','assets\hub-adjustment-layer.prproj')) {
            $entry = Join-Path $destination $file
            if (Test-Path -LiteralPath $entry) {
                Assert-RegularTree $entry
                Copy-Item -LiteralPath $entry -Destination (Join-Path $stage $file) -Recurse -Force
            }
        }
    }
    Assert-Bundle $stage
    if (Test-Path -LiteralPath $destination) { [IO.Directory]::Move($destination, $backup) }
    $swapped = $false
    try {
        [IO.Directory]::Move($stage, $destination)
        $swapped = $true
        Assert-Bundle $destination
    } catch {
        if ($swapped) { [IO.Directory]::Move($destination, $stage) }
        if (Test-Path -LiteralPath $backup) { [IO.Directory]::Move($backup, $destination) }
        throw
    }
    if ($EnableCepDebug) {
        $key = 'HKCU:\Software\Adobe\CSXS.12'
        if (!(Test-Path -LiteralPath $key)) { New-Item -Path $key -Force | Out-Null }
        New-ItemProperty -LiteralPath $key -Name PlayerDebugMode -Value '1' -PropertyType String -Force | Out-Null
    }
    Write-Host "Premiere Hub v$($manifest.version) instalado em $destination"
    if (Test-Path -LiteralPath $backup) { Write-Host "Backup: $backup" }
} finally {
    $lock.Dispose()
}
