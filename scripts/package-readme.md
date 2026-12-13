# Premiere Hub no Windows

**Migração de 1.1.5 e 1.1.6** — Use o ZIP completo `premiere-hub-v1.1.7.zip` da [Release no GitHub](https://github.com/gabrieltulioBR/premiere-hub/releases/tag/v1.1.7). Confira o SHA-256 em `SHA256SUMS.txt`. As versões anteriores não verificam a nova assinatura. Não use o botão Atualizar dessas versões para a primeira migração.

Extraia todo o ZIP em uma pasta nova. Feche o Premiere Pro e encerre a Engine do Hub antes de executar instalar-tudo.bat. O instalador usa PowerShell 5.1 e configura o painel de desenvolvimento CEP 12 no perfil atual. O Node da Engine e as ferramentas de mídia são dependências externas. Uma instalação existente conserva binários, modelos, presets e bibliotecas.

O ZIP incremental requer a versão indicada em package.json no destino. Ambos os pacotes conferem os arquivos do painel, preparam uma cópia local e conservam a instalação anterior em Adobe/CEP/PremiereHub-installations no perfil AppData/Roaming. O instalador informa o caminho exato.

Para restaurar, feche o Premiere e a Engine e execute no PowerShell a partir da pasta extraída:

    .\INSTALL.ps1 -RestoreBackup backup-IDENTIFICADOR

Use o nome do diretório de backup exibido pelo instalador. A instalação substituída durante a restauração também fica guardada. Para iniciar, abra Janela → Extensões → Premiere Hub. A homologação da timeline é parcial. Valide operações de edição em uma cópia do projeto.
