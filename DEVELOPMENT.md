# Desenvolvimento

`.\SETUP.ps1 -Worker` instala dependências do Worker pelo lockfile com scripts de lifecycle desabilitados. `.\TEST.ps1 -Worker` verifica Engine, JSX, versões e TypeScript. A Engine e o painel não possuem pacote npm.

`.\START_ENGINE.ps1` usa a Engine do checkout. `.\START_ENGINE.ps1 -Installed` usa a extensão instalada. `.\STOP_ENGINE.ps1` solicita encerramento autenticado. Para execução isolada configure `PREMIERE_HUB_PORT` e `PREMIERE_HUB_DATA_DIR` no PowerShell antes de iniciar. O painel distribuído sempre usa o perfil e a porta padrão.

`PremiereHub/version.json` é a fonte de verdade da extensão e Engine. O manifesto XML deriva a versão da extensão. O Worker possui ciclo de versão independente. `docs/latest.json` é um artefato histórico no checkout e é regenerado pelo workflow de release. Alterações de release exigem autorização.

Guarde chaves privadas fora do checkout. Ed25519 usa a representação UTF-8 do array JSON definido em release-metadata.js. A chave pública será distribuída como updatePublicKey no manifesto local quando houver aprovação. O fato de um manifesto passar na verificação não habilita a instalação nesta fase.
