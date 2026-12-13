#requires -Version 5.1
# Premiere Hub - central de desenvolvimento e publicação controlada
[CmdletBinding()]
param([string]$Action)

$ErrorActionPreference = 'Stop'
$RepoDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$VersionFile = Join-Path $RepoDir 'PremiereHub\version.json'
$ManifestFile = Join-Path $RepoDir 'PremiereHub\CSXS\manifest.xml'
$ChangelogFile = Join-Path $RepoDir 'CHANGELOG.md'
$WorkerRoot = Join-Path $RepoDir 'cloudflare-worker'
$WorkerBase = 'https://premiere-hub-updates.gabrieltuliobr.workers.dev'
$ProductionBranch = 'main'

function Get-ManifestData {
  if (!(Test-Path -LiteralPath $VersionFile -PathType Leaf)) { throw 'PremiereHub/version.json ausente.' }
  return (Get-Content -LiteralPath $VersionFile -Raw -Encoding UTF8 | ConvertFrom-Json)
}

function Invoke-Git([string[]]$Arguments, [switch]$AllowFailure) {
  Push-Location $RepoDir
  try {
    $output = & git @Arguments 2>&1
    $code = $LASTEXITCODE
  } finally { Pop-Location }
  if ($code -ne 0 -and !$AllowFailure) { throw "git $($Arguments -join ' ') falhou (código $code): $($output -join ' ')" }
  return $output
}

function Invoke-Checked([string]$File, [string[]]$Arguments, [string]$Directory = $RepoDir) {
  Push-Location $Directory
  try {
    & $File @Arguments
    $code = $LASTEXITCODE
  } finally { Pop-Location }
  if ($code -ne 0) { throw "$File falhou (código $code)." }
}

function Get-GitChanges {
  $lines = Invoke-Git @('status','--porcelain=v1','--untracked-files=all')
  $items = @()
  foreach ($line in $lines) {
    if ($line.Length -lt 4) { continue }
    $items += [pscustomobject]@{ Code = $line.Substring(0,2); Path = $line.Substring(3) }
  }
  return $items
}

function Show-GitStatus {
  Write-Host "Branch: $((Invoke-Git @('branch','--show-current')) -join '')"
  Write-Host "HEAD: $((Invoke-Git @('rev-parse','--short=12','HEAD')) -join '')"
  Write-Host "Origem: $((Invoke-Git @('remote','get-url','origin') -AllowFailure) -join '')"
  Write-Host 'Estado:'
  $items = Get-GitChanges
  if (!$items.Count) { Write-Host '  árvore limpa'; return }
  foreach ($item in $items) { Write-Host ("  {0} {1}" -f $item.Code, $item.Path) }
}

function Get-PublicLatest {
  $request = @{ TimeoutSec = 10; Headers = @{ 'User-Agent' = 'PremiereHub-Dev-Center'; Accept = 'application/json' } }
  $health = Invoke-RestMethod -Uri "$WorkerBase/health" @request
  $latest = $null
  try { $latest = Invoke-RestMethod -Uri "$WorkerBase/latest.json" @request } catch {}
  return [pscustomobject]@{ Health = $health; Latest = $latest }
}

function Test-WorkerWebSocket {
  $client = New-Object System.Net.WebSockets.ClientWebSocket
  $cts = New-Object System.Threading.CancellationTokenSource
  $cts.CancelAfter(8000)
  try {
    $uri = [Uri](Get-ManifestData).updateWsUrl
    if ($uri.Scheme -ne 'wss' -or $uri.Host -ne 'premiere-hub-updates.gabrieltuliobr.workers.dev' -or $uri.AbsolutePath -ne '/ws') {
      throw 'URL WebSocket não corresponde ao serviço configurado.'
    }
    $client.ConnectAsync($uri, $cts.Token).GetAwaiter().GetResult()
    $buffer = New-Object byte[] 4096
    $segment = New-Object 'System.ArraySegment[byte]' -ArgumentList @(,$buffer)
    $result = $client.ReceiveAsync($segment, $cts.Token).GetAwaiter().GetResult()
    $payload = [System.Text.Encoding]::UTF8.GetString($buffer, 0, $result.Count)
    if ($result.MessageType -ne [System.Net.WebSockets.WebSocketMessageType]::Text) { throw 'O Worker respondeu com um quadro inesperado.' }
    return [pscustomobject]@{ State = $client.State.ToString(); Message = $payload }
  } finally {
    if ($client.State -eq [System.Net.WebSockets.WebSocketState]::Open) {
      try { $client.CloseAsync([System.Net.WebSockets.WebSocketCloseStatus]::NormalClosure, 'diagnostic complete', [System.Threading.CancellationToken]::None).GetAwaiter().GetResult() } catch {}
    }
    $client.Dispose(); $cts.Dispose()
  }
}

