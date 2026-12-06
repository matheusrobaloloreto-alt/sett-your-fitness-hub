# Cadência: filas operacionais e histórico — 30/11/2026

## Objetivo e limite

Separar alunos vinculados de contatos sem vínculo; retirar o passivo antigo da visualização inicial sem apagar registros; apresentar treinador, status e origem temporal da pendência. Sem deploy, sem mensagens reais, sem alterações de dados de produção.

Base: `3095583fadecbe2234f2bd84c88b3e5179ba6e45` (inclui edição em massa publicada em 27/11). Branch isolada `codex/cadence-queue-20261130`. A criação via ferramenta do app não respondeu; worktree alternativo criado pelo Git a partir da base verificada em `/tmp/sett-cadence-queue-20261130`. Checkout original preservado.

## Contrato de comportamento

- Alunos e contatos sem vínculo são públicos distintos, definidos exclusivamente por `student_id` retornado pelo RPC autorizado. Não inferir identidade pelo nome ou telefone.
- A visualização inicial mostra alunos com pendências recentes. Histórico antigo contém pendências com 90 dias ou mais. Sem exclusão, arquivamento ou silenciamento automático.
- Pendência sem data confirmada permanece visível, com aviso. A data acompanha o motivo selecionado; os prazos de 24 horas e 7 dias continuam calculados pelo servidor.
- O treinador é o professor atual da carteira (`assigned_trainer_id`), restrito à empresa. Não substituir por atribuição histórica de matrícula nem por contato sem vínculo.
- Mensagem enviada sem confirmação não remove conversa. Após confirmação, o cliente consulta novamente o RPC: somente os indicadores do servidor determinam a saída da fila.
- Mensagem automática confirmada pode reiniciar o relógio de contato de sete dias; não encerra uma solicitação humana sem resposta.
- Preservados realtime restrito à empresa, recuperação por polling e atualização ao fechar o painel.

## Verificações

- Consulta somente leitura confirmou os campos vivos de `students`, `profiles` e `company_members`. Nenhuma migração necessária.
- Suite PostgreSQL descartável PGlite: 11 testes passaram, aplicando as migrações reais e as fixtures de cadência. Inclui resposta humana, ACK, envio sem confirmação, falha posterior, automação, reação, mensagem futura, empate de timestamp/quote e isolamento de empresa.
- Testes de interface montada usam contas/conversas fictícias e RPC simulado. Não provam entrega externa real pelo WhatsApp; esse envio não faz parte desta autorização.

## Gate e rollback

Registrar resultado final de testes, TypeScript, lint e build antes de entrega. A publicação e sua validação em produção permanecem pendentes por instrução expressa. Rollback local: descartar somente o diff desta branch; nenhum dado remoto foi alterado. Antes de futura publicação, conferir novamente o candidato contra a última produção; `main` não equivale necessariamente ao artefato publicado.

## Resultado final da validação local

- **26/26** testes Vitest (quatro arquivos) e **11/11** testes PostgreSQL PGlite passaram: 37 testes no total.
- Revisão independente aprovou o diff e repetiu os testes focados. Confirmou que os quatro erros TypeScript abaixo também ocorrem na base original.
- Vite build final passou (34,65s), com variáveis públicas fictícias exclusivamente para compilação. O diretório `dist` é evidência de QA, não artefato autorizado para publicação.
- ESLint: zero erros; três avisos Fast Refresh preexistentes no arquivo de componentes. `git diff --check` passou.
- `tsc -p tsconfig.app.json --noEmit`: **não passou** por quatro erros TS2339 preexistentes em `src/lib/bulkWorkoutWeek.test.ts` (linhas 17,18,26). Esse arquivo está byte a byte idêntico à base (`bdc1b3207a1e8da00a1fd20ed7bacef759be8f27ae3bbf366fc994e614edbe79`). Nenhum novo erro desta mudança foi apontado. Correção desse teste geral fica pendente, fora desta alteração.
- Playwright em navegador real, com o componente original e cliente Supabase fictício local: desktop 1280×720 e mobile 390×844. Filtros recentes/histórico e alunos/contatos conferidos. No mobile, largura do documento = 390, sem botões/textos ultrapassando o viewport. Capturas e logs salvos em `/Users/macbookpro/.codex/artifacts/sett-cadence-20261130`.
- Nenhum teste enviou WhatsApp, alterou alunos, treinos, vínculos ou histórico reais. Produção foi consultada apenas em modo leitura para confirmar campos.

**Pendente:** publicação e conferência autenticada na versão publicada, por instrução do usuário de não fazer deploy. Corrigir os quatro erros de tipagem herdados antes de exigir gate geral de TypeScript verde.

## Atualização da rodada de publicação

Os quatro erros de tipagem foram resolvidos pela correção publicada em `be37b036`, integrada ao candidato da Cadência. A suíte completa foi repetida após reparar dois testes herdados; 3.254 casos passaram sem falhas. Estado atual de publicação e limitações dos testes opt-in: consultar `RELEASE-CADENCIA-20261130.md`.
