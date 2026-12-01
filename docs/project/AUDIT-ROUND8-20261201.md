# Rodada integrada da auditoria SETT — 01/12/2026

## Resultado e fronteiras

Candidato de implementação local: `135f1160977210ec8235b120bec88f69f1f59329`, branch `codex/sett-audit-round-20261201`, sobre o publicado `0dbf4c3c5181590af9f49ef81e3b88fc748b640c`. Produção permaneceu somente leitura. Nenhum push ou deploy de produção, cobrança real, mensagem externa, alteração de login real, consentimento ou finalização de sessão pelo aluno.

O pacote corrigiu os defeitos confirmados nesta rodada; a revisão independente não encontrou bloqueador funcional confirmado remanescente no source examinado. Isso não encerra os gates externos nem certifica todos os cenários possíveis. Configurações existentes de contato semanal não foram recriadas. Regras clínicas, catálogo, cálculo de carga e conciliações concluídas foram preservados.

## Correções integradas

1. **Colaboradores/Master:** criação com e-mail já usado não altera conta existente; criação normal preservada. Credenciais exigem alvo autorizado, guarda SQL pronta e ator em app_metadata. Escrita Auth e promoção a Master serializam na mesma linha. A migration antiga já existe no staging: definição comparada, sem replay.
2. **Central de IA:** leitura administrativa estrita, snapshot de versão, CAS e confirmação exata de retorno; conflito mantém rascunho, falha de leitura não vira defaults graváveis. Fallback de identidade pública permanece separado.
3. **Vídeo:** avaliação fica pending até todos os cortes serem confirmados; IDs mantidos antes de IO permitem reconciliar ACK perdido. Retry e clique idêntico após sucesso não criam outra avaliação/frame/PDF. Conteúdo efetivamente modificado recebe nova identidade.
4. **Consumidores de avaliação:** Studio e dez outras queries de prescrição, acompanhamento e contexto usam apenas completed. Studio também filtra aluno e empresa. Avaliação parcial não toma o lugar da última concluída.
5. **Checkout internacional:** pacote previamente isolado integrado seletivamente, sem trazer a branch BN Content inteira. Pagador e residência são distintos; capability continua OFF por padrão. Sem CPF brasileiro inventado, Pix estrangeiro ou NFS-e brasileira automática indevida.
6. **Corrida do pagador:** claim/revisão fiscal e edição do perfil usam o mesmo lock. Customer observado é registrado antes do vínculo; binding e pedido exigem linha confirmada. Resultado incerto não recria customer/cobrança. Dados do aluno continuam editáveis com pagador explícito independente; fallback usado como identidade segue protegido. Readiness service-only impede efeitos sem a migration/guards/UNIQUE corretos.
7. **PWA:** apenas versão de cache v23→v24; sem mudança de regra de cache. Fixtures ajustadas sem remover asserções de permissão, identidade ou idempotência.

## Validações realizadas — não somar reexecuções

| Gate | Resultado e limite |
|---|---|
| Global final | 360 arquivos aprovados, 3 ignorados; 3.278 testes aprovados, zero falhas, 10 condicionais ignorados. Uma fixture VM com import ausente falhou na rodada diagnóstica anterior; foi corrigida usando a classe real e a global completa foi repetida. |
| Tipagem/build/lint | TypeScript app e node: exit 0; build: exit 0, 799.141 bytes de scripts iniciais; lint: 0 erros/43 avisos (42 herdados e 1 de fixture QA). |
| Imutabilidade | 2.095 arquivos do manifesto conferidos sem drift durante a global; domínio app/config de 1.363 arquivos conferido pelo QA independente. |
| SQL governança | Os 2 testes opt-in de governança ignorados na global também passaram separadamente. Os demais 8 skips continuam registrados; não foram transformados em aprovação. |
| Master local | Handler 30/30; SQL real 15/15; concorrência PostgreSQL nativo 9/9, com reexecução independente. Funções/triggers equivalentes ao staging por leitura. Auth hospedado não foi retestado, conforme limite abaixo. |
| Configuração hospedada | API e duas abas autenticadas em tenant fictício: um vencedor, conflito na segunda aba, rascunho preservado, recarga explícita e logout. Readback independente; WhatsApp OFF, zero instâncias. |
| Cadência/feedback | SQL de condições/disparos 16/16; origem/OK Deno 7/7; fixtures existentes de resposta e filas preservadas. Não houve mensagem real. |
| Vídeo/consumidores | Browser 5/5: normal, upload falho, ACK perdido de avaliação/frame/conclusão; retry, clique repetido e alteração intencional. Revisão independente e verificações SQL dos consumidores realizadas. |
| Volume/anamnese | Fixture UI única em Perfil, Studio, editor, contexto BNITO e Portal; oito etapas, mesma revisão/ciclo/semana, 5 séries prescritas versus 2 realizadas, sono zero na UI e false/zero nos helpers. Backend sintético e BNITO sem LLM; não chamar esse ensaio de hospedado. |
| Studio modalidades | SQL nativo com publicação/replay/corrida; Deno final 4/4 nos geradores/visibilidade reais com adapters sintéticos. Não é nova validação clínica de prescrições reais. |
| Navegação/PWA | Linho/retomada/menus/arraste: browser 10/10; SW24 cache/browser 50/50. Não substitui instalação, push, relógio ou iPhone físico. |
| Jornada manual hospedada | Pré-cadastro real do candidato → conversão/fiscal → ativação manual → recebimento de material → preparação/publicação por treinador → aluno faz login normal, abre/inicia/registra/salva/finaliza → renovação manual. UI e RLS reais; hashes de workout/sessão/log preservados e treino anterior acessível após renovar; 0 payments, 0 mensagens, 0 instâncias, flags OFF. Fixture mínima de 1 exercício/1 série, não teste clínico/LLM. Root confirmou o estado final por novo SELECT SQL. |
| Financeiro local | Helper real 27/27; SQL nativo 22 checks e duas ordens de concorrência; revisão independente. |
| Financeiro hospedado | Somente staging e Sandbox: novos aliases com bytes baixados/conferidos; guard e ledger registrados uma vez. Checkout estrangeiro e Pix BR com replays retornaram a mesma cobrança. Renovação com lifecycle deliberadamente sintético preservou o hash do treino anterior e uma matrícula ativa; Pix de renovação e replay mantiveram o treino. Cobranças do provedor continuam PENDING; não houve confirmação inventada. |

