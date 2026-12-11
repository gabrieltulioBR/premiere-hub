# Desenvolvimento

`.\SETUP.ps1 -Worker` instala dependências do Worker pelo lockfile com scripts de lifecycle desabilitados. `.\TEST.ps1 -Worker` verifica Engine, JSX, versões e TypeScript. A Engine e o painel não possuem pacote npm.

`.\START_ENGINE.ps1` usa a Engine do checkout. `.\START_ENGINE.ps1 -Installed` usa a extensão instalada. `.\STOP_ENGINE.ps1` solicita encerramento autenticado. Para execução isolada configure `PREMIERE_HUB_PORT` e `PREMIERE_HUB_DATA_DIR` no PowerShell antes de iniciar. O painel distribuído sempre usa o perfil e a porta padrão.

`PremiereHub/version.json` é a fonte de verdade da extensão e da Engine. O manifesto XML deriva a versão da extensão. A Engine e o Worker têm ciclos próprios. O empacotador sincroniza `docs/latest.json` como metadado local da candidata. O workflow da tag prepara os metadados públicos quando uma publicação for autorizada.

Guarde chaves privadas fora do checkout. Ed25519 usa a representação UTF-8 do array JSON definido em release-metadata.js. A chave pública será distribuída como updatePublicKey no manifesto local quando houver aprovação. O fato de um manifesto passar na verificação não habilita a instalação nesta fase.

A suíte ampliada usa Python 3.9+ para os testes locais de pacote. Execute .\TEST.ps1 -Worker. As fixtures de homologação na máquina ficam em tests/.scratch-host-ptbr.

## Da alteração aos dois ZIPs

1. Confira a branch e o diff, altere o fonte em `PremiereHub/` e execute os testes pertinentes. Registre as mudanças no changelog. A central `.\premiere-hub-dev.ps1` oferece diagnóstico, dependências de desenvolvimento, testes, auditoria npm e preparação da versão.
2. Quando houver autorização para incrementar, sincronize versão, notas, manifesto CEP e changelog. `updateFrom` deve identificar a versão da instalação de origem cuja tag Git está disponível localmente.
3. Execute os comandos abaixo. O primeiro produz os dois ZIPs juntos em `dist/<versão>/`. O segundo confere os bytes com uma nova construção. O terceiro instala os pacotes fora do repositório em uma raiz CEP descartável, testa recuperação e valida o Worker.

```powershell
python scripts/package_release.py
python scripts/package_release.py --verify
.\TEST.ps1 -Worker -Distribution
```

4. Use as opções 8 ou 9 da central para homologar o completo ou o incremental no perfil CEP. A opção 10 restaura um backup identificado, e a 11 mostra o changelog. Teste em projeto descartável e registre as evidências em HOST_TEST_REPORT.md e HANDOFF.md.

| Local | Conteúdo |
| --- | --- |
| `PremiereHub/` | Fontes CEP, Engine externa, JSX e recursos do painel |
| `scripts/`, `tests/`, `cloudflare-worker/` | Ferramentas, testes e projeto do Worker. As dependências npm ficam no projeto do Worker |
| `dist/<versão>/` | Completo, delta, update.json, changes.json, SHA256SUMS.txt e changelog da candidata |
| `%APPDATA%\Adobe\CEP\extensions\PremiereHub` | Extensão instalada a partir do ZIP, com dependências de runtime locais quando disponíveis |
| `%USERPROFILE%\.premiere-hub` | Estado persistente e autenticação local da Engine |
| `%APPDATA%\Adobe\CEP\PremiereHub-installations` | Staging e backups da extensão, fora da descoberta de painéis |

O inventário explícito seleciona os arquivos distribuídos. Revise-o ao acrescentar ou retirar um módulo do runtime. O delta contém só os arquivos do painel adicionados ou modificados e o instalador autônomo. O manifesto interno lista os hashes esperados do destino completo e as remoções autorizadas. Os documentos do repositório, testes, caches e ferramentas locais ficam fora dos ZIPs. A validação de integridade local é distinta da assinatura de produção, ainda pendente.
