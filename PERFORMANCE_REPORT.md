# Desempenho local

Amostra única em Windows 11 com Ryzen 7 7735HS, 16 processadores lógicos, Radeon Graphics e 7,19 GiB de RAM física. Portas e perfil pertencem à instalação real do usuário. Os tempos dos jobs incluem envio, polling e retorno HTTP em loopback.

| Operação | Entrada | Resultado |
| --- | --- | --- |
| Engine instalada em repouso | Consulta de processo após health | Working set 56.233.984 bytes (53,6 MiB); CPU acumulada 0,203 s |
| Whisper PT | Seis segundos de fala sintética; modelo small quantizado | 5,15 s até conclusão |
| Capítulos | Mesma fala, execução separada | 4,61 s até TXT |
| Nivelador com limpeza | Voz mono | 0,65 s; WAV de 5,995 s; −16,00 LUFS e −1,85 dBTP |
| Nivelador clássico | MP4 com silêncio antes e depois da fala | 0,95 s; WAV de 8,995 s; −16,00 LUFS e −1,80 dBTP |
| Suíte no checkpoint | 11 testes Node | 11,34 s |
| Suíte ampliada, uma execução | 12 testes Node e 3 testes locais de pacote Python | 5,23 s e 0,10 s respectivamente |

LUFS integrado e true peak vieram de nova leitura do arquivo final com FFmpeg loudnorm=print_format=json. Nenhuma inferência de velocidade relativa entre as duas execuções da suíte. Faltam séries de arranque a frio, picos de RAM por processo, CPU durante render, carga do painel e sessões longas com caches grandes.

Uma inicialização isolada da Engine do checkout com os binários instalados levou 771 ms até a primeira resposta autenticada de health (inclui polling). Após os jobs no perfil instalado, a amostragem encontrou zero processos ffmpeg, whisper-cli ou yt-dlp e zero arquivos no scratch da Engine.
