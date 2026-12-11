# Instalação no Windows

## Instalar a partir da distribuição

Para uma instalação nova, escolha `premiere-hub-v1.1.6.zip`. Para atualizar um painel 1.1.5, use `premiere-hub-update-v1.1.5-to-v1.1.6.zip`. Os dois instaladores funcionam fora do repositório com o Windows PowerShell 5.1.

1. Confira o hash do ZIP com `Get-FileHash -Algorithm SHA256 -LiteralPath .\nome-do-pacote.zip` e compare-o com o valor entregue pelo responsável pela candidata em SHA256SUMS.txt. Extraia o ZIP inteiro em uma pasta nova.
2. Feche o Premiere. No ambiente de desenvolvimento, use `.\STOP_ENGINE.ps1` para encerrar a Engine autenticada. Se existir uma Engine em execução numa máquina que só tem o pacote, reiniciar o Windows e executar o instalador antes de abrir o Premiere também libera a porta.
3. Execute `instalar-tudo.bat` na pasta extraída. Ele chama `INSTALL.ps1 -EnableCepDebug` e configura o perfil CEP 12 para o painel local. O destino é `%APPDATA%\Adobe\CEP\extensions\PremiereHub`. O incremental verifica a versão de origem no JSON e no manifesto CEP.
4. Guarde o nome do backup indicado no terminal. O instalador prepara o destino em staging, confere SHA-256 e troca os diretórios. Uma falha na troca ou na validação da extensão instalada aciona a recuperação. Apenas arquivos gerenciados explicitamente listados para remoção são excluídos da nova instalação.
5. Abra **Janela → Extensões → Premiere Hub**. O painel inicia a Engine externa quando necessário. A verificação local de integridade pressupõe que o ZIP e o checksum vieram de uma fonte confiável. A assinatura de distribuição remota aguarda homologação.

## Restaurar a instalação anterior

Feche o Premiere e a Engine. Na pasta extraída, execute o comando abaixo, substituindo o nome de exemplo pelo backup registrado na instalação.

```powershell
.\INSTALL.ps1 -RestoreBackup backup-IDENTIFICADOR
```

Os backups ficam em `%APPDATA%\Adobe\CEP\PremiereHub-installations`. A restauração guarda a instalação substituída em um novo backup e preserva os binários, presets e template atuais. O diretório externo `%USERPROFILE%\.premiere-hub` mantém os dados do usuário durante a instalação e a restauração. Reserve espaço para a cópia de staging, incluindo os modelos que já estiverem instalados.

## Preparação do ambiente de desenvolvimento

```powershell
.\DOCTOR.ps1
.\SETUP.ps1
.\TEST.ps1
```

Para investigar o host em uma instalação de desenvolvimento, `-EnableCefDebugger` inclui o arquivo .debug do checkout para a porta 8092. A distribuição da candidata é feita pelos ZIPs. A atualização preserva o .debug de uma instalação de homologação existente.

Abra o Premiere e use **Janela → Extensões → Premiere Hub**. O painel inicia a Engine quando necessário. Para controlar explicitamente, use `.\START_ENGINE.ps1 -Installed` e `.\STOP_ENGINE.ps1`.

Instale somente os pré-requisitos de que precisa. Node externo 22+ é necessário. FFmpeg/FFprobe servem para mídia, yt-dlp para Web MP4, e Whisper.cpp com modelo GGML multilíngue para transcrição. Esta fase não baixa ferramentas globais. A atualização automática está suspensa.

Na homologação 1.1 a cópia do checkpoint foi instalada com .\INSTALL.ps1 -EnableCepDebug -EnableCefDebugger. O diretório de backup e a comparação dos arquivos preservados estão registrados em HANDOFF.md e DEPENDENCY_STATUS.md.
