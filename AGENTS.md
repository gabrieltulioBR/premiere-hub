# Premiere Hub: instruções para desenvolvimento

- Preserve CEP, ExtendScript e a interface atual. Use sintaxe que funcione no runtime do painel e mantenha o Node externo separado.
- A base de distribuição é a tag v1.1.5. A candidata local é 1.1.6, com Engine independente 2.9.5. Consulte `PremiereHub/version.json` e execute `.\TEST.ps1` após alterações.
- Use `.\DOCTOR.ps1` para diagnóstico e `.\SETUP.ps1 -Worker` para instalar o lockfile do Worker e validar TypeScript.
- Teste operações de edição em projeto descartável. Em QE DOM, trate falha de identificação de trilha, sequência ou clipe como erro. Use cópia para operações destrutivas e mantenha o projeto original fechado durante homologação automatizada.
- Nunca encaminhe bearer tokens ou segredos para logs, renderização HTML ou URLs. Mantenha a Engine em loopback.
- Exija autorização para releases, deploy e alterações em credenciais de produção. Consulte os resultados e pendências em [HANDOFF.md](HANDOFF.md).

Para a fase 1.1, consulte HOST_TEST_REPORT.md, PERFORMANCE_REPORT.md e DEPENDENCY_STATUS.md. O projeto PH-Homologacao.prproj é descartável e o checkpoint instalado é identificado em HANDOFF.md.

## Fluxo permanente

Trabalhe na branch em uso e preserve alterações locais. O checkout em Downloads é exclusivo para desenvolvimento. Modifique os fontes, teste a correção e só incremente a versão quando autorizado. Atualize o changelog e o inventário de runtime em `scripts/package_release.py` se mudar a composição da extensão.

Gere o completo e o incremental com `python scripts/package_release.py`. O incremental usa a tag exata indicada por `updateFrom`. Execute `.\TEST.ps1 -Worker -Distribution` e instale o ZIP verificado para homologação. Registre resultado, versão da Engine, backup e pendências em HANDOFF.md antes de considerar a candidata estável. A publicação requer decisão separada.

O checkpoint 1.1.6 é uma **candidata local com homologação parcial**. No Premiere 25.6.3 foram confirmadas a navegação e a conexão com a Engine. Ao retomar para 1.1.7, consulte a matriz de timeline em ROADMAP.md e HOST_TEST_REPORT.md. Verifique os dois ZIPs com `python scripts/package_release.py --verify`. Mantenha `dist/` e as mídias descartáveis fora do commit.
