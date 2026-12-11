# Premiere Hub no Windows

Extraia todo o ZIP em uma pasta nova. Feche o Premiere Pro e encerre a Engine do Hub antes de executar instalar-tudo.bat. O instalador usa PowerShell 5.1 e configura o painel de desenvolvimento CEP 12 no perfil atual. O Node da Engine e as ferramentas de mídia são dependências externas. Uma instalação existente conserva binários, modelos, presets e bibliotecas.

O ZIP incremental requer a versão indicada em package.json no destino. Ambos os pacotes conferem os arquivos do painel, preparam uma cópia local e conservam a instalação anterior em Adobe/CEP/PremiereHub-installations no perfil AppData/Roaming. O instalador informa o caminho exato.

Para restaurar, feche o Premiere e a Engine e execute no PowerShell a partir da pasta extraída:

    .\INSTALL.ps1 -RestoreBackup backup-IDENTIFICADOR

Use o nome do diretório de backup exibido pelo instalador. A instalação substituída durante a restauração também fica guardada. Para iniciar, abra Janela → Extensões → Premiere Hub. A homologação da candidata continua em andamento.
