# Próximas etapas

1. Homologar em Premiere 25.6.3 com projeto descartável. Começar pelo Nivelador em A2 livre, Auto-Cut em cópia, legenda MOV/MOGRT e importação no fim da timeline.
2. Completar instalação remota com chave de publicação autorizada, proteção contra rollback e manifesto assinado no CI. Implementar ZIP validado em staging, limites de tamanho e teste de falhas de extração e troca. Homologar antes de reabilitar.
3. Tornar o plano do Auto-Cut inspecionável antes da confirmação. Testar timebase, gap, velocidade, proxies, multicam e sequências aninhadas.
4. Medir desempenho de cache, indexação e painel em bibliotecas grandes. Modularizar o painel de forma gradual.
5. Para Silero VAD com ONNX Runtime, comparar precisão em voz PT-BR, ruído, música, respirações, consumo e latência em CPU. Manter silencedetect até resultados comparáveis. [Silero VAD](https://github.com/snakers4/silero-vad)
