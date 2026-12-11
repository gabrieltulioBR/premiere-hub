# Arquitetura

| Camada | Entrada | Responsabilidade |
| --- | --- | --- |
| Painel CEP | `PremiereHub/index.html` + `js/app.js` | Interface, arquivos locais, downloads Web MP4 e transporte para a Engine |
| Bridge Adobe | `js/CSInterface.js` + `jsx/premiere.jsx` | Chamada evalScript, importação, timeline, marcadores e parâmetros |
| Engine externa | `engine/server.js` | HTTP em 127.0.0.1:47821, índice, miniaturas, jobs FFmpeg e Whisper |
| Segurança local | `engine/local-access.js` | Bearer local, Host, Origin, métodos e leitura limitada de JSON |
| Atualizações | `engine/release-metadata.js`, Worker e workflow | Validação Ed25519 de metadados, consultas de versão e anúncios |
| Worker | `cloudflare-worker/src/index.ts` | Durable Object SQLite, armazenamento, WebSocket remoto e publicação |
| Instalação local | `INSTALL.ps1` | Cópia em staging, preservação de dados, troca de diretórios e backup |

`.debug` registra a porta CEP 8092 em desenvolvimento. O CEP usa o Node embarcado em contexto misto para IPC local, IPC Adobe e chamadas de sistema. A Engine roda em processo externo e requer Node 22+. O WebSocket termina no Cloudflare Worker. A Engine local expõe HTTP.

O usuário salva preferências e cache em `%USERPROFILE%\.premiere-hub`. A Engine usa `scratch` nessa pasta. O instalador preserva `bin`, `presets` e o template .prproj do destino. Bibliotecas, processamento e integração Adobe mantêm entradas existentes.

Referências: [Adobe CEP 12](https://github.com/Adobe-CEP/CEP-Resources/blob/master/CEP_12.x/Documentation/CEP%2012%20HTML%20Extension%20Cookbook.md), [API HTTP do Node](https://nodejs.org/api/http.html), [filtros FFmpeg](https://ffmpeg.org/ffmpeg-filters.html), [scripting do Premiere](https://ppro-scripting.docsforadobe.dev/sequence/sequence/).

A suíte local de pacotes usa Python para conferir o ZIP em staging isolado e Node para a assinatura de teste. O módulo fica fora do bundle CEP.
