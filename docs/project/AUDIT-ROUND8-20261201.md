# Rodada integrada da auditoria SETT — 01/12/2026

## Objetivo e limites

Integrar proteções de colaboradores/Master, configuração segura, pacote financeiro internacional e testar as oito frentes sobre a base publicada `0dbf4c3c5181590af9f49ef81e3b88fc748b640c`.
Produção permanece somente leitura, sem deploy, cobrança real, mensagem externa, mudança de login/consentimento ou finalização em nome do aluno. Casos da equipe preservados.

## Pacote de implementação

- Cadastro de colaborador com e-mail existente recusa a criação sem alterar senha, metadados ou empresa da conta existente. Conta nova mantém o caminho normal e erros incertos não induzem repetição automática.
- Mudanças de credenciais exigem vínculo e autorização de alvo, guarda SQL pronta e marcação de ator em app_metadata; promoção a Master e escrita Auth sincronizam na mesma linha. Guarda já existente em staging: comparar definição, não repetir migration.
- Central de IA usa snapshot de revisão, gravação com CAS e confirmação de retorno. Falha de leitura administrativa bloqueia salvar; fallback público permanece separado. Conflito preserva rascunho.
- Checkout diferencia residência do aluno e país do pagador; capability internacional permanece desativada por padrão, sem falso CPF, sem Pix para pagador estrangeiro e sem NFS-e brasileira automática indevida. Regras e gates do provedor continuam explícitos.
- Falha parcial no envio de cortes da avaliação: reprodução local confirmou gravação prematura de completed; correção/teste em andamento.
- Cache do novo candidato: v24. Nenhuma alteração de regra de cache.

## Validação e evidências

Em andamento; não é aprovação de release. Evidências operacionais em `/Users/macbookpro/.codex/artifacts/sett-round8-20261201/`, incluindo PLAN.md, BLOCKS-2-3.md, BLOCKS-4-7.md, BLOCKS-6-8.md e INDEPENDENT-QA.md.
Resultados de helpers, mocks, SQL nativo, navegador sintético e backend hospedado são classificados separadamente. Teste local não prova Auth hospedado ou entrega automática do webhook.

## Limites já identificados

- Teste Auth remoto de Master encerrado por bloqueio automático de possível risco de segurança. Não contornar ou redelegar esse teste. Testes locais independentes e paridade de funções/triggers estão preservados.
- Encerramento de ajuste/dor por WhatsApp depende da decisão de produto: resposta enviada não comprova treino ajustado. Pergunta enviada; sem resposta, preservar estado atual.
- Homologação recuperada pelo Supabase CLI existente; conector possui escopo distinto e não enxerga o projeto de teste. Não configurar chave Sandbox novamente por esse motivo.
- Aprovação internacional de produção, recusa real do Sandbox, webhook automático e definição fiscal não se inferem da aprovação fictícia ou do replay.
- PWA em aparelho/push/relógios e confirmação individual de identidade/comercial pela equipe não são substituídos por emulação.

## Rollback

Nenhuma publicação em produção nesta rodada. Baseline Git e worktree separados preservados. Staging usa fixtures sintéticas com journal próprio; nenhuma limpeza ampla ou associação a dados reais. Segredos só em arquivos privados ignorados fora do repositório, nunca nos relatórios públicos.
