# SDD ledger — SETT/BN integrações e CRM

Data: 2026-08-26

## Objetivo e limites

Concluir, em worktrees isolados, as superfícies backend de wearables, CRM/WhatsApp
e editabilidade de cardio. Não tocar app visual do aluno, motor de força, MFIT ou
vídeos. Não enviar mensagens reais, não imprimir secrets/tokens e não copiar PII
de produção para staging.

## Coordenadas de entrada

| Frente | Worktree | Branch | HEAD inicial | Estado inicial |
|---|---|---|---|---|
| Wearables | `/Users/macbookpro/.codex/worktrees/bn-app-20260825/wearable-rotation` | `codex/wearable-rotation-20260825` | `4f89677e69c95aa4965ecb2bd468e0fe505acc44` | limpo |
| CRM/feedback | `/Users/macbookpro/.codex/worktrees/bn-app-20260825/crm-followup` | `codex/crm-followup-20260825` | `1500227db308dc6697ba4e1ade2a9add4710aa3d` | limpo antes deste ledger |
| WhatsApp legado | `/Users/macbookpro/.codex/worktrees/bn-app-20260814/whatsapp` | `codex/bn-whatsapp` | `6136350b70783628f327e03c21d25d30850a1939` | WIP alheio em 6 arquivos; preservar |
| CRM ops | `/Users/macbookpro/.codex/worktrees/bn-app-20260814/crm-ops` | `codex/bn-feedback-crm` | `726ccfad9e1c8fdd285b49da0f59bc07bc0f00d0` | limpo |
| Cardio edge | `/Users/macbookpro/.codex/worktrees/bn-app-20260825/cardio-editor-edge-release` | `codex/sett-cardio-editor-edge-20260825` | `ebb038caed79d085e6d4b8dcf2b019851c8ab200` | somente `output/` não rastreado; não tocar |

## Contratos de segurança

- Credenciais Strava/Polar previamente capturadas são comprometidas e proibidas
  em Git, comandos, logs, relatórios, screenshots ou reuso.
- Rotação significa revogar no provedor e cadastrar valores novos diretamente no
  secret manager; nenhuma substituição é considerada concluída sem confirmação
  externa e inventário apenas por nomes/presença.
- Edge Functions com service role validam ator, empresa, aluno, chat, instância e
  destinatário; RLS não substitui essas verificações.
- `@lid`, grupos e nome de contato não são identidade de envio. Um envio exige JID
  direto/telefone canônico verificável, tenant e instância vinculados.
- Follow-up permanece draft/no-send até canário separado com destinatário
  controlado. Este ledger não autoriza invocar provedor.
- Feedback repetido para a mesma sessão deve ser idempotente e não criar contato,
  chat ou mensagem duplicados.
- Editabilidade de corrida/ciclismo/natação deve usar edge autenticada, validar
  ownership empresa+aluno+plano e aceitar somente planos não publicados.

## Fila e critérios de aceite

| Item | Estado | Critério de aceite | Evidência |
|---|---|---|---|
| Strava/Polar OAuth e token isolation | em auditoria | tokens apenas cifrados/server-side; state single-use; tenant binding; refresh/disconnect serializados; erros redigidos | testes Deno/Vitest, diff e runbook |
| Rotação de credenciais comprometidas | bloqueado por gate externo | credenciais antigas revogadas; novas criadas pelo operador e cadastradas diretamente em staging; ausência de valores em logs; E2E controlado | inventário só de nomes, confirmação humana e logs sanitizados |
| Follow-up de clientes antigos | em auditoria | seleção/claim exato, consentimento/cadência, destinatário verificado e caminho no-send testável | testes unitários/contrato; nenhum envio real |
| Contato/chat duplicado no feedback | em auditoria | idempotência por sessão e reutilização apenas de chat direto verificado no mesmo tenant/instância | índice parcial + testes de retry/concurrency |
| Falha de envio | em auditoria | rejeitar telefone/JID/instância divergentes antes do provedor; erro sanitizado e auditável | testes negativos e Deno check |
| WhatsApp JID/LID e tenant isolation | em auditoria | sem matching por nome; LID/grupo fail-closed; service role com checks de entidade | testes cross-tenant e recipient safety |
| Editabilidade de cardio pós-prescrição | em auditoria | edge autenticada; plano draft-only; ownership; payload estrito; published fail-closed | testes da edge/contrato; sem UI |

## Gates remotos

1. Local: testes focados, Deno check/fmt, TypeScript, diff check e secret scan.
2. Commit: changesets pequenos, sem WIP alheio.
3. Integração: revisão independente P0/P1 = zero e base/proveniência reconciliadas.
4. Staging: backup/rollback, migrations exatas, deploy de edges exatas, testes
   sintéticos no-send e inventário sanitizado.
5. Produção: somente após E2E de staging por provedor/caminho, credenciais novas,
   tenant isolation revalidado e decisão de promoção. Nenhuma mensagem real nesta
   execução.

## Registro de execução

- 2026-08-26: coordenadas e WIP confirmados; nenhum secret/PII lido ou impresso.
- 2026-08-26: ledger criado; implementação e QA reservados para agentes distintos.
- 2026-08-26: delegação tentou criar executor e QA `gpt-5.5`, mas o limite de
  quatro agentes estava ocupado. Por ordem da ATENA-raiz, nenhuma mutação de
  produto foi iniciada antes de liberar os slots.
- 2026-08-26: baseline wearables — Deno `17/17`, check de `wearable-connect` e
  `ai-student-bnito`, ordem de migrations e `git diff --check` verdes; Vitest não
  iniciou porque `vitest` não está instalado neste worktree.
- 2026-08-26: baseline CRM — Deno `12/12`, Deno check das duas edges, Vitest
  `22/22` e `git diff --check` verdes.
- 2026-08-26: baseline cardio edge — Deno check das duas edges, Vitest `11/11`
  e `git diff --check` verdes. A branch já está publicada no remote; a edge não
  foi implantada por esta execução.
- 2026-08-26: achado de auditoria pendente de executor/QA — respostas brutas do
  provedor ainda são devolvidas em `details` nos erros de envio de texto/mídia;
  precisam de redaction antes de qualquer deploy. Nenhum provider foi invocado.
