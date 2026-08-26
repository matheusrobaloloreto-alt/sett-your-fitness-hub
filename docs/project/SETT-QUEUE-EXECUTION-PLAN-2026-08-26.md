# SETT/BN — Plano executável da fila acumulada (2026-08-26)

## Fonte de verdade auditada

- Release Git: `origin/codex/bn-release-staging-20260815@9a9cf4f6bd15e06bbca474d4b4ab907aec279505`.
- `origin/main@0e20728` está 138 commits atrás e não representa o código servido.
- Produção pública: `www.settapp.com.br` serve o mesmo HTML e bundle do deploy Netlify `6a8ee8423b6ebe86f6a7e8a6` (`9a9cf4f`), apesar de a listagem histórica ainda rotular o deploy como preview.
- Worktrees preexistentes sujos foram somente inventariados e não alterados.
- Nenhuma mudança externa, deploy, mensagem, OAuth ou escrita de banco ocorreu nesta auditoria.

## Matriz acumulada

| Frente | Código/release | Produção verificada | Estado e lacuna |
|---|---|---|---|
| Check do treino, contexto A/B, avanço e persistência | `d82a0c3`, `f10b47b` no release | frontend `9a9cf4f`; RPC/hotfix já aplicado anteriormente | **Concluído**; manter regressão no smoke de release. |
| Ranking, emojis/design compacto e índice | `d22e5ab` no release | frontend `9a9cf4f` | **Concluído**. |
| Menu exato e copy RIR leiga | `06c8426`, `5304030`, `e2e1c3f` | frontend `9a9cf4f` | **Concluído**; não alterar Studio técnico. |
| Benito drag iOS/touch e cabeçalho mobile | `fd7db0d` + correções anteriores | frontend `9a9cf4f` | **Concluído**; manter WebKit no gate. |
| Aquecimento: vídeos corretos, lazy viewer e modal | `fd7db0d`, `fc48055`, `9a9cf4f` | domínio público coincide com deploy `6a8ee842` | **Concluído**. |
| Métodos/grupos em accordion | `fd7db0d` | método Circuito observado em produção | **Parcial**: grouping existe; falta matriz autenticada para todos os métodos e checks collapse/reload. |
| Copy interna do motor exposta ao aluno | descrição `Gerado pelo BN Prescription Engine v1...` observada em produção | vazamento de linguagem interna confirmado | **P1 pendente**: sanitizar somente superfícies do aluno. |
| Pré-cadastro/anamnese + grade de dias | `f9d5cbc`, `34db8ab`, `957bed6`, `a802726`, `ca9558f` | frontend no release; edges `public-registration v48`, `public-anamnesis v48` ativas | **Implementado**; falta smoke sintético atual de submissão→Studio sem write real nesta auditoria. |
| Motor: diversidade, 11 métodos, W/N/F e segurança | `473c54c`…`0097c12`; `ai-prescribe-workout v77` ativa | código e edge ativos | **Implementado/deployado**; manter fixtures de equipamento/dor/novato e auditoria de volume em todo release. |
| Observações/progressão quinzenal | `33b655c`, `b0e580a`, `7920a02` | frontend no release | **Implementado**; falta smoke autenticado atual com dados de duas semanas. |
| Corrida/ciclismo/natação editáveis | `4a3657f`, `328c14c`; `update-running-plan-draft v1`, `ai-running-plan v56` | edge ativa e frontend no release | **Implementado/deployado**; falta re-smoke atual de edit/reload/CAS/tenant-forbidden. |
| Strava/Polar hardening | hardening equivalente integrado no release; `wearable-connect v5` | edge ativa | **Bloqueado operacionalmente**: inventário de secrets não contém `WEARABLE_*`, `STRAVA_*` ou `POLAR_*`; não há E2E OAuth real nem rotação/revogação comprovada. |
| Catálogo/ingestão de vídeos próprios | hardening no release; `library-video-ingest v11` | catálogo vivo 1.166; `video_path` 51, `video_url` 163, YouTube 853 | **Parcial**: 51 próprios ingeridos; reconciliar gravações restantes/staging e provenance antes de novo ingest. |
| CRM follow-up, duplicado e falha de envio | `a71f6c9`…`0e61175`; `student-workout-feedback v33`, `whatsapp-manager v55` | edges ativas | **Parcial**: código tenant/idempotência ativo; falta canário sintético no-send atual, inventário de duplicados e auditoria de logs/provider. |
| Migração MFIT | `codex/bn-mfit-data@e608672` | 84/84 refs aplicadas; QA P0/P1/P2=0 | **Concluído**; nenhuma nova aplicação automática. |

## Ondas

### Onda 1 — integridade UX aluno (primeiro lote)

1. TDD para sanitizar descrições internas do motor exclusivamente nas superfícies do aluno.
2. Contrato de agrupamento para Circuito, bi-set, tri-set, super-set e gigante; séries normais sempre visíveis.
3. Browser 390/iPhone/WebKit: expandir/recolher, check, avançar e reload sem perder contexto.
4. Executor gpt-5.5 em worktree nova baseada em `9a9cf4f`; QA gpt-5.5 independente antes de qualquer integração.

### Onda 2 — smoke dos fluxos já publicados

- Pré-cadastro/grade semanal → Studio.
- Editor cardio edit/reload/CAS/tenant-forbidden.
- Progressão quinzenal com fixture sintética isolada.
- Sem deploy se não houver regressão de código; registrar somente evidência.

### Onda 3 — vídeos próprios

- Inventário MECE: catálogo, bucket `_staging`, manifestos e arquivos locais; hashes e contagens, sem mídia/PII em relatório.
- Reconciliar os 51 `video_path` vivos com fontes e rollback ledger.
- Ingerir somente arquivos completos após dry-run, quota, backup e QA independente.

### Onda 4 — CRM

- Read-only duplicate inventory e índice/lock review.
- Teste sintético no-send com provider invocation zero; falhas devem ficar visíveis e reexecutáveis.
- QA independente e rollback antes de qualquer edge/config change.

### Onda 5 — Strava/Polar

- Bloqueada até acesso humano aos dashboards, novos secrets/keyring em staging e callbacks registrados.
- Ordem: revogar credenciais antigas → cadastrar staging → OAuth/sync/refresh/disconnect/delete sintético → QA → produção.
- Nunca imprimir tokens, ciphertext ou valores de secrets.

### Onda 6 — governança Git/release

- Reconciliar `main` com a linha real `9a9cf4f` somente após freeze/QA; não reconstruir a release a partir das branches históricas divergentes.
- Preservar worktrees sujos; nenhum cleanup automático.

