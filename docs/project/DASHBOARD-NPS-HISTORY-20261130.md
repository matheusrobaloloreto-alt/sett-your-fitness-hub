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
- ✅ Publicação e conferência autenticada concluídas em 30/11/2026. Deploy `6b0dbf30ac8297c8d29ae154`, código `be37b036`, sobre a base de produção `0656ac1`. Nenhuma migração ou escrita em feedbacks foi necessária.
- Antes da publicação: três respostas, uma revisada, checksum `6ea9de3bfbde743dc438730b31bda9ab`. Conferir novamente após consultar o histórico.

Evidências locais: `output/nps-history-1440.png`, `output/nps-history-390.png`; logs `/tmp/nps-history-*.log`. O roteiro de navegador usa apenas nomes e respostas sintéticos. Não há credenciais ou respostas pessoais nos arquivos versionados.

## Conferência final de produção

- URL: https://www.settapp.com.br/admin → Feedback de ciclo pendente → Histórico de NPS.
- Chrome autenticado: botão habilitado, histórico aberto com três respostas — uma revisada e duas pendentes. Nenhuma resposta foi marcada como revisada durante a consulta. A aba foi mantida aberta como entrega ao Matheus.
- Antes/depois: três respostas, uma revisada, checksum idêntico `6ea9de3bfbde743dc438730b31bda9ab`.
- Cinco assets de entrada HTTP 200; chunk do histórico e service worker publicados conferidos byte a byte contra o pacote validado.
- A lógica de edição em massa, periodização semanal e WorkoutBuilder permanece byte a byte igual à base de produção; o ajuste de TypeScript altera apenas a tipagem da fábrica de dados de teste. Não houve mudança em autenticação, permissões, cobrança ou automações.
- Escopo final: cinco arquivos do histórico/documentação, um teste com a tipagem corrigida e o contador do cache do service worker.
- TypeScript oficial completo e lint: zero erros. Testes relevantes: 111 aprovados em 13 arquivos. Build e navegador local em 1440/390 px aprovados. Conferência adicional real autenticada realizada após publicação.

Não há pendência conhecida desta entrega. Os testes não constituem garantia de ausência absoluta de defeitos em todo o aplicativo.
