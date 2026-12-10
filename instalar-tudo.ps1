$ErrorActionPreference = "Continue"
Write-Host "[1/5] Encerrando Engine antiga e limpando atalho antigo do Startup..." -ForegroundColor Yellow
Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like "*PremiereHub*server.js*" } | ForEach-Object {
  Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
}
$oldVbs = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs\Startup\PremiereHubEngine.vbs"
if (Test-Path $oldVbs) { Remove-Item $oldVbs -Force -ErrorAction SilentlyContinue }

Write-Host "[2/5] Ativando modo CEP (PlayerDebugMode) no Registro..." -ForegroundColor Yellow
foreach ($v in @("9","10","11","12","13")) {
  $reg = "HKCU:\Software\Adobe\CSXS.$v"
  if (!(Test-Path $reg)) { New-Item -Path $reg -Force | Out-Null }
  Set-ItemProperty -Path $reg -Name "PlayerDebugMode" -Value "1" -Type String -Force
}

Write-Host "[3/5] Instalando Premiere Hub v0.9.1 (preservando bin/ e presets/)..." -ForegroundColor Yellow
$src = Join-Path $PSScriptRoot "PremiereHub"
$dst = Join-Path $env:APPDATA "Adobe\CEP\extensions\PremiereHub"
if (!(Test-Path $dst)) { New-Item -ItemType Directory -Path $dst -Force | Out-Null }

foreach ($dir in @("CSXS","js","jsx","engine","assets")) {
  $target = Join-Path $dst $dir
  if (Test-Path $target) { Remove-Item $target -Recurse -Force }
  Copy-Item (Join-Path $src $dir) $dst -Recurse -Force
}
foreach ($f in @("index.html",".debug","version.json")) {
  Copy-Item (Join-Path $src $f) (Join-Path $dst $f) -Force
}
$binDst = Join-Path $dst "bin"
$presetsDst = Join-Path $dst "presets"
if (!(Test-Path $binDst)) { New-Item -ItemType Directory -Path $binDst -Force | Out-Null }
if (!(Test-Path $presetsDst)) { New-Item -ItemType Directory -Path $presetsDst -Force | Out-Null }

Write-Host "[4/5] Verificando dependencias (ffmpeg, yt-dlp, node)..." -ForegroundColor Yellow
if (!(Get-Command ffmpeg -ErrorAction SilentlyContinue)) { winget install -e --id Gyan.FFmpeg --accept-source-agreements --accept-package-agreements }
if (!(Get-Command yt-dlp -ErrorAction SilentlyContinue)) { winget install -e --id yt-dlp.yt-dlp --accept-source-agreements --accept-package-agreements }
if (!(Get-Command node -ErrorAction SilentlyContinue)) { winget install -e --id OpenJS.NodeJS.LTS --accept-source-agreements --accept-package-agreements }

Write-Host "[5/5] Verificando whisper-cli e modelo PT-BR..." -ForegroundColor Yellow
$whisperExe = Join-Path $binDst "whisper-cli.exe"
$hasNvidia = $false
try { if (Get-Command nvidia-smi -ErrorAction SilentlyContinue) { $hasNvidia = $true } } catch {}

if (!(Test-Path $whisperExe)) {
  try {
    $rel = Invoke-RestMethod -Uri "https://api.github.com/repos/ggml-org/whisper.cpp/releases/latest" -Headers @{ "User-Agent" = "PremiereHub" }
    $asset = $null
    if ($hasNvidia) { $asset = $rel.assets | Where-Object { $_.name -match "cublas.*x64\.zip|cuda.*x64\.zip" } | Select-Object -First 1 }
    if (!$asset) { $asset = $rel.assets | Where-Object { $_.name -eq "whisper-bin-x64.zip" } | Select-Object -First 1 }
    if ($asset) {
      $zTmp = Join-Path $env:TEMP "whisper-bin.zip"
      Invoke-WebRequest -Uri $asset.browser_download_url -OutFile $zTmp
      Expand-Archive -Path $zTmp -DestinationPath $binDst -Force
      Get-ChildItem -Path $binDst -Recurse -File | Where-Object { $_.Extension -in ".exe",".dll" } | ForEach-Object {
        if ($_.DirectoryName -ne $binDst) { Move-Item $_.FullName (Join-Path $binDst $_.Name) -Force }
      }
      Remove-Item $zTmp -Force -ErrorAction SilentlyContinue
    }
  } catch {}
}

$modelPath = Join-Path $binDst "ggml-small-q5_1.bin"
if (!(Test-Path $modelPath)) {
  try {
    Invoke-WebRequest -Uri "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small-q5_1.bin" -OutFile $modelPath
  } catch {}
}

Write-Host ""

Write-Host ""
Write-Host "=== VERIFICACAO DE DEPENDENCIAS (PREMIERE HUB v0.9.1) ===" -ForegroundColor Cyan
$checks = @(
  @{ Name = "Node.js"; Ok = [bool](Get-Command node -ErrorAction SilentlyContinue) },
  @{ Name = "FFmpeg"; Ok = (Test-Path (Join-Path $binDst "ffmpeg.exe")) -or [bool](Get-Command ffmpeg -ErrorAction SilentlyContinue) },
  @{ Name = "yt-dlp"; Ok = (Test-Path (Join-Path $binDst "yt-dlp.exe")) -or [bool](Get-Command yt-dlp -ErrorAction SilentlyContinue) },
  @{ Name = "Deno / JS"; Ok = (Test-Path (Join-Path $binDst "deno.exe")) -or [bool](Get-Command node -ErrorAction SilentlyContinue) },
  @{ Name = "Whisper IA"; Ok = (Test-Path (Join-Path $binDst "whisper-cli.exe")) },
  @{ Name = "Modelo PT-BR"; Ok = (Test-Path (Join-Path $binDst "ggml-small-q5_1.bin")) }
)
foreach ($c in $checks) {
  if ($c.Ok) { Write-Host ("  [OK] " + $c.Name) -ForegroundColor Green }
  else { Write-Host ("  [AVISO] " + $c.Name + " ausente — verifique sua internet e rode novamente.") -ForegroundColor Yellow }
}

Write-Host "Premiere Hub v0.9.1 instalado com sucesso! Reinicie o Adobe Premiere Pro." -ForegroundColor Green