## Leitura dos cadastros e ciclos reais

34 ativos conferidos sem impersonação: 26 sem impedimento estrutural nos predicados; 6 sem user_id; dois outros com vínculo sem seleção hoje (início futuro e limpeza explícita). Isso não aprova login/aparelho dos 34. Quatro avisos de e-mail e holds comerciais mantidos; dos cinco comerciais antigos, dois estão ativos e três inativos. Sem adivinhar identidade ou provisionar acesso.

No recorte dos ativos: 45 matrículas/333 ciclos; zero conflito digital corrente na matrícula selecionada, zero data inválida/referência ausente. Sobreposições e ciclos vencidos sem materialização são classes de revisão histórica, não reparos automáticos. Os outros 48 cadastros não foram declarados saneados. Camila, Rebecca, Ludmila, Renan e Viviane não foram reabertos.

## Pendências preservadas

- **Decisão de produto B3:** quando encerrar um ajuste/dor no feedback. Resposta WhatsApp não comprova ajuste aplicado; pergunta enviada, sem resposta nesta rodada, estado atual mantido.
- **Asaas:** CAPTCHA impediu confirmar o cartão na invoice já criada; não houve contorno ou nova cobrança para escapar. Recusa real, webhook automático e renovação após confirmação externa continuam sem prova. Aprovação internacional de produção e definição fiscal continuam externas.
- **Auth Master hospedado:** executor bloqueado automaticamente por possível risco de segurança. Etapa encerrada, não contornada/redelegada; testes locais e paridade não são apresentados como Auth remoto aprovado.
- **Equipe:** e-mails/identidade, dois comerciais ativos e onboarding dos demais sem vínculo. Sem remover holds de inativos ou vincular WhatsApp por semelhança.
- **Alex encerrado por leitura atual:** nome completo e telefone exatos do print identificaram uma única conta; sua única sessão de18 séries (08/11) está completed desde10/11, com18 logscompleted distintos, sem duplicate_of/technical_resolution. As21 sessões consultadas estão completed. Não foi reconstruído fingerprint anterior; nenhuma escrita ou finalização foi realizada por nós. Evidência: ALEX-READONLY-CONFIRMATION.md.
- **WhatsApp/PWA físico:** sem número exclusivo de teste; entrega/ressincronização reais, push, instalação e relógios dependem de meios adequados. Aprovação física anterior do arraste não foi revogada nem contada como nova prova.
- **Revisões históricas/de escopo:** 48 cadastros fora do recorte ativo e significado adicional do histórico de vendas, além do Histórico de Pagamentos já existente. NPS publicado permanece encerrado.
- **Jornada hospedada:** caminho manual integral concluído e independente do Asaas, usando o grafo candidato em alias isolada de registro. Caminho pago continua sem confirmação da primeira compra no provedor; não atribuir ao lifecycle sintético ou ao manual uma aprovação financeira externa.
- **Publicação:** fora desta rodada. Preservar ordem de migration/readiness/handlers/frontend, claims e recibos; nunca voltar ao handler antigo ou retirar guardas para fazer teste passar.

## Evidências e retomada

Pasta operacional: `/Users/macbookpro/.codex/artifacts/sett-round8-20261201/` — PLAN.md, INDEPENDENT-QA.md, BLOCKS-2-3.md, BLOCKS-4-7.md, BLOCKS-6-8.md, ACTIVE-ACCESS-READONLY.md, HISTORICAL-CYCLES-READONLY.md, logs e manifests. Os relatórios longos preservam checkpoints; seu cabeçalho/handoff mais recente prevalece. Journals privados identificam efeitos Sandbox/fixtures; não reexecutar criação incerta. Nenhum secret no repositório.

Rollback de produção não se aplica: produção não foi publicada. Guard/aliases de staging são exclusivos e journalizados; fixtures sintéticas preservadas para reprodução. Não fazer limpeza ampla, excluir dados reais ou reprocessar conciliações concluídas. O fechamento documental/novas fixtures de QA não altera os bytes do app/config do candidato testado.

Atualização final de evidências: MANUAL-HOSTED-JOURNEY.md comprova o caminho manual hospedado; financial-p1-ui-readonly.json comprova UI/helper financeiro com os novos aliases, sem criação/reenviar cobrança e sem reescrever respostas. O touch técnico de last_used_at dos leitores foi explicitado. Original32 funções de staging tiveram versões/timestamps preservados; somente3 aliases QA foram adicionadas.
