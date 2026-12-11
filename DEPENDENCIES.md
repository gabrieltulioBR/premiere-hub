# Dependências

- Worker instalado com `npm ci --ignore-scripts`: 82 pacotes adicionados, 83 auditados. `npm audit --json` retornou zero alertas. `npm ls --all --json` saiu com código 0.
- Lockfile v3 preservado. Tipos Cloudflare 4.20260702.1, TypeScript 5.9.3 e Wrangler 4.173.1. `npm outdated` indicou tipos Cloudflare 5.20261209.1 e TypeScript 7.0.2 fora da faixa solicitada. Migrações principais adiadas.
- `node-domexception@1.0.0` sinalizado como obsoleto pelo npm. É transitivo e o lockfile foi preservado.
- Engine e CEP usam módulos do Node e arquivos do próprio projeto. A Engine externa foi testada no Node 26.14.0, com mínimo de desenvolvimento 22. O panel depende do runtime CEP da Adobe.
- Git 2.56.1, npm 11.21.3, Python 3.15.2, FFmpeg e FFprobe 9.1 de gyan.dev via Scoop. yt-dlp aparece via WinGet e sua execução foi bloqueada no sandbox. Whisper, modelos, Deno e Ghidra não foram encontrados nos caminhos consultados. REA não foi necessário para o código-fonte.
- FFmpeg identifica a origem na versão e o caminho do yt-dlp identifica o pacote WinGet. Hashes e assinaturas dos binários instalados não foram comparados com upstream. Antes de distribuir binários, confirme licenças e origem de cada build, inclusive componentes do FFmpeg full.

O lockfile registra 139 dependências incluindo opcionais de plataforma. Licenças declaradas incluem MIT, Apache-2.0, LGPL-3.0-or-later, BSD-2-Clause, BSD-3-Clause, ISC, CC0-1.0 e 0BSD. Pacotes nativos opcionais também declaram licenças compostas. O inventário usa o metadado do lockfile e não equivale a revisão de cada licença ou binário.

Windows 11 Pro 26H2 (build 26300), PowerShell 5.1.26100.10068. As ferramentas globais foram mantidas. O Node reportou 16 threads lógicas e 7,2 GiB de RAM total. O volume do projeto tinha cerca de 31 GiB livres. O adaptador de vídeo não foi confirmado devido ao bloqueio de WMI.

## Homologação 1.1

O inventário do perfil real encontrou o Whisper e o modelo quantizado preservados em bin. Veja DEPENDENCY_STATUS.md para versões, digests e resultados.