function Show-CloudStatus {
  try {
    $remote = Get-PublicLatest
    Write-Host "Worker: ONLINE ($($remote.Health.service))" -ForegroundColor Green
    Write-Host "Versão armazenada: $($remote.Health.latestVersion)"
    Write-Host "Clientes WebSocket conectados agora: $($remote.Health.onlineClients)"
    if ($remote.Latest) {
      Write-Host "Metadados: v$($remote.Latest.version), SHA-256 $($remote.Latest.sha256)"
      Write-Host "Assinatura presente: $([bool]$remote.Latest.signature)"
    } else { Write-Host 'Metadados: indisponíveis no endpoint /latest.json' -ForegroundColor Yellow }
  } catch { Write-Host "Consulta Cloudflare falhou: $($_.Exception.Message)" -ForegroundColor Red }
  try {
    $ws = Test-WorkerWebSocket
    Write-Host "WebSocket: conectado e recebeu resposta; contador pode voltar a zero após fechar esta consulta."
    Write-Host "Resposta inicial: $($ws.Message)"
  } catch { Write-Host "WebSocket: falha de conexão/handshake — $($_.Exception.Message)" -ForegroundColor Yellow }
}

function Show-RemoteVersions {
  $manifest = Get-ManifestData
  Write-Host "Versão local: $($manifest.version) | Engine $($manifest.engine)"
  try {
    $remote = Get-PublicLatest
    Write-Host "Worker: v$($remote.Health.latestVersion); clientes $($remote.Health.onlineClients)"
  } catch { Write-Host "Worker indisponível: $($_.Exception.Message)" -ForegroundColor Yellow }
  try {
    $api = "https://api.github.com/repos/$($manifest.repo)/releases/latest"
    $release = Invoke-RestMethod -Uri $api -TimeoutSec 10 -Headers @{ 'User-Agent'='PremiereHub-Dev-Center'; Accept='application/vnd.github+json' }
    Write-Host "GitHub Release: $($release.tag_name) ($($release.html_url))"
  } catch { Write-Host "GitHub Release indisponível ou sem release: $($_.Exception.Message)" -ForegroundColor Yellow }
}

function Show-GitHubStatus {
  $manifest = Get-ManifestData
  $repo = $manifest.repo
  try {
    $api = "https://api.github.com/repos/$repo/actions/runs?per_page=5"
    $runs = Invoke-RestMethod -Uri $api -TimeoutSec 10 -Headers @{ 'User-Agent'='PremiereHub-Dev-Center'; Accept='application/vnd.github+json' }
    Write-Host "Execuções Actions recentes de $repo (API pública):"
    foreach ($run in $runs.workflow_runs) { Write-Host ("  {0} | {1} | {2} | {3}" -f $run.name,$run.head_branch,$run.status,$run.conclusion) }
  } catch {
    Write-Host "Actions requer autenticação GitHub ou não respondeu: $($_.Exception.Message)" -ForegroundColor Yellow
    if (Get-Command gh -ErrorAction SilentlyContinue) { Invoke-Checked 'gh' @('run','list','--repo',$repo,'--limit','5') }
  }
  Show-RemoteVersions
}

