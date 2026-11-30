# Publicação da Cadência — 30/11/2026

## Candidato e preservação da base

Pedido: corrigir os quatro erros de tipagem, repetir a validação completa de Cadência e edição semanal e publicar somente com os testes aprovados.

A produção mais recente no início desta rodada era `6b0dbf30ac8297c8d29ae154`, com histórico de NPS, fonte `be37b03617b17dbc2e997a90eb9a36c21eb71efb`. Essa fonte já continha a correção dos quatro TS2339 pela anotação da fábrica de fixtures como `WeeklyAwareExercise & { id: number }`. Foi integrada à branch da Cadência por merge `5cb8a56`, sem mudar a lógica de treino. A alternativa equivalente preparada nesta rodada foi preservada nas evidências, sem duplicar a correção publicada.

Preservados: histórico de NPS, edição em massa da semana selecionada, demais semanas e métricas, regras SQL da Cadência, RLS e vínculos existentes. Nenhuma migração, mudança de dados reais ou envio de WhatsApp.

## Gates

- TypeScript do app e das configurações Node: PASS, sem supressões ou exclusão de testes.
- Build de produção: PASS, incluindo backend canônico, consentimento e orçamento do bundle.
- Lint global: zero erros e 42 avisos herdados.
- Regressão independente: 77 testes em 10 arquivos, PASS.
- Regras PostgreSQL em PGlite descartável: 11 testes, PASS.
- Revisão independente do artefato: 303 arquivos, hashes corretos, grafo sem imports faltantes, Cadência/NPS/edição semanal alcançáveis, sem backend de staging ou credenciais privilegiadas.
- Configuração pública extraída do bundle publicado e validada pelo fingerprint canônico. `.env.local` ignorado pelo Git e com modo 600; nenhum valor sensível versionado.
- Service worker v23 mantém a estratégia network-first. Não remove sessões, temas, rascunhos ou histórico.
- Políticas vivas de leitura de `company_members` e `profiles` conferidas somente em leitura: staff autorizado pode consultar perfis da empresa, com filtro adicional por IDs na interface.
- Suíte Vitest completa: em andamento. Publicação depende de saída 0.

## Publicação e pós-publicação

Aguardar todos os gates. Gerar deploy candidato, conferir SHA-256 dos arquivos hospedados e o backend. Antes de promover, confirmar que a produção ainda é a base acima. Após promover, conferir artefatos e sessão autenticada; abrir os filtros da Cadência e o editor semanal sem salvar alterações em treinos reais. Registrar IDs e resultados abaixo.

Em caso de divergência, não promover; preservar os logs e corrigir o candidato. O deploy anterior permanece a referência para comparação e recuperação controlada.

## Gate final aprovado

- Segunda suíte completa: **359 arquivos / 3.254 testes aprovados, zero falhas**, saída 0, duração 634,84s. Os dois arquivos de testes corrigidos passaram nessa execução.
- Primeira execução identificou 11 falhas de testes herdados: simulador de canvas incompleto/expectativa anterior ao contrato visual publicado em `bd310dc` e dependência do armazenamento global do Node. Corrigidos somente os testes: contexto 2D completo, guardas separados para fundo padrão/explícito/desativado e `Storage` isolado por teste. Nenhum ajuste no login ou renderizador da aplicação.
- Dez casos SQL são opt-in na suíte padrão. Dois de governança foram executados separadamente em PGlite e passaram. Oito casos de metodologia/recuperação dependem de Docker local, indisponível no teste limitado de prontidão; não foram ativados nem houve reinicialização de serviços compartilhados. Não há mudanças de banco nesta entrega. As 11 verificações SQL específicas da Cadência foram executadas e aprovadas.
- TypeScript final novamente aprovado, lint dos testes corrigidos sem erros, revisão independente novamente aprovada em `1d3cf58`. O pacote de produção permanece o mesmo: apenas testes e documentação foram ajustados após o build.
