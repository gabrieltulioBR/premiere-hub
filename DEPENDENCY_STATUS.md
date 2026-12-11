# Dependências e ferramentas de homologação

| Componente | Resolução no Windows real | Verificação |
| --- | --- | --- |
| Whisper.cpp | %APPDATA%/Adobe/CEP/extensions/PremiereHub/bin/whisper-cli.exe | --help e execução da transcrição; versão ausente nos metadados. SHA-256 5D6DFED3346283B7DEDA6059540903C9FCFFB438BDB9691DBBEF8703215E74AB, idêntico ao backup |
| Modelo multilíngue | ggml-small-q5_1.bin, 190.085.487 bytes no mesmo bin | SHA-256 AE85E4A935D7A567BD102FE55AFC16BB595BDB618E11B2FC7591BC08120411BB, igual ao backup e ao OID LFS publicado por ggerganov/whisper.cpp |
| FFmpeg e FFprobe | CLI via Scoop 9.1; a Engine resolveu FFmpeg pelo link WinGet | Processamento, conversão e leitura de codecs executados |
| yt-dlp | WinGet, 2026.11.23 | Download real com Node como runtime JS. Deno dispensável para o caso testado |
| Node externo / npm | Program Files/nodejs, 26.14.0 e 11.21.3 | Engine autenticada e typecheck do Worker |
| Git / Python | Git 2.56.1 e Python 3.15.2 | Checkpoint local; testes ZIP e síntese de fixture |
| Adobe / CEP / JSX / QE | Premiere Pro 25.6.3 e extensão instalada no perfil CEP | Janela descartável confirmada; APIs JSX/QE em host aguardam abertura do painel |
| Playwright / Chrome | Pacote Python detectado; chrome.exe em Program Files/Google/Chrome/Application | Disponibilidade no disco. Conexão CEP DevTools 8092 recusada |
| REA / Ghidra / Context7 | Skills REA disponíveis; ghidraRun ausente no PATH; nenhum MCP Context7 identificado | Engenharia reversa dispensada para a investigação realizada |
| Controle de interface | Codex Computer Use e Node REPL | Pipe nativo indisponível; diagnóstico por processo e endpoints continuou |
| Síntese da fixture | eSpeak NG portátil por espeakng-loader no TEMP | Wheel Windows validado pelo SHA-256 do PyPI antes de usar. Voz pt-br sem instalação global |

A instalação conservou 42 arquivos das entradas bin, presets e template presentes no backup. Todos os arquivos comparados tiveram o mesmo SHA-256. O modelo preexistente evitou download de pesos. Conferir evolução com .\DOCTOR.ps1, que agora inclui resolução local, versões disponíveis e falhas de execução.
