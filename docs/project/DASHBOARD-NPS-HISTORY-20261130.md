# Histórico de NPS no Dashboard — 30/11/2026

## Diagnóstico e escopo

O bloco de feedback do ciclo consultava somente `cycle_feedback.applied = false`, e não oferecia uma consulta histórica. Em produção, leitura agregada confirmou três respostas com nota, uma já revisada. Nenhum dado foi alterado nesta análise.

Matheus confirmou que o pedido se refere ao Dashboard. A correção adiciona o botão **Histórico de NPS** no próprio bloco, sem mudar o perfil do aluno ou o fluxo de revisão.

## Implementação local

- Histórico inclui respostas revisadas e pendentes, com aluno, data, nota 0–10, objetivos e ajuste solicitado.
- Mesma fonte canônica `cycle_feedback`; enriquecimento de nomes em `students`, ambas as consultas limitadas à empresa e protegidas pelo RLS existente.
- Consulta somente ao abrir; 20 respostas por página, rolagem interna, carregamento adicional por cursor de data/id. Inserções novas não deslocam as páginas antigas.
- Sem escrita ao consultar e sem marcar respostas como revisadas automaticamente.
- Respostas atrasadas são descartadas ao fechar, desmontar ou trocar empresa. Erros de consulta ou de nomes não são apresentados como histórico vazio.
- O modo de demonstração/snapshot permanece sem consultas adicionais; histórico disponível na visão operacional da empresa.

## Estado e validação

- Base isolada: `0656ac1`, identificada no deploy oficial `6b0956bed8cd7bba16fa03f4` antes de iniciar a integração. Branch `codex/dashboard-nps-history-release-20261130`.
- ✅ 14 testes focados, incluindo o botão no Dashboard, nota zero, revisados, paginação com inserção concorrente, falha/repetição de leitura, isolamento de empresa e ausência de escritas.
- ✅ Build de produção.
- ✅ Navegador local com dados sintéticos: 1440 e 390 px; abrir, paginar e fechar o histórico, sem overflow horizontal.
- ✅ Os quatro erros de TypeScript foram resolvidos anotando o retorno da fábrica de dados de teste com `WeeklyAwareExercise & { id: number }`. Sem `any`, exclusão de testes ou mudança na lógica de treino. `tsc -p tsconfig.app.json --noEmit` passou com a configuração oficial.
- ✅ 111 testes relevantes em 13 arquivos: histórico/revisão de feedback, edição em massa, periodização semanal, escopo/snapshot/layout do Dashboard e renovações. Lint dos arquivos alterados e build passaram.
- ✅ Cache do service worker atualizado de v21 para v22, preservando o fallback existente.
- ❌ Publicação e conferência autenticada da nova consulta (em andamento): autorizadas pelo Matheus após os testes. Base remota conferida novamente antes da promoção. Nenhuma migração ou mudança de dados é necessária.
- Antes da publicação: três respostas, uma revisada, checksum `6ea9de3bfbde743dc438730b31bda9ab`. Conferir novamente após consultar o histórico.

Evidências locais: `output/nps-history-1440.png`, `output/nps-history-390.png`; logs `/tmp/nps-history-*.log`. O roteiro de navegador usa apenas nomes e respostas sintéticos. Não há credenciais ou respostas pessoais nos arquivos versionados.
