# Auditoria de segurança

| Prioridade | Achado no código original | Tratamento e evidência |
| --- | --- | --- |
| Crítica | Nivelador e overlay caíam em trilha ocupada; Auto-Zoom podia usar trilha conflitante | Exigem trilha vazia/desbloqueada e recusam sem destino seguro. Mock do Nivelador aprovado. |
| Crítica | Auto-Cut editava a sequência original via QE e ignorava falhas | Confirma no painel e edita cópia identificada. Revisão humana da cópia ainda necessária. |
| Alta | Engine em loopback sem autenticação, CORS universal, ações sensíveis acessíveis | Bearer de 256 bits, rejeição de Origin e Host fora do loopback, sem CORS. Testes HTTP locais aprovados. |
| Alta | Aplicação de ZIP arbitrário, hash opcional e cópia por cima da instalação | Pipeline legado retirado; aplicação retorna 503. Consulta HTTPS com allowlist e sem redirect. Assinatura Ed25519 testada com chave efêmera. |
| Alta | Publicação local com force push e implantação acidental por menu | Central de desenvolvimento perdeu os atalhos de publicação e sobreposição por ZIP arbitrário. Workflow valida tag e limita permissões por job. |
| Média | JSON ilimitado, comandos filhos sem tratamento e jobs ilimitados | 1 MiB de JSON, limite de conexões, timeouts, retenção de jobs, um job pesado por vez e cancelamento. |
| Média | Entradas de mídia e URL passadas de forma permissiva | Validação de caminhos e formatos nos fluxos principais da Engine, protocolo file nos inputs FFmpeg tratados, YouTube HTTPS no Web MP4, parâmetros separados. |
| Média | Worker aceitava publicação com hash vazio e mensagens sem limites próprios | Exige URL/hash válidos, limita JSON e WebSocket e compara o bearer via comparação de tempo constante. Typecheck aprovado. |

Varredura heurística de padrões de tokens e chaves em diffs dos nove commits retornou zero correspondências. Essa varredura cobre formatos comuns. Valores de segredos do GitHub ou Cloudflare não foram consultados.

Ainda pendentes: assinatura no workflow e chave pública confiável no pacote, ZIP Slip e limites de extração para atualização remota, testes do Worker em execução, quotas persistentes, validação completa dos argumentos de mídia e permissões Windows do token em perfis com ACL personalizada. Processos do mesmo usuário com acesso ao token têm os privilégios do painel. O yt-dlp acessa redes externas durante extração e download e precisa de validação do fluxo completo. Alguns erros FFmpeg ainda retornam detalhes de caminhos ao painel autenticado.

## Fase 1.1

O novo módulo scripts/local_release_stage.py trabalha somente com pacotes locais e metadados previamente autenticados. Limita a entrada a 128 MiB, expansão a 384 MiB e entradas a 4096. O teste inclui assinatura efêmera e recuperação de staging incompleto. A transação usada por INSTALL.ps1 foi exercitada em diretório descartável. Uma falha de validação após a troca restaurou a versão anterior; uma nova tentativa instalou a versão válida e preservou o backup. Recuperação após queda de energia segue pendente.
