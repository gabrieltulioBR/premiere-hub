# Homologação no Premiere Pro 25.6.3

**Ensaio inicial em 1.1.5.** O Premiere abriu a cópia descartável do template Standard em português. O processo respondeu e o título da janela apontou para PH-Homologacao.prproj. Naquele ensaio a porta 8092 recusou a conexão. Os resultados da candidata 1.1.6 constam ao fim deste relatório.

| Ferramenta | Estado | Evidência e limite |
| --- | --- | --- |
| Biblioteca de Packs | Não testada | Pendente busca, preview, favoritos e importação pelo painel |
| Paste Hub | Não testada | Pendente clipboard no host e histórico |
| Web MP4 | Aprovada em teste automatizado | yt-dlp 2026.11.23 baixou 614,43 KiB, FFmpeg converteu e FFprobe identificou H.264 e AAC. Importação e cancelamento pelo painel pendentes |
| Legendas IA Offline | Aprovada em teste automatizado | Whisper instalado transcreveu a voz PT-BR e gerou quatro entradas SRT. MOV ARGB coberto pela suíte. Composição alfa, MOGRT e sincronismo visual pendentes |
| Auto-Cut | Aprovada em teste automatizado | FFmpeg detectou silêncio e o cancelamento passou. Cálculo dos frames coberto em simulação. Cortes QE, sincronismo e original preservado no host pendentes |
| Auto-Zoom | Não testada | Pendente animação de Transformar na timeline |
| Capítulos YouTube | Aprovada em teste automatizado | Rota instalada processou áudio curto e exportou a linha de introdução a 00:00. Segmentação temática longa e marcadores pendentes |
| Hub Ease Studio | Não testada | Pendente interpolação e inspeção de keyframes existentes |
| Nivelador Hub | Aprovada em teste automatizado | Dois WAVs medidos independentemente; recusa de trilhas ocupadas e bloqueadas coberta em simulação. Inserção e sincronismo no host pendentes |
| Engine Hub | Aprovada em teste automatizado | Health autenticado da instalação respondeu com 1.1.5/2.9.5. Comunicação iniciada no painel pendente |

## Retomada no host

1. Na janela de PH-Homologacao.prproj, escolha **Janela → Extensões → Premiere Hub**. Mantenha o painel aberto para a consulta da porta 8092.
2. No projeto descartável, importe `tests/.scratch-host-ptbr/Sequencia-PTBR.mp4`. No bin, clique com o botão direito no clipe e escolha **Nova sequência a partir do clipe**. A mídia tem vídeo 640×360 a 30000/1001 fps, fala sintética e silêncio.
3. Use a matriz de VALIDACAO.md. Para validar alfa, coloque o MOV sobre fundo colorido e inspecione pixels fora do texto e os limites das legendas. No Nivelador, registre a ocupação e o bloqueio de cada faixa antes e depois. No Auto-Cut, compare IDs da original e da cópia, limites em frames e sincronismo no início e no fim.
4. Confirme a versão do pacote instalado em HANDOFF.md antes de repetir a matriz.

## Evidência de transcrição real

A fala de referência foi “Hoje vamos editar um vídeo. A primeira cena mostra o mar. Depois vamos ajustar o volume da música.” O SRT preservou as palavras e separou “música” na última entrada. Inícios em 0,000, 2,000, 4,000 e 5,469 s; término em 5,960 s. A qualidade com voz humana e as fronteiras palavra a palavra aguardam referência anotada. Os arquivos de trabalho ficam em `tests/.scratch-host-ptbr`, fora do Git.

A mídia com silêncio inicial revelou uma legenda visível no frame zero. A Engine do checkout agora passa ao Whisper o deslocamento do prefixo digitalmente silencioso do PCM. Na mesma mídia e com o mesmo modelo, o início do SRT passou de 0,000 s para 0,940 s. Na renderização isolada corrigida, FFmpeg alphaextract retornou zero em todos os pixels no primeiro frame e 12.518 pixels de alfa não nulo a 2,5 s. O MOV corrigido está em tests/.scratch-host-ptbr/verificado-2416. A instalação aberta no host ainda utiliza o checkpoint.

Para o mesmo MP4, silencedetect com limiar −38 dB, duração mínima 0,5 s e margem 0,12 s gerou os intervalos 0,120–0,880 s e 7,104–8,874 s. Estes são os limites de referência para conferir a cópia no host.

## Candidata 1.1.6 instalada a partir do incremental

**Aprovado no Premiere real para navegação e conexão.** A porta 8092 expôs o alvo `Premiere Hub`. O teste `node tests/host-panel-smoke.js` conferiu o caminho descartável antes de acionar os botões do painel via depurador. ExtendScript identificou Premiere 25.6.3, projeto `PH-Homologacao_2.prproj` e sequência `UHD 4K 23.98` em 3840×2160. O indicador do painel mostrou `Engine ON`. Cada um dos dez botões ativou o painel ou subpainel correspondente. O ensaio restaurou a aba inicial ao terminar.

**Bloqueado na execução seguinte.** A conexão ao depurador deixou de aceitar o ensaio de timeline. A janela do projeto descartável continuava aberta, com a Engine na porta 47821. O canal de automação de janelas retornou erro 2. Para retomar, mantenha **Janela → Extensões → Premiere Hub** aberto apenas no projeto descartável e execute `node tests/host-panel-smoke.js --timeline`. O ensaio cria uma sequência nova com a fixture Sequencia-PTBR.mp4 e mede os cortes na cópia, a preservação da original, os marcadores, a trilha SRT e o WAV nivelado. O resultado funcional de cada ferramenta permanece limitado às evidências da matriz acima.
