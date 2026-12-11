#requires -Version 5.1
[CmdletBinding(SupportsShouldProcess)]
param([switch]$EnableCepDebug, [string]$ExtensionsRoot = (Join-Path $env:APPDATA 'Adobe\CEP\extensions'), [switch]$EnableCefDebugger, [ValidatePattern('^backup-[0-9a-f]{32}$')][string]$RestoreBackup)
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
    foreach ($file in @('index.html','js\app.js','jsx\premiere.jsx','engine\server.js')) {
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
function Install-StagedDirectory([string]$stage, [string]$destination, [string]$backup) {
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
}
$root = [IO.Path]::GetFullPath($ExtensionsRoot)
$destination = Join-Path $root 'PremiereHub'
$defaultRoot = [IO.Path]::GetFullPath((Join-Path $env:APPDATA 'Adobe\CEP\extensions'))
if ($root.TrimEnd('\') -eq $defaultRoot.TrimEnd('\')) {
    if (Get-Process -Name 'Adobe Premiere Pro' -ErrorAction SilentlyContinue) { throw 'Feche o Adobe Premiere Pro antes da instalacao.' }
    $probe = New-Object Net.Sockets.TcpClient
    try {
        try { $probe.Connect('127.0.0.1',47821) } catch [Net.Sockets.SocketException] {
            if ($_.Exception.GetBaseException().SocketErrorCode -ne 'ConnectionRefused') { throw }
        }
        if ($probe.Connected) { throw 'Encerre a Engine do Hub antes da instalacao (porta 47821 em uso).' }
    } finally { $probe.Dispose() }
}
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
function Assert-ManagedPath([string]$Name) {
    if ($Name -cnotmatch '^(version\.json|index\.html|CSXS/manifest\.xml|js/[A-Za-z0-9_-]+\.js|jsx/[A-Za-z0-9_-]+\.jsx|engine/[A-Za-z0-9_-]+\.js|assets/(icons/)?[A-Za-z0-9_-]+\.(png|mp4))$') {
        throw "Caminho fora do painel: $Name"
    }
}
function Copy-TreeContents($From,$To) {
    Assert-RegularTree $From
    foreach ($entry in Get-ChildItem -LiteralPath $From -Force) {
        Copy-Item -LiteralPath $entry.FullName -Destination $To -Force -Recurse
    }
}
function Assert-PackageFiles($Directory,$Index) {
    foreach ($item in $Index.files) {
        Assert-ManagedPath $item.path
        $file = Join-Path $Directory $item.path
        if (!(Test-Path -LiteralPath $file -PathType Leaf)) { throw "Arquivo ausente: $($item.path)" }
        if ((Get-FileHash -LiteralPath $file).Hash -ne $item.sha256) {
            # A checkout or a previous Windows installation may have CRLF.
            if ($item.path -in $Index.payload -or $item.path -notmatch '\.(js|jsx|json|xml|html)$') {
                throw "SHA-256 divergente: $($item.path)"
            }
            $bytes = [IO.File]::ReadAllBytes($file)
            $utf8 = New-Object Text.UTF8Encoding($false,$true)
            $canonical = $utf8.GetBytes($utf8.GetString($bytes).Replace("`r`n","`n"))
            $sha = [Security.Cryptography.SHA256]::Create()
            try { $hash = [BitConverter]::ToString($sha.ComputeHash($canonical)).Replace('-','') }
            finally { $sha.Dispose() }
            if ($hash -ne $item.sha256) { throw "Arquivo base divergente: $($item.path)" }
            [IO.File]::WriteAllBytes($file,$canonical)
        }
    }
}
try {
    $index = $null
    $packagePath = Join-Path $PSScriptRoot 'package.json'
    if (!$RestoreBackup -and (Test-Path -LiteralPath $packagePath)) {
        $index = Get-Content -LiteralPath $packagePath -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($index.kind -notin @('full','incremental') -or $index.version -ne $manifest.version -or !$index.files) {
            throw 'Manifesto do pacote invalido.'
        }
        if ($index.kind -eq 'incremental') {
            $old = Get-Content -LiteralPath (Join-Path $destination 'version.json') -Raw -Encoding UTF8 | ConvertFrom-Json
            [xml]$oldXml = Get-Content -LiteralPath (Join-Path $destination 'CSXS/manifest.xml') -Raw -Encoding UTF8
            if ($old.version -ne $index.fromVersion -or $oldXml.ExtensionManifest.ExtensionBundleVersion -ne $index.fromVersion -or $oldXml.ExtensionManifest.ExtensionList.Extension.Version -ne $index.fromVersion) {
                throw "Incremental requer a versao $($index.fromVersion)."
            }
        }
    }
    New-Item -ItemType Directory -Path $stage | Out-Null
    if ($RestoreBackup) {
        $restore = Join-Path $work $RestoreBackup
        Copy-TreeContents $restore $stage
        $manifest = Get-Content -LiteralPath (Join-Path $stage 'version.json') -Raw -Encoding UTF8 | ConvertFrom-Json
        foreach ($rel in @('bin','presets','assets/hub-adjustment-layer.prproj')) {
            $current = Join-Path $destination $rel
            if (!(Test-Path -LiteralPath $current)) { continue }
            Assert-RegularTree $current
            $target = Join-Path $stage $rel
            if ((Get-Item -LiteralPath $current).PSIsContainer) {
                New-Item -ItemType Directory -Path $target -Force | Out-Null
                Copy-TreeContents $current $target
            } else { Copy-Item -LiteralPath $current -Destination $target -Force }
        }
    } else {
        if (Test-Path -LiteralPath $destination) { Copy-TreeContents $destination $stage }
        if ($index) {
            $names = @($index.files | ForEach-Object { $_.path })
            foreach ($rel in $index.removed) {
                Assert-ManagedPath $rel
                if ($rel -in $names) { throw "Remocao conflitante: $rel" }
                $obsolete = Join-Path $stage $rel
                if (Test-Path -LiteralPath $obsolete -PathType Leaf) { Remove-Item -LiteralPath $obsolete -Force }
            }
            foreach ($rel in $index.payload) {
                Assert-ManagedPath $rel
                if ($rel -notin $names) { throw "Arquivo sem checksum: $rel" }
                $target = Join-Path $stage $rel
                New-Item -ItemType Directory -Path (Split-Path -Parent $target) -Force | Out-Null
                $entry = Join-Path $source $rel
                Assert-RegularTree $entry
                Copy-Item -LiteralPath $entry -Destination $target -Force
            }
            Assert-PackageFiles $stage $index
        } else {
            Assert-Bundle $source
            foreach ($rel in $files) {
                $entry = Join-Path $source $rel
                Assert-RegularTree $entry
                if ((Get-Item -LiteralPath $entry).PSIsContainer) {
                    $target = Join-Path $stage $rel
                    New-Item -ItemType Directory -Path $target -Force | Out-Null
                    Copy-TreeContents $entry $target
                } else { Copy-Item -LiteralPath $entry -Destination $stage -Force }
            }
        }
    }
    Assert-Bundle $stage
    Install-StagedDirectory $stage $destination $backup
    if ($EnableCepDebug) {
        $key = 'HKCU:\Software\Adobe\CSXS.12'
        if (!(Test-Path -LiteralPath $key)) { New-Item -Path $key -Force | Out-Null }
        New-ItemProperty -LiteralPath $key -Name PlayerDebugMode -Value '1' -PropertyType String -Force | Out-Null
    }
    Write-Host "Premiere Hub v$($manifest.version) instalado em $destination"
    if (Test-Path -LiteralPath $backup) { Write-Host "Backup: $backup" }
} finally {
    try {
        if ((Test-Path -LiteralPath $stage) -and ((Test-Path -LiteralPath $destination) -or !(Test-Path -LiteralPath $backup))) {
            $resolvedStage = (Resolve-Path -LiteralPath $stage).Path
            if ((Split-Path -Parent $resolvedStage) -eq $work -and (Split-Path -Leaf $resolvedStage) -eq "stage-$tag") {
                Remove-Item -LiteralPath $resolvedStage -Recurse -Force
            }
        }
    } finally { $lock.Dispose() }
}
