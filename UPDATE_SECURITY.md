# Segurança do atualizador

## Assinatura de metadados

O manifesto público contém `version`, URL canônica do ZIP completo, SHA-256, notas, recursos, data e assinatura Ed25519. A assinatura cobre a codificação UTF-8 do array JSON:

```json
["premiere-hub-release-v2", "VERSÃO", "URL_CANÔNICA", "SHA256_HEXADECIMAL_MINÚSCULO", "NOTAS", ["RECURSOS"], "DATA_ISO"]
```

O cliente verifica a assinatura com `updatePublicKey` do pacote instalado. Isso autentica também changelog, lista de recursos e data, além da versão, URL e hash. O Worker exige checksum, formato v2 e campo de assinatura sintaticamente válido, mas não guarda a chave privada. O checksum é novamente conferido no download.

## Chaves

Chaves de teste são criadas em memória nos testes. O utilitário `scripts/generate_update_key.js` pode gerar um par local em diretório fora do repositório e restringe ACL. A chave pública só entra no `version.json` mediante autorização. A privada vai ao GitHub Actions Secrets como `UPDATE_SIGNING_PRIVATE_KEY`; não é incluída em releases. `PUBLISH_SECRET` continua sendo credencial distinta para autenticar o Worker.

A versão 1.1.7 inclui a chave pública de produção. Os testes confirmam que a Engine configurada recusa uma solicitação sem assinatura com HTTP 400. Sem chave pública, a aplicação permanece indisponível com HTTP 503. O manifesto assinado é conferido tanto na criação como antes da notificação ao Worker.

## Aplicação e rollback

Antes de reabilitar instalação remota, completar e homologar o caminho de download limitado, URL/redirect allowlist, validação de ZIP e caminhos, hash, staging, instalação transacional, backup e rollback. Reusar `INSTALL.ps1`, que já implementa staging e restauração em falha, em vez do copiador antigo da Engine 1.1.5. A Engine e o painel devem exigir confirmação explícita do usuário e nunca aceitar URL ou hash livre.

O botão Atualizar pode consultar e apresentar apenas uma versão assinada. Não deve habilitar o botão de instalação até a chave pública e o instalador estarem presentes e homologados. Qualquer erro de assinatura, versão, origem, checksum ou pacote interrompe a operação e preserva a instalação anterior.

## Migração

Uma cópia isolada da Engine 1.1.5 instalou tecnicamente o ZIP completo 1.1.7 ao receber os campos legados `version`, `zipUrl` e `sha256`: preservou arquivos sentinela em `bin/`, `presets/` e `%USERPROFILE%\.premiere-hub`, encerrou a Engine anterior e iniciou a nova. A assinatura enviada no mesmo manifesto foi ignorada pela Engine antiga. O teste comprova compatibilidade técnica, não autenticidade ou segurança criptográfica; o caminho legado também não oferece rollback transacional.

Clientes 1.1.5 entendem o formato antigo de `latest.json` e mensagens `latest`/`update_available`, mas ignoram Ed25519 e não têm o atual instalador transacional. Eles podem mostrar o banner legado e o botão antigo continua capaz de iniciar uma instalação sem validar a assinatura; manter compatibilidade do protocolo não permite bloquear esse botão localmente. Durante a migração, oriente os usuários a não usar o botão legado. A primeira migração é manual: baixar o ZIP completo da Release autorizada, conferir o SHA-256 publicado por um canal confiável e executar `INSTALL.ps1` com o Premiere fechado, preservando o backup. Após instalar uma versão com a chave pública confiável, atualizações futuras podem exigir Ed25519.

O Worker atual não identifica de forma confiável a versão de cada socket para aplicar regras diferentes. Portanto, esta candidata não promete bloqueio técnico do atualizador 1.1.5. A comunicação da migração precisa acompanhar a publicação. Uma política de atualização por versão de cliente exigiria desenhar e homologar uma extensão do handshake antes de qualquer deploy do Worker.

A Engine da v1.1.6 foi exercitada em ambiente isolado: descobriu metadados v1.1.7 como não autenticados e recusou a aplicação com HTTP 503, mantendo a versão instalada. A comunicação da migração deve aparecer no changelog e no campo `notes`, que clientes antigos já exibem no modal; um anúncio `/announce` pode reforçar a orientação aos painéis conectados. Fallbacks Pages e Releases preservam a leitura dos campos legados, mas não elevam a confiança criptográfica dos clientes antigos.
