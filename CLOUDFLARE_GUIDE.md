# Cloudflare Worker e comunicação do painel

## Rotas preservadas

| Rota | Uso |
| --- | --- |
| `GET /health` | Estado do Worker, versão armazenada e contagem instantânea de sockets ativos |
| `GET /latest.json` | Metadados da versão publicados no Durable Object |
| `POST /publish` | Grava metadados autenticados pelo bearer e transmite `update_available` |
| `POST /announce` | Transmite aviso administrativo aos painéis conectados |
| `GET /ws` | WebSocket; entrega `latest`, processa `hello` e heartbeat `ping`/`pong` |

`PUBLISH_SECRET` protege `/publish` e `/announce`. O segredo fica no Worker e nos GitHub Actions Secrets. A central solicita entrada protegida somente para ações administrativas manuais; nunca imprime ou grava o bearer.

## Por que `onlineClients` pode ser zero

O contador vem de `DurableObjectState.getWebSockets().length`; não mede Engines locais nem instalações. Cada painel aberto tenta WebSocket por meio de `PremiereHub/js/cloud-socket.js`, com `hello`, heartbeat a cada 25 segundos e reconexão com espera crescente. Ao fechar o painel, o socket é encerrado; se nenhum painel estiver aberto, zero é normal. `Engine ON` é apenas o health local autenticado em loopback.

Na consulta real durante a preparação da 1.1.7, `/health` retornou `onlineClients: 0` e `latestVersion: 1.1.5`. Uma conexão WebSocket transitória abriu e recebeu a mensagem `latest`; consultando health enquanto ela permanecia aberta, o contador mostrou `1`; depois do fechamento voltou a `0`. Portanto o Worker e o endpoint WebSocket responderam, e zero representa ausência de clientes persistentes naquele instante.

## Verificação segura

Com a data de compatibilidade de 2025, o Worker responde ao fechamento iniciado pelo cliente em `webSocketClose`. Confirme a mensagem `latest`, a resposta `pong` e o fechamento normal com código 1000. Consulte a [orientação do Cloudflare para WebSockets](https://developers.cloudflare.com/durable-objects/best-practices/rules-of-durable-objects/).

Na central, use Status + WebSocket. O teste abre um socket somente de leitura, recebe a versão e fecha a conexão; é esperado que o contador volte a zero. Para confirmar um painel real, deixe o plugin aberto e compare seu indicador Cloudflare com o health em uma segunda consulta. Uma contagem baixa ou zero não implica falha se não houver painéis abertos.

Deploy do Worker é separado de release de extensão. A central exige a confirmação `DEPLOY WORKER` antes de `wrangler deploy`; nenhuma configuração remota é alterada por diagnóstico.

## Preservação de assinatura v2

O código original v1.1.5 reconstrói `ReleaseInfo` sem os campos aditivos `signature` e `signatureFormat` na rota `/publish`; por isso esse código não pode armazenar nem retransmitir manifestos Ed25519 v2. A candidata local preserva os dois campos sem alterar nomes de binding, classe, namespace, singleton ou migração SQLite v1. O Worker foi testado localmente com persistência, `/latest.json`, `latest`, `update_available`, autenticação e heartbeat.

O deploy autorizado para a 1.1.7 preservou o Worker `premiere-hub-updates`, o binding `UPDATE_HUB` e a migração `v1`. O serviço e o WebSocket responderam com a versão 1.1.5 ainda armazenada antes da nova publicação. Confira a assinatura do próximo manifesto com `node scripts/verify-release-metadata.js <arquivo>`. Não publique manifesto de teste no Worker real.
