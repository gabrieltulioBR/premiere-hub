# Handoff

A branch `stabilization/phase-1` parte de v1.1.5 / 900e471. Alterações locais preparadas sem commit ou envio. A primeira parte cobre o perímetro HTTP, segurança da timeline, cancelamento, cópia local da extensão e verificação de dependências do Worker.

Arquivos centrais alterados: Engine, painel, JSX, HTML, instaladores antigos, central de desenvolvimento e workflow de release. Módulos novos: local-access.js e release-metadata.js. Rotinas novas: SETUP, DOCTOR, INSTALL, START_ENGINE, STOP_ENGINE, TEST, scripts/check-version.js e tests/stabilization.test.js. Os documentos de continuidade detalham módulos, riscos e resultados. Use `git status --short` para a lista de trabalho.

Premiere 25.6.3 detectado. O diretório 2026 contém AdobeGrowthSDK.dll e não apresentou o executável esperado. O host não foi aberto para homologação. CPU AMD Ryzen 7 7735HS, 16 threads disponíveis, aproximadamente 7,2 GiB de RAM total e 31 GiB livres no volume do checkout. WMI bloqueado, sem confirmação do adaptador ativo.

Ponto de retomada: execução de VALIDACAO.md no Premiere e desenho do fluxo de assinatura, pacote e rollback remoto. Revisar concorrência do Web MP4 e do cache, sincronismo de cortes e exportações, além de inventário das licenças binárias. Consulte SECURITY_AUDIT.md e TEST_REPORT.md.

As três URLs públicas de Release, GitHub Pages e health do Worker não estavam acessíveis pela ferramenta de consulta. O estado de produção continua sem confirmação independente.

## Fase 1.1

Checkpoint local 1a81485 criado após reconfirmar 11/11. A extensão desse checkpoint está instalada no perfil real, com backup em `%APPDATA%/Adobe/CEP/PremiereHub-installations/backup-897934e4177a421a8b142c702a7a9a61`. A Engine respondeu via bearer. O Premiere 25.6.3 abriu o projeto descartável. A etapa pendente é abrir o painel e observar a porta 8092. Consulte HOST_TEST_REPORT.md antes de usar a timeline.

O checkout posterior ao checkpoint contém o ajuste da grade de frames em premiere.jsx, diagnóstico de versões, staging ZIP exclusivamente local, nova cobertura Node/Python e os três relatórios. A suíte ampliada passou. O atualizador remoto segue suspenso. Nenhuma alteração de infraestrutura foi publicada.

A nova Engine corrige a antecipação de legenda em silêncio digital inicial. O ensaio isolado com Whisper e MOV está em HOST_TEST_REPORT.md. O instalador teve sua transação de troca extraída em função para o teste de rollback.

## Ponto atual — candidata local 1.1.6

A branch continua em `stabilization/phase-1`, com checkpoint histórico `1a81485` e alterações posteriores no checkout. A tag de referência do incremental é v1.1.5. O perfil CEP já recebeu o incremental de `dist/1.1.6/`. O health autenticado confirmou painel 1.1.6, Engine 2.9.5 e PID 19640 na verificação. O backup imediatamente anterior é `%APPDATA%\Adobe\CEP\PremiereHub-installations\backup-d1053993e36f476f818ac226ab4cbe9a`. A comparação pós-instalação encontrou os mesmos SHA-256 para os 42 arquivos de bin/. O diretório de presets do backup estava vazio.

Os dois pacotes, o manifesto update.json, o inventário changes.json, SHA256SUMS.txt e o changelog estão em `dist/1.1.6/`. O delta contém três adições, seis modificações e zero remoções. A composição e a instalação estão implementadas em scripts/package_release.py, INSTALL.ps1 e premiere-hub-dev.ps1. A suíte de distribuição está em tests/distribution_test.py. Consulte DEVELOPMENT.md para reproduzir e INSTALLATION.md para aplicar ou restaurar o ZIP fora do checkout.

Em cada demanda, revise o diff, implemente a mudança no fonte, teste, atualize o versionamento quando autorizado, gere ambos os pacotes e valide a instalação verificada no projeto descartável. Registre aqui o pacote instalado e os limites da homologação. A publicação remota e a configuração de chaves de produção continuam pendentes de autorização.

O Premiere 25.6.3 abriu o painel da candidata em PH-Homologacao_2.prproj. Navegação nas dez abas e indicador autenticado da Engine passaram no host. O ensaio posterior de timeline aguarda o painel na porta 8092. O comando de retomada e os critérios de validação estão em HOST_TEST_REPORT.md.

## Encerramento do checkpoint e próxima versão

A 1.1.6 é uma **candidata local com homologação parcial**. O changelog incluído nos ZIPs registra a navegação e a comunicação observadas no host. O manifesto local em `docs/latest.json` identifica os dois ZIPs finais por SHA-256. Os pacotes gerados ficam em `dist/1.1.6/`, fora do Git.

Na comparação com os pacotes usados na homologação, a única entrada alterada em cada ZIP foi CHANGELOG.md. O completo contém 24 arquivos do painel e seis de distribuição. O incremental contém nove arquivos do painel e os mesmos seis de distribuição. A conferência do inventário e a varredura do conteúdo não identificaram credenciais, caches, dependências de desenvolvimento nem dados do perfil. Os hashes finais estão em `dist/1.1.6/SHA256SUMS.txt`.

Continue na branch atual e retome primeiro o ensaio da timeline descrito em ROADMAP.md. O checkpoint `8dbd64716bf22e83ca964f87a4beaca82e03bd45` foi validado como referência da candidata local 1.1.6, cuja homologação permanece parcial. A tag Git anotada `v1.1.6` foi criada localmente e aponta para esse commit (`git rev-parse --verify 'refs/tags/v1.1.6^{commit}'`). Mantenha-a apenas local: enviar a tag aciona o workflow de publicação. Quando o incremento para 1.1.7 for autorizado, use esse checkpoint como origem.

Para preparar a versão, abra `.\premiere-hub-dev.ps1`, escolha a opção 5, informe 1.1.7 e revise as notas, o manifesto CEP e `updateFrom`. Execute na raiz do repositório os comandos abaixo.

```powershell
python scripts/package_release.py
python scripts/package_release.py --verify
.\TEST.ps1 -Worker -Distribution
```

O primeiro comando gera juntos o completo e o incremental em `dist/1.1.7/` após o incremento. O segundo compara cada artefato com uma nova construção. O terceiro verifica a aplicação dos pacotes e a restauração em destino descartável.
