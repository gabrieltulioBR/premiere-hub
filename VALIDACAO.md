# Protocolo de homologação

Use um projeto novo com mídia sintética e uma sequência descartável. Registre versão do Premiere, CEP, FPS, resultado e diferença entre antes e depois.

1. Instale e abra o painel sem .debug. Verifique inicialização, shutdown, miniaturas, responsividade e importação no bin.
2. Ponha mídia em A1 e A2. Rode o Nivelador com e sem trilha livre. Compare material, duração, pico e LUFS. Verifique mudança da sequência durante processamento.
3. Compare original e cópia no Auto-Cut. Passe por trilhas bloqueadas, clipes vinculados, gaps, vídeo vertical, 23.976/29.97/60 fps, velocidade, proxies e aninhadas. Pare se o Premiere não identificar a cópia.
4. Teste SRT, MOV alfa e MOGRT com trilhas vazias e ocupadas. Exercite Auto-Zoom e Ease com keyframes pré-existentes.
5. Teste capítulos, Paste Hub e Packs. Verifique cancelamento Web MP4 durante download e conversão, e verifique que os processos terminam.
6. Valide ocultação de URLs, teclas e mensagens de erro. Registre regressões com artefatos sintéticos.

O projeto descartável, a mídia sintética e a situação de cada ferramenta estão em HOST_TEST_REPORT.md.
