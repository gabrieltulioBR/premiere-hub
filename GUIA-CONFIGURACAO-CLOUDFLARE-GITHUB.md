# Guia Rápido: Configurar Cloudflare Workers + GitHub Releases (100% Grátis)

Este pacote já vem com tudo pronto para você ligar o **Auto-Update em tempo real** do **Premiere Hub** sem deixar o seu PC ligado.

## Parte 1 — Subir o Cloudflare Worker (WebSocket em TypeScript)

1. Crie uma conta gratuita em **https://dash.cloudflare.com**.
2. Abra o terminal na pasta `cloudflare-worker/` deste pacote e rode:
   ```bash
   npm install
   npx wrangler login
   npx wrangler deploy
   ```
3. Ao finalizar, a Cloudflare vai mostrar a URL do seu Worker, por exemplo:
   `https://premiere-hub-updates.<seu-subdominio>.workers.dev`
4. Crie uma senha secreta forte para publicar atualizações (ela protege o endpoint `/publish`):
   ```bash
   npx wrangler secret put PUBLISH_SECRET
   ```
5. Se a URL gerada pela Cloudflare for diferente de `premiere-hub-updates.gabrieltuliobr.workers.dev`, atualize as duas URLs em `PremiereHub/version.json`:
   - `updateWsUrl`: `"wss://<sua-url>/ws"`
   - `updateWorkerHttpUrl`: `"https://<sua-url>/latest.json"`

## Parte 2 — Ligar o Publicador Automático no GitHub

1. Crie o repositório `premiere-hub` na sua conta `gabrieltulioBR` e suba todos os arquivos desta pasta.
2. No repositório do GitHub, vá em **Settings → Secrets and variables → Actions → New repository secret** e adicione:
   - `CF_WORKER_URL`: `https://premiere-hub-updates.<seu-subdominio>.workers.dev`
   - `PUBLISH_SECRET`: a mesma senha que você cadastrou no passo 4 da Cloudflare.
3. Em **Settings → Pages**, escolha **Source: GitHub Actions** (para ativar o fallback `latest.json`).

## Parte 3 — Como lançar uma atualização nova para todo mundo

Sempre que você terminar uma versão nova (ex: `v0.9.1` ou `v1.0.0`):
```bash
git add .
git commit -m "Release v0.9.1"
git tag v0.9.1
git push origin main --tags
```

O **GitHub Actions** faz todo o resto sozinho:
1. Empacota o `.zip` e calcula o hash `SHA-256`.
2. Publica no **GitHub Releases**.
3. Atualiza o `latest.json` no **GitHub Pages** (fallback).
4. Avisa o **Cloudflare Worker**, que dispara o **WebSocket ao vivo** para todo mundo que estiver com o Premiere Hub aberto!

## Situação na estabilização sobre v1.1.5

O guia acima registra o processo histórico. Antes de autorizar uma publicação, valide a tag contra version.json e o manifesto CEP, confira as permissões por job e revise SECURITY_AUDIT.md. A instalação automática no painel permanece suspensa até que a cadeia assinada e a instalação de ZIP estejam homologadas. Nenhum segredo ou configuração remota foi alterado nesta fase.
