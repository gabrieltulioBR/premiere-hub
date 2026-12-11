# Próximas etapas

1. Homologar em Premiere 25.6.3 com projeto descartável. Começar pelo Nivelador em A2 livre, Auto-Cut em cópia, legenda MOV/MOGRT e importação no fim da timeline.
2. Completar instalação remota com chave de publicação autorizada, proteção contra rollback e manifesto assinado no CI. Implementar ZIP validado em staging, limites de tamanho e teste de falhas de extração e troca. Homologar antes de reabilitar.
3. Tornar o plano do Auto-Cut inspecionável antes da confirmação. Testar timebase, gap, velocidade, proxies, multicam e sequências aninhadas.
4. Medir desempenho de cache, indexação e painel em bibliotecas grandes. Modularizar o painel de forma gradual.
5. Para Silero VAD com ONNX Runtime, comparar precisão em voz PT-BR, ruído, música, respirações, consumo e latência em CPU. Manter silencedetect até resultados comparáveis. [Silero VAD](https://github.com/snakers4/silero-vad)

Na fase 1.1, o primeiro teste real de Whisper, SRT, capítulos e dois perfis de nivelamento foi concluído na Engine instalada. Prosseguir com edição no projeto descartável e recuperação após interrupção abrupta. Ver HOST_TEST_REPORT.md.

## Retomada para 1.1.7

A 1.1.6 é uma candidata local com homologação parcial. A navegação nas dez abas e a conexão com a Engine passaram no Premiere 25.6.3. Abra apenas o projeto descartável, mantenha o painel ativo na porta 8092 e execute `node tests/host-panel-smoke.js --timeline`.

Registre os limites em frames dos cortes, a integridade da sequência original, o sincronismo A/V, a posição do WAV em trilha livre, a trilha SRT e os marcadores. Complete os ensaios manuais de trilhas ocupadas ou bloqueadas, alfa do MOV, MOGRT e keyframes. Registre reprovações e casos bloqueados por ferramenta em HOST_TEST_REPORT.md. Para preparar o incremental 1.1.6 → 1.1.7, confira a referência local v1.1.6 e siga os comandos do HANDOFF.md.
