# Premiere Hub - Central Dev & Publicacao (PowerShell)
$ErrorActionPreference = "Stop"
$RepoDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$DownloadsDir = Join-Path $env:USERPROFILE "Downloads"
$VersionFile = Join-Path $RepoDir "PremiereHub\version.json"
$ManifestFile = Join-Path $RepoDir "PremiereHub\CSXS\manifest.xml"
$ChangelogFile = Join-Path $RepoDir "CHANGELOG.md"

function Get-ManifestData {
  if (Test-Path $VersionFile) {
    return (Get-Content $VersionFile -Raw -Encoding UTF8 | ConvertFrom-Json)
  }
  return @{ version = "0.9.1"; notes = ""; features = @() }
}

function Apply-LatestZip {
  Write-Host "`nProcurando premiere-hub-v*.zip mais recente em $DownloadsDir..." -ForegroundColor Cyan
  $zip = Get-ChildItem -Path $DownloadsDir -Filter "premiere-hub-v*.zip" -File | Sort-Object LastWriteTime -Descending | Select-Object -First 1
  if (!$zip) {
    Write-Host "Nenhum premiere-hub-v*.zip encontrado em Downloads." -ForegroundColor Yellow
    return
  }
  Write-Host "Encontrado: $($zip.Name) ($($zip.LastWriteTime))" -ForegroundColor Green
  $ok = Read-Host "Extrair por cima de $RepoDir (preservando .git e node_modules)? [S/N]"
  if ($ok -notmatch "^[sSyY]") { return }

  $tmp = Join-Path $env:TEMP ("ph_extract_" + (Get-Date -Format "yyyyMMddHHmmss"))
  Expand-Archive -LiteralPath $zip.FullName -DestinationPath $tmp -Force

  Get-ChildItem -Path $tmp -Force | ForEach-Object {
    if ($_.Name -eq ".git") { return }
    $dst = Join-Path $RepoDir $_.Name
    if ($_.PSIsContainer) {
      robocopy $_.FullName $dst /E /XD ".git" "node_modules" ".wrangler" | Out-Null
    } else {
      Copy-Item $_.FullName $dst -Force
    }
  }
  Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
  $v = Get-ManifestData
  Write-Host "Arquivos atualizados! Versao local agora: v$($v.version)" -ForegroundColor Green
}

function Edit-VersionAndNotes {
  $v = Get-ManifestData
  Write-Host "`nVersao atual: $($v.version)" -ForegroundColor Cyan
  $newVer = Read-Host "Nova versao (Enter para manter $($v.version))"
  if ($newVer) { $v.version = $newVer.Trim().TrimStart("v") }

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

function Publish-ToCloud {
  $v = Get-ManifestData
  $tag = "v$($v.version)"
  Write-Host "`nPronto para publicar $tag no GitHub + Pages + Cloudflare + Portfolio!" -ForegroundColor Yellow
  Write-Host "Notas: $($v.notes)" -ForegroundColor Gray
  $ok = Read-Host "Confirmar publicacao da $tag? [S/N]"
  if ($ok -notmatch "^[sSyY]") { return }

  Set-Location $RepoDir
  git add .
  git commit -m "Release $tag" 2>$null
  git push origin main
  git tag -f $tag
  git push origin -f $tag
  Write-Host "`nTag $tag enviada! Acompanhe em: https://github.com/gabrieltulioBR/premiere-hub/actions" -ForegroundColor Green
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
  Write-Host " [1] Buscar e aplicar ZIP novo (Downloads -> pasta local)"
  Write-Host " [2] Instalar e testar no meu Adobe Premiere Pro"
  Write-Host " [3] Gerar / editar versao, notas e ferramentas"
  Write-Host " [4] Publicar na nuvem (GitHub + Pages + Cloudflare + Portfolio)"
  Write-Host " [5] Ver status na nuvem (Cloudflare + clientes online)"
  Write-Host " [6] Atualizar servidor Cloudflare Worker (wrangler deploy)"
  Write-Host " [0] Sair"
  Write-Host ""
  $op = Read-Host "Escolha uma opcao"
  switch ($op) {
    "1" { Apply-LatestZip }
    "2" { & (Join-Path $RepoDir "instalar-tudo.bat") }
    "3" { Edit-VersionAndNotes }
    "4" { Publish-ToCloud }
    "5" { Show-CloudStatus }
    "6" { Set-Location (Join-Path $RepoDir "cloudflare-worker"); npx wrangler deploy; Set-Location $RepoDir }
    "0" { break }
    default { Write-Host "Opcao invalida." -ForegroundColor Red }
  }
  if ($op -eq "0") { break }
}
