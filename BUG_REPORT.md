# Registro de bugs

| Achado | Resultado |
| --- | --- |
| Sobrescrita do Nivelador, overlay e fallback do Auto-Zoom | Destinos restritos, teste mock do Nivelador |
| Auto-Cut modifica original e o threshold operava sobre áudio normalizado | Cópia obrigatória, FFmpeg silencedetect sobre o mix sem loudnorm. Timeline real pendente |
| Atualizador mostrava sucesso perto de 94% se perdesse conexão | Instalação suspensa e inferência de sucesso removida |
| Cancelar fechava apenas a tela | Cancelamento de jobs integrado. Web MP4 com progresso reportado pelo yt-dlp e encerramento do processo, teste de rede pendente |
| Engine podia sair sem erro por conflito de porta | Falha com status e registro estruturado |
| Engine e instalador exibiam números antigos | Leitura de versão central, validação de manifesto e teste |
| Inventário anunciava compatibilidade universal | Painel e Engine informam detecção, com compatibilidade sem teste |
| Ease removia keyframes intermediários implicitamente ao encontrar seis | Aplicação preserva as âncoras. Reset explícito pede confirmação |
| Splash retinha painel por cerca de dez segundos | Tempo de espera reduzido. Teste visual pendente |
