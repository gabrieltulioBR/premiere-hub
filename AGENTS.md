# Premiere Hub: instruções para desenvolvimento

- Preserve CEP, ExtendScript e a interface atual. Use sintaxe que funcione no runtime do painel e mantenha o Node externo separado.
- A referência é Premiere Hub 1.1.5 e Engine 2.9.5. Leia `PremiereHub/version.json` e execute `.\TEST.ps1` após alterações.
- Use `.\DOCTOR.ps1` para diagnóstico e `.\SETUP.ps1 -Worker` para instalar o lockfile do Worker e validar TypeScript.
- Teste operações de edição em projeto descartável. Em QE DOM, trate falha de identificação de trilha, sequência ou clipe como erro. Use cópia para operações destrutivas e mantenha o projeto original fechado durante homologação automatizada.
- Nunca encaminhe bearer tokens ou segredos para logs, renderização HTML ou URLs. Mantenha a Engine em loopback.
- Exija autorização para releases, deploy e alterações em credenciais de produção. Consulte os resultados e pendências em [HANDOFF.md](HANDOFF.md).
