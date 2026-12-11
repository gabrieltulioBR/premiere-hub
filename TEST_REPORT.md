# Resultados da Fase 1

| Verificação | Resultado |
| --- | --- |
| Sintaxe JavaScript, análise sintática JSX e consistência de versões | Aprovadas por TEST.ps1 no Node externo |
| Engine HTTP real e FFmpeg sintético | Aprovados: health e versões, autenticação, ausência de CORS, JSON inválido/grande, bloqueio de instalação automática, detecção de silêncio e cancelamento |
| Assinatura do manifesto | Aprovada com chave Ed25519 efêmera. Digest ou URL alterados e chave ausente foram rejeitados |
| Nivelador em mock CEP | Aprovado: trilhas ocupadas/bloqueadas não modificadas; inserção em A2 vazia verificada |
| Instalação e reinstalação local em raiz CEP descartável | Aprovadas: versão, módulos, preset preservado, backup criado e .debug ausente por padrão |
| npm ci, npm ls, npm audit e typecheck | Aprovados. npm outdated indicou duas atualizações principais |
| Primeiro npm ci dentro do sandbox | Reprovado por EACCES na rede, recuperado com execução autorizada |
| Execução do yt-dlp | Bloqueada por acesso negado |
| Worker em runtime, UI dentro do CEP, Premiere, mídias/Whisper reais | Não executados |
| Rollback após falha induzida, ZIP malformado, precisão de áudio pós-normalização | Não executados |

Nenhum projeto real do Premiere foi usado. Compilação externa de JSX cobre sintaxe, e o mock cobre somente os cenários explicitados.

Testes adicionais aprovados no Windows: controle da Engine em pasta descartável com duas inicializações e dois encerramentos, validação de Host e Origin, e duas execuções do Nivelador com seno sintético. Cada execução gerou um WAV diferente, preservou o arquivo anterior e a medição reportada do segundo WAV ficou a até 1,5 LU do alvo de -16 LUFS. O primeiro ciclo de controle reportou timeout ao encerrar uma Engine já parada. O script passou a detectar a ausência de listener e o ciclo repetido foi aprovado.

A suíte final inclui re-render de legenda editada com SRT e MOV qtrle ARGB inspecionado pelo FFprobe. O teste cobre arquivo sintético e o formato de pixel com canal alfa. A interpretação do canal alfa pelo Premiere fica para homologação.
