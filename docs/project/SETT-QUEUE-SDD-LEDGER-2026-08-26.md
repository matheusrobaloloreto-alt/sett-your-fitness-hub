# SETT/BN — SDD Ledger (2026-08-26)

| ID | Estado | Spec/contrato | RED exigido | GREEN/gates | Executor | QA | Release boundary |
|---|---|---|---|---|---|---|---|
| UX-01 | READY | descrição interna nunca chega ao aluno; professor preservado | teste com `Gerado pelo BN Prescription Engine` em workout/cycle/notes | Vitest + browser 390/WebKit + build | gpt-5.5 | gpt-5.5 independente | frontend-only, rollback deploy atual `6a8ee842` |
| UX-02 | READY junto a UX-01 | grupos por `method/group_id`, aria/keyboard, check independente | métodos agrupáveis + série normal + collapse/reload | focused + Playwright/WebKit | mesmo executor | mesmo QA | não tocar engine/DB |
| FLOW-01 | QUEUED | pré-cadastro semanal chega ao Studio sem defaults falsos | fixture multi-modal | contract + browser auth sintético | gpt-5.5 | gpt-5.5 | no write real |
| CARDIO-01 | QUEUED | update autenticado, tenant-safe e CAS | stale revision/foreign tenant | Deno + Vitest + auth synthetic edit/reload | gpt-5.5 | gpt-5.5 | edge/frontend separados |
| VIDEO-01 | QUEUED | 100% dos arquivos do lote têm target/hash/provenance/rollback | arquivo parcial, target divergente, replay | dry-run duplo + ingest pequeno + audit | gpt-5.5 | gpt-5.5 | staging antes de prod |
| CRM-01 | QUEUED | um feedback/sessão, recipient/chat/instance verificados, no-send | duplicado/race/provider failure | DB inventory + contract + zero provider calls | gpt-5.5 | gpt-5.5 | sem mensagens reais |
| WEAR-01 | BLOCKED | OAuth state/CAS/keyring/revoke/refresh completos | replay/tenant/stale lease/partial revoke | staging real controlado + provider dashboard | gpt-5.5 | gpt-5.5 | depende de acesso humano/credenciais |
| GIT-01 | QUEUED | release e `main` sem divergência ambígua | provenance check | exact SHA/build/deploy hashes | gpt-5.5 | release QA gpt-5.5 | sem rebase destrutivo |

## Primeiro task brief — UX-01 + UX-02

**Base:** nova worktree em `9a9cf4f6bd15e06bbca474d4b4ab907aec279505`.

**Ownership:** somente renderização/contratos do aluno e seus testes. Não alterar professor, motor, DB, CRM ou wearables.

**Aceite:**

1. Nenhum texto interno de engine/revisão clínica aparece ao aluno em nome, descrição, notas, cabeçalho, accordion, PDF ou fallback dinâmico.
2. Copy humana preserva instrução útil; dado não reconhecido é omitido, não reescrito como fato clínico.
3. Circuito, bi-set, tri-set, super-set e gigante agrupam por identificador/método; séries normais ficam fora do accordion.
4. Primeiro/current group abre de forma previsível; aria-expanded/controls e teclado funcionam.
5. Check, exercício atual e avanço persistem após collapse e reload.
6. Professor/admin não mudam.
7. Vitest focado, lint dos arquivos, suíte completa, build, Chromium 390 e WebKit/iPhone; QA independente P0/P1=0 antes de integrar.

**Stop conditions:** qualquer alteração de payload persistido, engine ou schema; perda de check/contexto; necessidade de tocar dados reais.
