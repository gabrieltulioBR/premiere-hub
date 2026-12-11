# Instalação no Windows

Para preparar e inspecionar o ambiente em PowerShell 5.1:

```powershell
.\DOCTOR.ps1
.\SETUP.ps1
.\TEST.ps1
```

Para instalar manualmente um checkout verificado no perfil atual, feche o Premiere e execute `.\INSTALL.ps1 -EnableCepDebug`. A opção habilita o modo de desenvolvimento CEP 12 em HKCU para carregar a extensão local sem assinatura CEP. Use `-EnableCefDebugger` apenas quando precisar do depurador na porta 8092. O instalador legado `instalar-tudo.bat` chama o mesmo instalador com modo CEP 12.

Abra o Premiere e use **Janela → Extensões → Premiere Hub**. O painel inicia a Engine quando necessário. Para controlar explicitamente, use `.\START_ENGINE.ps1 -Installed` e `.\STOP_ENGINE.ps1`.

A reinstalação mantém `bin/`, `presets/` e o template .prproj existente. Um backup fica em `PremiereHub-installations`, ao lado da raiz de extensões. Para restaurar, feche o Premiere e a Engine, mova a instalação atual para uma pasta separada e mova o backup escolhido para o caminho da extensão, validando a versão em version.json antes de abrir o Premiere.

Instale somente os pré-requisitos de que precisa. Node externo 22+ é necessário. FFmpeg/FFprobe servem para mídia, yt-dlp para Web MP4, e Whisper.cpp com modelo GGML multilíngue para transcrição. Esta fase não baixa ferramentas globais. A atualização automática está suspensa.