function Find-SecretLikeDiff([string]$BaseRef) {
  foreach ($item in Get-GitChanges) {
    if ($item.Path -match '(^|[\\/])(\.env([^\\/]*))$|(^|[\\/])(engine-token|id_rsa|id_ed25519|credentials\.json)$|\.(pem|p12|pfx)$') { return $true }
  }
  if ($BaseRef) { $diff = Invoke-Git @('diff',($BaseRef + '...HEAD'),'--no-ext-diff','--unified=0') -AllowFailure }
  else { $diff = Invoke-Git @('diff','HEAD','--no-ext-diff','--unified=0') -AllowFailure }
  $text = $diff -join "`n"
  $patterns = @('-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----','(?i)Bearer\s+[A-Za-z0-9._~+/=-]{24,}', '(?i)(api[_-]?key|access[_-]?token|client[_-]?secret)\s*[:=]\s*["''][^"'']{16,}')
  foreach ($item in Get-GitChanges) {
    if ($item.Code -eq '??' -and (Test-Path -LiteralPath $item.Path -PathType Leaf)) {
      try {
        $file = Get-Item -LiteralPath (Join-Path $RepoDir $item.Path)
        if ($file.Length -le 2MB) { $text += "`n" + [IO.File]::ReadAllText($file.FullName) }
      } catch {}
    }
  }
  foreach ($pattern in $patterns) { if ([regex]::IsMatch($text,$pattern)) { return $true } }
  return $false
}

function Edit-VersionAndNotes {
  $v = Get-ManifestData
  $previous = [version]$v.version
  Write-Host "Versão atual: $($v.version)"
  $next = Read-Host 'Nova versão (formato MAJOR.MINOR.PATCH; Enter mantém)'
  if ($next) {
    $next = $next.Trim().TrimStart('v')
    if ($next -notmatch '^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$' -or [version]$next -le $previous) { throw 'Versão inválida ou não superior.' }
    $tagCommit = Invoke-Git @('rev-parse','--verify',"refs/tags/v$($v.version)^{commit}") -AllowFailure
    if ($LASTEXITCODE -ne 0) { throw "Tag de origem v$($v.version) ausente." }
    $v.updateFrom = $v.version
    $v.version = $next
  }
  $notes = Read-Host 'Notas resumidas (Enter mantém)'
  if ($notes) { $v.notes = $notes.Trim() }
  $feature = Read-Host 'Adicionar item em features (Enter pula)'
  if ($feature) { $v.features = @($v.features) + $feature.Trim() }
  [IO.File]::WriteAllText($VersionFile,($v | ConvertTo-Json -Depth 8) + "`n",(New-Object System.Text.UTF8Encoding -ArgumentList $false))
  [xml]$xml = Get-Content -LiteralPath $ManifestFile -Raw -Encoding UTF8
  $xml.ExtensionManifest.ExtensionBundleVersion = $v.version
  $xml.ExtensionManifest.ExtensionList.Extension.Version = $v.version
  $xml.Save($ManifestFile)
  $oldLog = [IO.File]::ReadAllText($ChangelogFile)
  $entry = "## v$($v.version) — candidata local`n`n- $($v.notes)`n`n"
  [IO.File]::WriteAllText($ChangelogFile,$entry + $oldLog,(New-Object System.Text.UTF8Encoding -ArgumentList $false))
  Write-Host "Versão local preparada como candidata $($v.version); nada foi publicado." -ForegroundColor Green
}

function Invoke-Packager([switch]$Verify) {
  $packageArgs = @((Join-Path $RepoDir 'scripts\package_release.py'))
  if ($Verify) { $packageArgs += '--verify' }
  Invoke-Checked 'python' $packageArgs
}

