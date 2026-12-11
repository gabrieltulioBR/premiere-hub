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
  return @{ version = "0.9.1"; notes = ""; features = @() }
}

function Edit-VersionAndNotes {
  $v = Get-ManifestData
  Write-Host "`nVersao atual: $($v.version)" -ForegroundColor Cyan
  $newVer = Read-Host "Nova versao (Enter para manter $($v.version))"
  if ($newVer) {
    if ($newVer -notmatch "^v?[0-9]+\.[0-9]+\.[0-9]+$") { throw "Versao invalida." }
    $v.version = $newVer.TrimStart("v")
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
  Add-Content -Path $ChangelogFile -Value $entry -Encoding UTF8
  Write-Host "version.json, manifest.xml e CHANGELOG.md atualizados para v$($v.version)!" -ForegroundColor Green
}

function Show-CloudStatus {
  try {
    $h = Invoke-RestMethod -Uri "https://premiere-hub-updates.gabrieltuliobr.workers.dev/health"
    Write-Host "`nCloudflare Worker: ONLINE" -ForegroundColor Green
    Write-Host "  Ultima versao publicada : v$($h.latestVersion)"
    Write-Host "  Premiere Hubs online    : $($h.onlineClients)"
  } catch {
    Write-Host "Nao foi possivel consultar o Cloudflare Worker agora." -ForegroundColor Yellow
  }
}

while ($true) {
  $cur = Get-ManifestData
  Write-Host ""
  Write-Host "===================================================" -ForegroundColor Yellow
  Write-Host "     PREMIERE HUB - CENTRAL DEV & PUBLICACAO" -ForegroundColor Yellow
  Write-Host "     Versao local: v$($cur.version)" -ForegroundColor White
  Write-Host "===================================================" -ForegroundColor Yellow
  Write-Host " [2] Instalar e testar no meu Adobe Premiere Pro"
  Write-Host " [3] Gerar / editar versao, notas e ferramentas"
  Write-Host " [5] Ver status na nuvem (Cloudflare + clientes online)"
  Write-Host " [0] Sair"
  Write-Host ""
  $op = Read-Host "Escolha uma opcao"
  switch ($op) {
    "2" { & (Join-Path $RepoDir "instalar-tudo.bat") }
    "3" { Edit-VersionAndNotes }
    "5" { Show-CloudStatus }
    "0" { break }
    default { Write-Host "Opcao invalida." -ForegroundColor Red }
  }
  if ($op -eq "0") { break }
}
