# Publicação do Premiere Hub

## Fluxo local

1. Desenvolva na branch atual e mantenha a extensão instalada separada do checkout.
2. Use a central DEV para diagnóstico, revisão Git, preparação da versão, testes e geração dos dois ZIPs.
3. Revise individualmente cada arquivo modificado, não rastreado e staged. Não use `git add .`.
4. Execute `python scripts/package_release.py --verify` e `.\TEST.ps1 -Worker -Distribution`.
5. Integre a alteração revisada em `main`, branch padrão de produção. Crie um commit local revisado e uma tag anotada nova apontando para esse commit; uma tag existente nunca é movida.
6. A opção Publicar verifica árvore limpa, branch, commit, tag, pacotes e configuração. Depois da confirmação textual, faz push normal da branch e da tag. Não há force push.

A opção 14 exige `main`, confere o repositório de destino e envia a branch e apenas a nova tag em uma operação atômica. A referência local `v1.1.6` não é publicada. Em um clone sem essa tag, o empacotamento e o teste de distribuição usam o mesmo commit ancestral `8dbd64716bf22e83ca964f87a4beaca82e03bd45`. Uma referência divergente interrompe o processo.

O push da tag aciona `.github/workflows/release.yml`. O workflow cria os ZIPs e checksums, gera metadados assinados, cria GitHub Release, notifica o Worker por `/publish` com `PUBLISH_SECRET` e publica `docs/latest.json` no GitHub Pages. A notificação WebSocket é feita pelo próprio Worker após receber o manifesto. A central pode consultar Actions, Releases e health.

O Worker compatível com assinaturas v2 foi atualizado antes da 1.1.7. Futuras alterações de código no Worker exigem autorização separada. Não envie manifesto de teste à produção. Após a Release, Pages recebe apenas o manifesto assinado e o aviso ao Worker usa o mesmo arquivo baixado da Release. Essas duas etapas podem ser repetidas separadamente em caso de falha.

Os arquivos internos de inventário e `update.json` indicam distribuição manual e mantêm `remoteInstall: false`. Somente o `latest.json` assinado da Release, conferido pela Engine, pode autorizar a atualização remota. A cópia de trabalho de `docs/latest.json` é gerada localmente e não é a fonte de produção.

## Configuração de assinatura

Produção exige `UPDATE_SIGNING_PRIVATE_KEY` nos GitHub Actions Secrets e a chave pública correspondente em `PremiereHub/version.json:updatePublicKey`. Os nomes exigidos pelo workflow são `UPDATE_SIGNING_PRIVATE_KEY`, `PUBLISH_SECRET` e `CF_WORKER_URL`; somente o primeiro é novo para a assinatura. A chave pública no manifesto não é secret. O script de publicação confere o par por uma assinatura de teste antes de escrever o manifesto. Não armazene a chave privada no checkout, artefatos, logs ou pacote. Não substitua os secrets já existentes.

O par de produção já foi configurado para a 1.1.7. Preserve-o nas próximas versões. O comando abaixo documenta a criação inicial e não deve ser repetido durante uma publicação normal.

```powershell
node scripts/generate_update_key.js "$env:USERPROFILE\.premiere-hub\release-signing"
```

O utilitário recusa diretório dentro do repositório, não sobrescreve arquivos e restringe ACL no Windows. Não execute para gerar uma chave de produção sem autorização. Para cadastrar a chave privada no GitHub, um administrador pode usar `Get-Content -Raw <caminho-da-chave-privada> | gh secret set UPDATE_SIGNING_PRIVATE_KEY --repo gabrieltulioBR/premiere-hub` em uma sessão autenticada. Nunca imprima o valor.

A assinatura mantém compatibilidade de esquema com o portfólio: `version`, `zipUrl`, `sha256`, `notes`, `features` e `publishedAt` continuam no topo do JSON. `signatureFormat` e `signature` são campos aditivos. Não é necessário alterar o repositório do portfólio.

Antes de uma configuração autorizada, confirme a identidade com `gh auth status` e confira apenas os nomes com `gh secret list --repo gabrieltulioBR/premiere-hub`. Guarde a chave privada em um cofre criptografado ou volume criptografado com acesso restrito. Mantenha um único backup recuperável dentro do mesmo controle de acesso; não deixe cópias em Downloads, no repositório ou em mídia sem criptografia. Após armazenar o secret, confirme que o nome `UPDATE_SIGNING_PRIVATE_KEY` aparece na lista, sem ler seu valor.

## Confirmação e verificação

A confirmação de publicação acontece na central imediatamente antes do push. A opção 14 só aceita `main`; o workflow também recusa tags cujo commit não esteja integrado em `main`. GitHub Actions cria a Release e atualiza Pages e Worker automaticamente, após o deploy separado do código Worker v2. Depois, use as opções Actions/Releases e Status Cloudflare para confirmar o resultado. O workflow falha se os secrets ou a chave pública de confiança estiverem ausentes ou não corresponderem.

Para usuários 1.1.5 e 1.1.6, o campo `notes` e o changelog da Release devem orientar a migração manual pelo ZIP completo e avisar para não usar o botão legado. Ambos os formatos de metadados mantêm os seis campos antigos para o portfólio e clientes que ainda os leem.

Enquanto `updatePublicKey` estiver vazio, não publique a tag: a cadeia intencionalmente falhará fechada. Configurar chaves, deploy do Worker e publicar são passos distintos e autorizados separadamente.