function Install-Artifact([string]$Kind) {
  Invoke-Packager -Verify
  $folder = Join-Path $RepoDir ('dist\' + (Get-ManifestData).version)
  $metadata = Get-Content -LiteralPath (Join-Path $folder 'update.json') -Raw -Encoding UTF8 | ConvertFrom-Json
  $zip = Join-Path $folder $metadata.$Kind.file
  if (!(Test-Path -LiteralPath $zip -PathType Leaf)) { throw "Pacote $Kind não encontrado." }
  $confirm = Read-Host "Instalar pacote $Kind v$($metadata.version) no perfil CEP agora? Digite INSTALAR"
  if ($confirm -cne 'INSTALAR') { return }
  $temp = Join-Path ([IO.Path]::GetTempPath()) ('ph-install-' + [guid]::NewGuid().ToString('N'))
  try {
    Expand-Archive -LiteralPath $zip -DestinationPath $temp
    & (Join-Path $temp 'INSTALL.ps1') -EnableCepDebug
  } finally {
    if (Test-Path -LiteralPath $temp) {
      $actual = (Resolve-Path -LiteralPath $temp).Path
      if ((Split-Path -Parent $actual) -eq [IO.Path]::GetTempPath().TrimEnd('\') -and (Split-Path -Leaf $actual) -match '^ph-install-[a-f0-9]{32}$') {
        Remove-Item -LiteralPath $actual -Force -Recurse
      }
    }
  }
}

function Prepare-Commit {
  $changes = @(Get-GitChanges)
  if (!$changes.Count) { Write-Host 'Não há alterações para preparar.'; return }
  if (Find-SecretLikeDiff) { throw 'A varredura encontrou conteúdo parecido com segredo. Revise o diff localmente; nenhum arquivo foi preparado.' }
  Write-Host 'Arquivos disponíveis (escolha somente os que revisou):'
  for ($i=0; $i -lt $changes.Count; $i++) { Write-Host ("[{0}] {1} {2}" -f ($i+1),$changes[$i].Code,$changes[$i].Path) }
  $selection = Read-Host 'Números separados por vírgula (Enter cancela)'
  if (!$selection) { return }
  foreach ($part in $selection.Split(',')) {
    $index = 0
    if (![int]::TryParse($part.Trim(),[ref]$index) -or $index -lt 1 -or $index -gt $changes.Count) { throw 'Seleção de arquivo inválida.' }
    Invoke-Git @('add','--',$changes[$index-1].Path) | Out-Null
  }
  Write-Host (Invoke-Git @('diff','--cached','--stat'))
  Write-Host (Invoke-Git @('diff','--cached','--check'))
  Write-Host 'Diff staged:'
  Invoke-Git @('diff','--cached') | Write-Host
  $message = Read-Host 'Mensagem do commit (Enter cancela)'
  if (!$message) { return }
  $confirm = Read-Host 'Criar este commit local? Digite COMMIT'
  if ($confirm -cne 'COMMIT') { return }
  Invoke-Git @('commit','-m',$message) | Write-Host
}

function New-ReleaseTag {
  $v = Get-ManifestData
  if (@(Get-GitChanges).Count) { throw 'Faça commit/revisão das alterações antes de criar a tag.' }
  Invoke-Checked 'node' @((Join-Path $RepoDir 'scripts\check-version.js'))
  Invoke-Packager -Verify
  $tag = 'v' + $v.version
  $existing = Invoke-Git @('rev-parse','--verify',"refs/tags/$tag") -AllowFailure
  if ($LASTEXITCODE -eq 0) { throw "A tag $tag já existe e não será movida." }
  $confirm = Read-Host "Criar tag anotada local $tag no HEAD atual? Digite TAG $tag"
  if ($confirm -cne "TAG $tag") { return }
  Invoke-Git @('tag','-a',$tag,'-m',"Premiere Hub $tag — candidata local") | Out-Null
  Write-Host "Tag local $tag criada; nenhum push foi feito." -ForegroundColor Green
}

function Publish-Release {
  $v = Get-ManifestData
  $branch = (Invoke-Git @('branch','--show-current') -join '').Trim()
  if ($branch -cne $ProductionBranch) { throw "Publicação exige a branch de produção $ProductionBranch; branch atual: $branch. Integre a candidata por revisão antes de publicar." }
  $head = (Invoke-Git @('rev-parse','HEAD') -join '').Trim()
  $tagCommit = Invoke-Git @('rev-parse','--verify',"refs/tags/v$($v.version)^{commit}") -AllowFailure
  if ($LASTEXITCODE -ne 0 -or ($tagCommit -join '').Trim() -ne $head) { throw 'A tag de release precisa apontar para o commit HEAD revisado.' }
  if (@(Get-GitChanges).Count) { throw 'A árvore precisa estar limpa antes da publicação.' }
  $remoteRef = "origin/$branch"
  Invoke-Git @('fetch','origin',$branch) | Out-Null
  $isAncestor = Invoke-Git @('merge-base','--is-ancestor',$remoteRef,'HEAD') -AllowFailure
  if ($LASTEXITCODE -ne 0) { throw "HEAD não contém a branch remota atual $remoteRef; reconcilie antes de publicar." }
  if (Find-SecretLikeDiff $remoteRef) { throw 'A varredura de segredo bloqueou a publicação.' }
  if (!$v.updatePublicKey) { throw 'Publicação bloqueada: falta configurar a chave pública confiável no candidato.' }
  Invoke-Packager -Verify
  Invoke-Checked 'node' @((Join-Path $RepoDir 'scripts\check-version.js'))
  $origins = @(Invoke-Git @('remote','get-url','--push','--all','origin'))
  if ($origins.Count -ne 1 -or $origins[0] -notmatch ('^(https://github\.com/|git@github\.com:)' + [regex]::Escape($v.repo) + '(\.git)?$')) {
    throw 'O destino de publicação precisa ser o único repositório GitHub indicado no manifesto.'
  }
  if (Get-Command gh -ErrorAction SilentlyContinue) {
    $secrets = & gh secret list --repo $v.repo 2>$null
    if ($LASTEXITCODE -ne 0 -or (($secrets -join "`n") -notmatch 'UPDATE_SIGNING_PRIVATE_KEY') -or (($secrets -join "`n") -notmatch 'PUBLISH_SECRET') -or (($secrets -join "`n") -notmatch 'CF_WORKER_URL')) {
      throw 'Secrets de publicação necessários ausentes ou sem acesso; nenhum valor foi lido.'
    }
  } else { throw 'GitHub CLI ausente; não é possível conferir Actions Secrets sem ler valores.' }
  Write-Host "Publicação: repositório $($v.repo), branch $branch, commit $head, tag v$($v.version)"
  Write-Host (Invoke-Git @('show','--stat','--oneline','--decorate','HEAD'))
  $confirm = Read-Host "Enviar branch e tag v$($v.version) sem force? Digite PUBLICAR v$($v.version)"
  if ($confirm -cne "PUBLICAR v$($v.version)") { return }
  Invoke-Git @('push','--atomic','--no-follow-tags','origin',"HEAD:refs/heads/$branch","refs/tags/v$($v.version):refs/tags/v$($v.version)") | Write-Host
  Write-Host 'Push concluído. O workflow GitHub Actions fará Release, Pages e notificação do Worker.' -ForegroundColor Green
}

function Get-BearerHeader {
  $secure = Read-Host 'Bearer PUBLISH_SECRET (entrada protegida; não será exibida)' -AsSecureString
  $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try { $plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) }
  finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr); $secure.Dispose() }
  if (!$plain) { throw 'Credencial vazia.' }
  return @{ Authorization = 'Bearer ' + $plain; 'Content-Type' = 'application/json' }
}

