#requires -Version 5.1
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$helper = Join-Path $root 'PremiereHub\engine\update-installer.ps1'
$temp = Join-Path ([IO.Path]::GetTempPath()) ('ph-update-test-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $temp | Out-Null
function New-TestPackage([string]$Zip,[string]$Kind='full',[string]$EntryName='PremiereHub/index.html') {
  $runtime = [Text.Encoding]::UTF8.GetBytes('fixture')
  $hash = [BitConverter]::ToString(([Security.Cryptography.SHA256]::Create().ComputeHash($runtime))).Replace('-','').ToLowerInvariant()
  $index = @{ kind=$Kind; version='1.1.7'; files=@(@{path='index.html';sha256=$hash}) } | ConvertTo-Json -Compress -Depth 4
  $manifest = '{"version":"1.1.7"}'
  $stream = [IO.File]::Open($Zip,[IO.FileMode]::CreateNew)
  $archive = [IO.Compression.ZipArchive]::new($stream,[IO.Compression.ZipArchiveMode]::Create,$false)
  try {
    foreach ($item in @(@{name='package.json';bytes=[Text.Encoding]::UTF8.GetBytes($index)},@{name='PremiereHub/version.json';bytes=[Text.Encoding]::UTF8.GetBytes($manifest)},@{name=$EntryName;bytes=$runtime})) {
      $entry = $archive.CreateEntry($item.name)
      $out = $entry.Open()
      try { $out.Write($item.bytes,0,$item.bytes.Length) } finally { $out.Dispose() }
    }
  } finally { $archive.Dispose(); $stream.Dispose() }
}
function Get-TestHash([string]$Path) {
  $sha=[Security.Cryptography.SHA256]::Create()
  try { return [BitConverter]::ToString($sha.ComputeHash([IO.File]::ReadAllBytes($Path))).Replace('-','').ToLowerInvariant() }
  finally { $sha.Dispose() }
}
function Invoke-Validate([string]$Zip,[string]$Hash,[bool]$Expect=$true) {
  $stdout = $Zip + '.out'
  $stderr = $Zip + '.err'
  $arguments = "-NoProfile -NonInteractive -File `"$helper`" -ZipPath `"$Zip`" -ExpectedSha256 $Hash -ExpectedVersion 1.1.7 -ValidateOnly"
  $process = Start-Process -FilePath (Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe') -ArgumentList $arguments -Wait -PassThru -WindowStyle Hidden -RedirectStandardOutput $stdout -RedirectStandardError $stderr
  $ok = $process.ExitCode -eq 0
  if ($ok -ne $Expect) { throw "Resultado inesperado no validador de ZIP: $Zip" }
}
try {
  Add-Type -AssemblyName System.IO.Compression
  $valid = Join-Path $temp 'valid.zip'
  New-TestPackage $valid
  Invoke-Validate $valid (Get-TestHash $valid) $true

  $wrongKind = Join-Path $temp 'incremental.zip'
  New-TestPackage $wrongKind 'incremental'
  Invoke-Validate $wrongKind (Get-TestHash $wrongKind) $false

  $zipSlip = Join-Path $temp 'slip.zip'
  $escapeName = 'escape-' + [guid]::NewGuid().ToString('N') + '.txt'
  New-TestPackage $zipSlip 'full' ('../' + $escapeName)
  Invoke-Validate $zipSlip (Get-TestHash $zipSlip) $false
  Invoke-Validate $valid ('0' * 64) $false
  if (Test-Path -LiteralPath (Join-Path ([IO.Path]::GetTempPath()) $escapeName)) { throw 'ZIP Slip escapou do staging.' }
  Write-Host 'Validador remoto: pacote completo válido; hash, ZIP Slip e incremental incompatível recusados.'
} finally {
  if (Test-Path -LiteralPath $temp) { Remove-Item -LiteralPath $temp -Force -Recurse }
}
