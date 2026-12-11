# Premiere Hub - Central Dev & Publicacao (PowerShell)
$ErrorActionPreference = "Stop"
$RepoDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$VersionFile = Join-Path $RepoDir "PremiereHub\version.json"
$ManifestFile = Join-Path $RepoDir "PremiereHub\CSXS\manifest.xml"
$ChangelogFile = Join-Path $RepoDir "CHANGELOG.md"

function Get-ManifestData {
  if (Test-Path $VersionFile) {
    return (Get-Content $VersionFile -Raw -Encoding UTF8 | ConvertFrom-Json)
  }
  throw "Manifesto ausente."
}

function Edit-VersionAndNotes {
  $v = Get-ManifestData
  $previousVersion = $v.version
  Write-Host "`nVersao atual: $($v.version)" -ForegroundColor Cyan
  $newVer = Read-Host "Nova versao (Enter para manter $($v.version))"
  if ($newVer) {
    if ($newVer -notmatch "^v?[0-9]+\.[0-9]+\.[0-9]+$") { throw "Versao invalida." }
    $v.version = $newVer.TrimStart("v")
    if ($v.version -ne $previousVersion) {
      if ([version]$v.version -le [version]$previousVersion) { throw "Versao deve aumentar." }
      git -C $RepoDir rev-parse --verify "refs/tags/v$previousVersion" | Out-Null
      if ($LASTEXITCODE -ne 0) { throw "Tag da versao de origem ausente." }
      $v.updateFrom = $previousVersion
    }
  }

  Write-Host "Notas atuais: $($v.notes)" -ForegroundColor DarkGray
  $newNotes = Read-Host "Novas notas da atualizacao (Enter para manter)"
  if ($newNotes) { $v.notes = $newNotes.Trim() }

  $addFeat = Read-Host "Adicionar nova ferramenta na lista do portfolio? (Enter para pular)"
  if ($addFeat) {
    $list = @($v.features)
    $list += $addFeat.Trim()
    $v.features = $list
  }

  [System.IO.File]::WriteAllText($VersionFile, ($v | ConvertTo-Json -Depth 6), (New-Object System.Text.UTF8Encoding $false))
  if (Test-Path $ManifestFile) {
    $mx = Get-Content $ManifestFile -Raw -Encoding UTF8
    $mx = $mx -replace 'ExtensionBundleVersion="[^"]+"', ('ExtensionBundleVersion="' + $v.version + '"')
    $mx = $mx -replace 'Id="com\.premierehub\.panel\.main" Version="[^"]+"', ('Id="com.premierehub.panel.main" Version="' + $v.version + '"')
    [System.IO.File]::WriteAllText($ManifestFile, $mx, (New-Object System.Text.UTF8Encoding $false))
  }

  $entry = "`n## v$($v.version) ($(Get-Date -Format 'dd/MM/yyyy HH:mm'))`n$($v.notes)`n"
  $history = [IO.File]::ReadAllText($ChangelogFile)
  [IO.File]::WriteAllText($ChangelogFile, ($entry.TrimStart() + "`n" + $history), (New-Object Text.UTF8Encoding $false))
  Write-Host "version.json, manifest.xml e CHANGELOG.md atualizados para v$($v.version)!" -ForegroundColor Green
}

function Invoke-Packager([switch]$Verify) {
  $argsList = @((Join-Path $RepoDir 'scripts\package_release.py'))
  if ($Verify) { $argsList += '--verify' }
  & python @argsList
  if ($LASTEXITCODE -ne 0) { throw 'Falha na distribuicao local.' }
}

function Install-Artifact($Kind) {
  Invoke-Packager -Verify
  $folder = Join-Path $RepoDir ('dist\' + (Get-ManifestData).version)
  $metadata = Get-Content -LiteralPath "$folder\update.json" -Raw -Encoding UTF8 | ConvertFrom-Json
  $zip = Join-Path $folder $metadata.$Kind.file
  $temp = Join-Path ([IO.Path]::GetTempPath()) ('ph-install-' + [guid]::NewGuid().ToString('N'))
  try {
    Expand-Archive -LiteralPath $zip -DestinationPath $temp
    & (Join-Path $temp 'INSTALL.ps1') -EnableCepDebug
  } finally {
    if (Test-Path -LiteralPath $temp) {
      $actual = (Resolve-Path -LiteralPath $temp).Path
      if ((Split-Path -Parent $actual) -eq [IO.Path]::GetTempPath().TrimEnd('\') -and
          (Split-Path -Leaf $actual) -match '^ph-install-[a-f0-9]{32}$') {
        Remove-Item -LiteralPath $actual -Force -Recurse
      }
    }
  }
}

Push-Location $RepoDir
try {
  while ($true) {
    Write-Host ("Premiere Hub v" + (Get-ManifestData).version + " - desenvolvimento local")
    Write-Host '1 Diagnosticar | 2 Dependencias de desenvolvimento | 3 Testar | 4 Auditar dependencias'
    Write-Host '5 Preparar versao | 6 Gerar distribuicao (completo e incremental) | 7 Verificar distribuicao'
    Write-Host '8 Instalar ZIP completo | 9 Aplicar incremental | 10 Restaurar backup | 11 Changelog | 0 Sair'
    $option = Read-Host 'Opcao'
    if ($option -eq '0') { break }
    try {
      switch ($option) {
        '1' { & .\DOCTOR.ps1 }
        '2' { & .\SETUP.ps1 -Worker }
        '3' { & .\TEST.ps1 -Worker }
        '4' { & npm.cmd --prefix cloudflare-worker audit; if ($LASTEXITCODE -ne 0) { throw 'Revise o resultado da auditoria.' } }
        '5' { Edit-VersionAndNotes }
        '6' { Invoke-Packager }
        '7' { Invoke-Packager -Verify }
        '8' { Install-Artifact full }
        '9' { Install-Artifact incremental }
        '10' { & .\INSTALL.ps1 -RestoreBackup (Read-Host 'Nome do backup (backup-...)') }
        '11' { Get-Content -LiteralPath $ChangelogFile -Encoding UTF8 }
        default { Write-Host 'Opcao invalida.' }
      }
    } catch { Write-Warning $_.Exception.Message }
  }
} finally { Pop-Location }