function Send-WorkerAnnouncement {
  $title = Read-Host 'Título do anúncio (opcional)'
  $message = Read-Host 'Mensagem (máximo 2000 caracteres)'
  if (!$message -or $message.Length -gt 2000) { throw 'Mensagem vazia ou longa demais.' }
  $confirm = Read-Host 'Enviar anúncio aos painéis conectados? Digite ANUNCIAR'
  if ($confirm -cne 'ANUNCIAR') { return }
  $headers = Get-BearerHeader
  $body = @{ title=$title; message=$message } | ConvertTo-Json -Compress
  try { Invoke-RestMethod -Method Post -Uri "$WorkerBase/announce" -Headers $headers -Body $body -TimeoutSec 15 | ConvertTo-Json -Depth 5 }
  finally { $headers.Clear() }
}

function Send-WorkerVersionMetadata {
  $defaultMetadata = Join-Path $RepoDir ('dist\' + (Get-ManifestData).version + '\latest.json')
  $chosen = Read-Host "Caminho do latest.json assinado (Enter usa $defaultMetadata)"
  $path = if ($chosen) { $chosen } else { $defaultMetadata }
  if (!(Test-Path -LiteralPath $path -PathType Leaf)) { throw 'Arquivo de metadados assinados ausente.' }
  $metadata = Get-Content -LiteralPath $path -Raw -Encoding UTF8 | ConvertFrom-Json
  if (!$metadata.signature -or !$metadata.sha256) { throw 'Metadados não assinados; notificação recusada.' }
  Invoke-Checked 'node' @((Join-Path $RepoDir 'scripts\verify-release-metadata.js'),$path)
  $confirm = Read-Host "Notificar a versão assinada v$($metadata.version) ao Worker? Digite NOTIFICAR v$($metadata.version)"
  if ($confirm -cne "NOTIFICAR v$($metadata.version)") { return }
  $headers = Get-BearerHeader
  try { Invoke-RestMethod -Method Post -Uri "$WorkerBase/publish" -Headers $headers -InFile $path -ContentType 'application/json' -TimeoutSec 15 | ConvertTo-Json -Depth 5 }
  finally { $headers.Clear() }
}

function Deploy-Worker {
  $confirm = Read-Host 'Publicar o código do Worker em produção? Digite DEPLOY WORKER'
  if ($confirm -cne 'DEPLOY WORKER') { return }
  Invoke-Checked 'npx.cmd' @('wrangler','deploy') $WorkerRoot
}

function Restore-Backup {
  $name = Read-Host 'Nome exato do backup backup-...'
  if ($name -notmatch '^backup-[0-9a-f]{32}$') { throw 'Identificador de backup inválido.' }
  $confirm = Read-Host "Restaurar $name no perfil CEP? Digite RESTAURAR"
  if ($confirm -cne 'RESTAURAR') { return }
  & (Join-Path $RepoDir 'INSTALL.ps1') -RestoreBackup $name
}

function Invoke-MenuAction([string]$Option) {
  switch ($Option) {
    '1' { & (Join-Path $RepoDir 'DOCTOR.ps1') }
    '2' { Show-GitStatus }
    '3' { Show-RemoteVersions }
    '4' { Edit-VersionAndNotes }
    '5' { & (Join-Path $RepoDir 'SETUP.ps1') -Worker }
    '6' { & (Join-Path $RepoDir 'TEST.ps1') -Worker; if ($LASTEXITCODE -ne 0) { throw 'Testes falharam.' } }
    '7' { Invoke-Packager }
    '8' { Invoke-Packager -Verify }
    '9' { Install-Artifact 'full' }
    '10' { Install-Artifact 'incremental' }
    '11' { Restore-Backup }
    '12' { Prepare-Commit }
    '13' { New-ReleaseTag }
    '14' { Publish-Release }
    '15' { Show-GitHubStatus }
    '16' { Show-CloudStatus }
    '17' { Send-WorkerAnnouncement }
    '18' { Send-WorkerVersionMetadata }
    '19' { Deploy-Worker }
    '20' { Get-Content -LiteralPath $ChangelogFile -Encoding UTF8 }
    default { Write-Host 'Opção inválida.' -ForegroundColor Red }
  }
}

if ($Action) {
  try { Invoke-MenuAction $Action; exit 0 }
  catch { Write-Error $_.Exception.Message; exit 1 }
}

Push-Location $RepoDir
try {
  while ($true) {
    $current = Get-ManifestData
    Write-Host "`nPremiere Hub v$($current.version) — central de desenvolvimento e publicação controlada" -ForegroundColor Cyan
    Write-Host 'DESENVOLVIMENTO'
    Write-Host ' 1 Diagnóstico | 2 Estado Git | 3 Versões local/remota | 4 Preparar versão | 5 Dependências Worker'
    Write-Host ' 6 Testes | 7 Gerar ZIPs | 8 Verificar ZIPs | 9 Instalar completo | 10 Instalar incremental | 11 Restaurar backup'
    Write-Host 'GITHUB'
    Write-Host '12 Revisar e preparar commit | 13 Criar tag local | 14 Publicar com confirmação | 15 Actions/Releases'
    Write-Host 'CLOUDFLARE'
    Write-Host '16 Status + WebSocket | 17 Enviar anúncio | 18 Notificar metadados assinados | 19 Preparar deploy Worker'
    Write-Host ' 20 Changelog | 0 Sair'
    $option = Read-Host 'Opção'
    if ($option -eq '0') { break }
    try { Invoke-MenuAction $option }
    catch { Write-Host "Falha: $($_.Exception.Message)" -ForegroundColor Red }
  }
} finally { Pop-Location }
