#requires -Version 5.1
[CmdletBinding()]
param(
  [Parameter(Mandatory=$true)][string]$ZipPath,
  [Parameter(Mandatory=$true)][ValidatePattern('^[a-f0-9]{64}$')][string]$ExpectedSha256,
  [Parameter(Mandatory=$true)][ValidatePattern('^\d{1,6}\.\d{1,6}\.\d{1,6}$')][string]$ExpectedVersion,
  [string]$ExtensionsRoot = (Join-Path $env:APPDATA 'Adobe\CEP\extensions'),
  [string]$StatusPath,
  [int]$WaitForPid = 0,
  [switch]$ValidateOnly
)

$ErrorActionPreference = 'Stop'
$maxZip = 128MB
$maxExpanded = 384MB
$maxFiles = 4096

function Get-Sha256([string]$Path) {
  $stream = [IO.File]::OpenRead($Path)
  $sha = [Security.Cryptography.SHA256]::Create()
  try { return [BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-','').ToLowerInvariant() }
  finally { $sha.Dispose(); $stream.Dispose() }
}

function Write-UpdateStatus([string]$State,[string]$Message) {
  if (!$StatusPath) { return }
  $payload = @{ version=$ExpectedVersion; state=$State; message=$Message; updatedAt=[DateTime]::UtcNow.ToString('o') } | ConvertTo-Json -Compress
  $tempStatus = $StatusPath + '.tmp'
  [IO.File]::WriteAllText($tempStatus,$payload,(New-Object System.Text.UTF8Encoding -ArgumentList $false))
  Move-Item -LiteralPath $tempStatus -Destination $StatusPath -Force
}

function Assert-EntryName([string]$Name) {
  if (!$Name -or $Name.StartsWith('/') -or $Name.Contains('\') -or $Name -match '^[A-Za-z]:' -or $Name -match '[\x00-\x1f]') {
    throw 'Caminho de ZIP inválido.'
  }
  $parts = $Name.TrimEnd('/').Split('/')
  foreach ($part in $parts) {
    if (!$part -or $part -in @('.','..') -or $part.EndsWith('.') -or $part.EndsWith(' ') -or $part -match '[:*?"<>|]' -or
        $part -match '^(CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\..*)?$') { throw 'Componente de ZIP incompatível com Windows.' }
  }
  return $parts
}

$zipFull = [IO.Path]::GetFullPath($ZipPath)
if (!(Test-Path -LiteralPath $zipFull -PathType Leaf)) { throw 'Pacote de atualização ausente.' }
if ((Get-Item -LiteralPath $zipFull).Length -gt $maxZip -or (Get-Sha256 $zipFull) -ne $ExpectedSha256) {
  throw 'Tamanho ou SHA-256 do pacote inválido.'
}

Add-Type -AssemblyName System.IO.Compression.FileSystem
$tempRoot = Join-Path ([IO.Path]::GetTempPath()) ('premiere-hub-update-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $tempRoot | Out-Null
$archive = [IO.Compression.ZipFile]::OpenRead($zipFull)
try {
  $entries = $archive.Entries
  if ($entries.Count -gt $maxFiles) { throw 'Quantidade de arquivos excede o limite.' }
  $expanded = 0L
  $names = New-Object 'System.Collections.Generic.HashSet[string]' ([StringComparer]::OrdinalIgnoreCase)
  foreach ($entry in $entries) {
    $parts = Assert-EntryName $entry.FullName
    $key = $parts -join '/'
    if (!$names.Add($key)) { throw 'O ZIP contém caminhos duplicados.' }
    $mode = (($entry.ExternalAttributes -shr 16) -band 0xF000)
    if ($mode -notin @(0,0x4000,0x8000)) { throw 'O ZIP contém link simbólico ou entrada especial.' }
    if (!$entry.FullName.EndsWith('/')) { $expanded += $entry.Length }
    if ($expanded -gt $maxExpanded) { throw 'Expansão do ZIP excede o limite.' }
    $target = [IO.Path]::GetFullPath((Join-Path $tempRoot ($parts -join [IO.Path]::DirectorySeparatorChar)))
    if (!$target.StartsWith($tempRoot + [IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase)) { throw 'Caminho do ZIP escapou do staging.' }
    if ($entry.FullName.EndsWith('/')) { New-Item -ItemType Directory -Path $target -Force | Out-Null; continue }
    New-Item -ItemType Directory -Path (Split-Path -Parent $target) -Force | Out-Null
    $input = $entry.Open()
    $output = [IO.File]::Open($target,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
    try { $input.CopyTo($output) } finally { $output.Dispose(); $input.Dispose() }
  }

  $indexPath = Join-Path $tempRoot 'package.json'
  $manifestPath = Join-Path $tempRoot 'PremiereHub\version.json'
  if (!(Test-Path -LiteralPath $indexPath -PathType Leaf) -or !(Test-Path -LiteralPath $manifestPath -PathType Leaf)) { throw 'O pacote não contém manifesto completo.' }
  $index = Get-Content -LiteralPath $indexPath -Raw -Encoding UTF8 | ConvertFrom-Json
  $manifest = Get-Content -LiteralPath $manifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
  if ($index.kind -ne 'full' -or $index.version -ne $ExpectedVersion -or $manifest.version -ne $ExpectedVersion) {
    throw 'Versão ou tipo de pacote incompatível; atualização remota exige o pacote completo.'
  }
  foreach ($file in $index.files) {
    $parts = Assert-EntryName ([string]$file.path)
    $filePath = Join-Path (Join-Path $tempRoot 'PremiereHub') ($parts -join [IO.Path]::DirectorySeparatorChar)
    if (!(Test-Path -LiteralPath $filePath -PathType Leaf) -or (Get-Sha256 $filePath) -ne $file.sha256) {
      throw "Checksum interno inválido: $($file.path)"
    }
  }
  if ($ValidateOnly) { Write-Output "Pacote assinado e estrutura válidos: v$ExpectedVersion"; return }

  while ($WaitForPid -gt 0 -and (Get-Process -Id $WaitForPid -ErrorAction SilentlyContinue)) { Start-Sleep -Seconds 2 }
  while (Get-Process -Name 'Adobe Premiere Pro' -ErrorAction SilentlyContinue) { Start-Sleep -Seconds 2 }
  $installer = Join-Path $tempRoot 'INSTALL.ps1'
  if (!(Test-Path -LiteralPath $installer -PathType Leaf)) { throw 'Instalador transacional não encontrado no pacote.' }
  & $installer -ExtensionsRoot $ExtensionsRoot
  $installed = Get-Content -LiteralPath (Join-Path $ExtensionsRoot 'PremiereHub\version.json') -Raw -Encoding UTF8 | ConvertFrom-Json
  if ($installed.version -ne $ExpectedVersion) { throw 'A verificação pós-instalação encontrou versão divergente.' }
  Write-UpdateStatus 'installed' "Premiere Hub v$ExpectedVersion instalado; reinicie o Premiere."
  Remove-Item -LiteralPath $zipFull -Force -ErrorAction SilentlyContinue
} catch {
  try { Write-UpdateStatus 'failed' $_.Exception.Message } catch {}
  throw
} finally {
  $archive.Dispose()
  if (Test-Path -LiteralPath $tempRoot) {
    $resolved = (Resolve-Path -LiteralPath $tempRoot).Path
    if ($resolved.StartsWith([IO.Path]::GetTempPath(),[StringComparison]::OrdinalIgnoreCase) -and (Split-Path -Leaf $resolved) -match '^premiere-hub-update-[a-f0-9]{32}$') {
      Remove-Item -LiteralPath $resolved -Force -Recurse
    }
  }
}
