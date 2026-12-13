## v1.1.7 — Premiere Hub com Engine 2.9.5

**Para atualizar da 1.1.5 ou 1.1.6**, baixe o ZIP completo [premiere-hub-v1.1.7.zip](https://github.com/gabrieltulioBR/premiere-hub/releases/download/v1.1.7/premiere-hub-v1.1.7.zip). Confira o SHA-256 em `SHA256SUMS.txt`, feche o Premiere e a Engine, extraia o ZIP em uma pasta nova e execute `instalar-tudo.bat`. O botão Atualizar antigo não verifica a nova assinatura. O instalador preserva a instalação anterior para restauração.

**Homologação parcial da timeline.** Valide as operações de edição em uma cópia do projeto.

- Auto-Cut: revisão interativa dos cortes detectados, com seleção por intervalo, limites editáveis, atualização da waveform e estimativa da duração final antes de aplicar.
- Splash animada restaurada: reprodução até o fim com botão Pular e limite de segurança de 12 segundos.
- Instalador solicita shutdown autenticado da Engine instalada somente após confirmar PID, executável e caminho da extensão; não encerra processos desconhecidos.
- Auto-Cut permite escolher a trilha para análise e recalcular cortes sem repetir a mixagem. Ao trocar de trilha, o painel descarta a prévia anterior.
- Auto-Zoom prevê os intervalos de movimento e a escala de cada zoom. O painel verifica o plano antes da aplicação.
- Capítulos permite ajustar títulos e horários antes de criar marcadores.
- Auto-Cut gera waveform real do WAV de análise na Engine e destaca os intervalos propostos, com no máximo 800 bins.
- Legendas IA: editor altera início/fim de segmentos e oferece busca/substituição literal sem retranscrever; horários fora de ordem ou inválidos são recusados.
- Legendas IA: divisão manual exige horário escolhido pelo usuário e união combina segmentos adjacentes sem criar timestamps por palavra.
- A Engine inclui perfis econômico, equilibrado e desempenho, com fila de até três tarefas pendentes e cancelamento antes da execução.
- Central DEV organizada por desenvolvimento, GitHub e Cloudflare, com commits explícitos, tags imutáveis e publicação confirmada sem force push.
- Publicação automática por GitHub Actions preservada; metadados do Worker e GitHub Pages exigem SHA-256 e assinatura Ed25519 válida.
- Diagnóstico independente de Engine local, health do Cloudflare e conexão WebSocket com heartbeat/reconexão.
- Worker mantém o protocolo original e preserva assinatura v2; fechamento duplicado de sockets corrigido após teste Wrangler isolado.
- A Engine exige assinatura Ed25519 confiável, versão superior e SHA-256 válido para instalar futuras atualizações pelo painel.

## v1.1.6 — candidata local com homologação parcial

- Engine autenticada em loopback e operações de mídia com cancelamento.
- Auto-Cut em cópia, cortes alinhados à grade de frames e inserção do Nivelador em trilha livre.
- Legendas PT-BR com compensação de silêncio digital inicial.
- Pacotes completo e incremental com verificação de integridade, backup e rollback.
- No Premiere Pro 25.6.3, o painel instalado pelo incremental abriu as dez abas e mostrou a Engine 2.9.5 conectada no projeto descartável.
- A porta CEP ficou indisponível antes do ensaio da timeline. Cortes na cópia e sincronismo, inserção do WAV, trilha de legendas e marcadores aguardam validação no host.

## v1.0.0 (10/12/2026 19:03)
Lancamento Premiere Hub v1.0.0: Auto-Zoom animado com efeito Transformar e Keyframes Bezier em todos os modos, Telas de Loading personalizadas por ferramenta, Camada de Compatibilidade universal com plugins CEP (Engine 2.8), Sub-abas organizadas e Capitulos YouTube com barras coloridas estendidas.


## Em desenvolvimento — estabilização sobre 1.1.5

- Instalação local com backup, autenticação da Engine e validação de versões.
- Proteções para trilhas ocupadas, Auto-Cut aplicado em cópia e preservação das âncoras do Ease.
- Testes locais de HTTP, FFmpeg sintético, assinatura e mock CEP.
- Aplicação automática remota suspensa até homologação da cadeia de atualização.

### Fase 1.1 local

Testes de staging offline e da grade do Auto-Cut, diagnóstico de ferramentas instaladas e medições da Engine em DEPENDENCY_STATUS.md e PERFORMANCE_REPORT.md.
