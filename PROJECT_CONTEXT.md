# Contexto do projeto

A branch de trabalho parte de `900e471`, commit marcado `v1.1.5` e coincidente com `main` e a referência local de `origin/main` na inspeção. O histórico contém nove commits e cinco tags de versão. A árvore rastreada estava limpa. `$GITHUB_OUTPUT` é um resíduo rastreado e a entrada `-p` apareceu vazia na inspeção. Ambos foram preservados.

O painel foi construído com HTML, CSS inline e JavaScript, tem dez ferramentas e chama ExtendScript no Premiere. A Engine usa módulos nativos do Node. O Worker é um serviço TypeScript separado para anúncios e metadados. O CSS, os ícones e a navegação existentes são a referência visual.

O registro estático `docs/latest.json` na base anunciava 1.1.5 com URL de 0.9.1 e hash vazio. Manifesto CEP e version.json registravam 1.1.5, enquanto o instalador e o healthcheck ainda exibiam 1.1.1. Produção não foi consultada por credenciais nem sofreu alterações.

O checkpoint local da estabilização é 1a81485. Para a instalação no perfil atual e a retomada da homologação, veja HANDOFF.md.
