-- Desempenho das regras de acesso (RLS) — mesma regra de QUEM vê O QUÊ, outra forma.
--
-- Problema (medido em produção em 15/12/2026): as políticas chamavam funções de permissão
-- LINHA A LINHA (is_company_staff, company_feature_allowed, has_role, can_manage_staff_student,
-- is_student_owner, whatsapp_auxiliary_allowed...). Ex.: listar 434 conversas do WhatsApp
-- custava 257 ms, 182 ms só em company_feature_allowed (0,42 ms por linha).
--
-- Solução: cada pergunta "o usuário logado pode?" vira um CONJUNTO calculado uma vez por
-- consulta (InitPlan / hashed SubPlan) e cada linha só faz uma busca em hash:
--   is_company_staff(auth.uid(), X)        -> X IN (empresas onde sou equipe)  [+ ramo master]
--   company_feature_allowed(X, f)          -> X IN (empresas com o recurso f liberado p/ mim)
--   is_student_owner(auth.uid(), C, S)     -> (C,S) IN (meus cadastros de aluno)
--   can_manage/can_read_staff_student(C,S) -> (C,S) IN (alunos das empresas onde sou equipe)
--   can_manage_staff_student_financial     -> (C,S) IN (alunos cujo financeiro posso gerir)
--   is_student_company_staff(auth.uid(),S) -> S IN (alunos das empresas onde sou equipe)
--   whatsapp_auxiliary_allowed(...)        -> pares (conversa,etiqueta)/(fluxo,conversa) liberados
--   company_feature_flow_allowed(F)        -> F IN (fluxos de empresas com hasAutomation)
--   has_role(auth.uid(), r)                -> ( SELECT has_role(auth.uid(), r) )   (1x por consulta)
--   auth.uid() / current_business_date()   -> ( SELECT ... )                       (1x por consulta)
--
-- Equivalência: os conjuntos reaproveitam as próprias funções originais (is_company_staff,
-- company_feature_allowed, has_role) sobre as 3 empresas/vínculos, então a secretária (migração
-- 20261215120100, que roda ANTES desta) entra automaticamente. Nenhuma política usa essas
-- funções sob NOT/=/IS, então NULL (X nulo no IN) continua valendo "negado", como o false
-- original. A prova linha a linha por papel está no PR (docs/project/rls-perf-20261215.md).
--
-- Quem mudar uma regra de acesso no futuro deve mudar a função rls_* correspondente: as
-- políticas reescritas não chamam mais can_manage_staff_student & cia.
--
-- A reescrita é textual sobre pg_policies (schema public) e termina com asserções: se sobrar
-- qualquer chamada por linha, a migração aborta inteira.

-- 1) Conjuntos por consulta ---------------------------------------------------------------

create or replace function public.rls_staff_company_ids()
returns setof uuid
language sql stable security definer
set search_path = ''
rows 3
as $$
  -- Mesma regra de is_company_staff(auth.uid(), empresa). Inclui vínculos em company_members
  -- para não depender de FK; o ramo "master vê qualquer company_id não nulo" fica na política.
  select c.id from public.companies c
   where public.is_company_staff(auth.uid(), c.id)
  union
  select cm.company_id from public.company_members cm
   where cm.user_id = auth.uid()
     and public.is_company_staff(auth.uid(), cm.company_id);
$$;

create or replace function public.rls_feature_company_ids(_feature text)
returns setof uuid
language sql stable security definer
set search_path = ''
rows 3
as $$
  -- company_feature_allowed só é verdadeira para empresas existentes (effective_features
  -- lê public.companies), então percorrer companies é exato.
  select c.id from public.companies c
   where public.company_feature_allowed(c.id, _feature);
$$;

create or replace function public.rls_own_student_keys()
returns table(company_id uuid, student_id uuid)
language sql stable security definer
set search_path = ''
rows 2
as $$
  -- is_student_owner(auth.uid(), C, S): existe aluno S da empresa C com user_id = eu.
  select s.company_id, s.id from public.students s
   where s.user_id = auth.uid();
$$;

create or replace function public.rls_staff_student_keys()
returns table(company_id uuid, student_id uuid)
language sql stable security definer
set search_path = ''
rows 100
as $$
  -- can_manage_staff_student(C,S) = can_read_staff_student(C,S):
  -- aluno S existe na empresa C e is_company_staff(auth.uid(), C).
  select s.company_id, s.id from public.students s
   where auth.uid() is not null
     and s.company_id is not null
     and (public.has_role(auth.uid(), 'master'::public.app_role)
          or s.company_id in (select public.rls_staff_company_ids()));
$$;

create or replace function public.rls_staff_financial_student_keys()
returns table(company_id uuid, student_id uuid)
language sql stable security definer
set search_path = ''
rows 100
as $$
  -- can_manage_staff_student_financial(C,S): master; ou equipe da empresa C e (admin,
  -- coordenador, treinador responsável pelo aluno ou treinador de matrícula dele na empresa).
  select s.company_id, s.id from public.students s
   where auth.uid() is not null
     and s.company_id is not null
     and (public.has_role(auth.uid(), 'master'::public.app_role)
          or (s.company_id in (select public.rls_staff_company_ids())
              and (public.has_role(auth.uid(), 'admin'::public.app_role)
                   or public.has_role(auth.uid(), 'coordinator'::public.app_role)
                   or s.assigned_trainer_id = auth.uid()
                   or exists (select 1 from public.enrollments e
                               where e.student_id = s.id
                                 and e.company_id = s.company_id
                                 and e.trainer_id = auth.uid()))));
$$;

create or replace function public.rls_whatsapp_label_pairs()
returns table(chat_id uuid, label_id uuid)
language sql stable security definer
set search_path = ''
rows 100
as $$
  -- whatsapp_auxiliary_allowed('labels', conversa, etiqueta): conversa e etiqueta da mesma
  -- empresa X, sou equipe de X e X tem hasWhatsApp.
  select c.id, l.id
    from public.whatsapp_chats c
    join public.whatsapp_labels l on l.company_id = c.company_id
   where c.company_id in (select public.rls_staff_company_ids())
     and c.company_id in (select public.rls_feature_company_ids('hasWhatsApp'));
$$;

create or replace function public.rls_whatsapp_session_flow_ids()
returns setof uuid
language sql stable security definer
set search_path = ''
rows 10
as $$
  -- whatsapp_auxiliary_allowed('sessions', fluxo, conversa) com conversa nula: empresa X do
  -- fluxo, sou equipe de X e X tem hasWhatsApp e hasAutomation.
  select f.id from public.automation_flows f
   where f.company_id in (select public.rls_staff_company_ids())
     and f.company_id in (select public.rls_feature_company_ids('hasWhatsApp'))
     and f.company_id in (select public.rls_feature_company_ids('hasAutomation'));
$$;

create or replace function public.rls_whatsapp_session_pairs()
returns table(flow_id uuid, chat_id uuid)
language sql stable security definer
set search_path = ''
rows 100
as $$
  -- Idem com conversa preenchida: a conversa precisa ser da mesma empresa do fluxo.
  select f.id, c.id
    from public.automation_flows f
    join public.whatsapp_chats c on c.company_id = f.company_id
   where f.id in (select public.rls_whatsapp_session_flow_ids());
$$;

create or replace function public.rls_automation_flow_ids()
returns setof uuid
language sql stable security definer
set search_path = ''
rows 10
as $$
  -- company_feature_flow_allowed(fluxo): empresa do fluxo tem hasAutomation para mim.
  select f.id from public.automation_flows f
   where f.company_id in (select public.rls_feature_company_ids('hasAutomation'));
$$;

-- Mesmo acesso das funções originais: só authenticated e service_role executam.
do $grants$
declare
  fn text;
begin
  foreach fn in array array[
    'public.rls_staff_company_ids()',
    'public.rls_feature_company_ids(text)',
    'public.rls_own_student_keys()',
    'public.rls_staff_student_keys()',
    'public.rls_staff_financial_student_keys()',
    'public.rls_whatsapp_label_pairs()',
    'public.rls_whatsapp_session_flow_ids()',
    'public.rls_whatsapp_session_pairs()',
    'public.rls_automation_flow_ids()'
  ] loop
    execute format('revoke all on function %s from public, anon', fn);
    execute format('grant execute on function %s to authenticated, service_role', fn);
  end loop;
end
$grants$;

-- 2) Reescrita das políticas ---------------------------------------------------------------

create or replace function pg_temp.rls_perf_rewrite(_expr text)
returns text
language plpgsql immutable
as $$
declare
  col constant text := '([a-z_][a-z0-9_]*(?:\.[a-z_][a-z0-9_]*)?)';
  t text := _expr;
begin
  if t is null then
    return null;
  end if;
  -- Normaliza has_role(( SELECT auth.uid() AS uid), r) para a forma comum; depois protege
  -- auth.uid() que já está em subconsulta e marca os que ficam dentro de initplans.
  t := replace(t, 'has_role(( SELECT auth.uid() AS uid), ', 'has_role(auth.uid(), ');
  t := replace(t, '( SELECT auth.uid() AS uid)', '@@WUID@@');

  t := regexp_replace(t, 'is_company_staff\(auth\.uid\(\), ' || col || '\)',
    '(((\1 IS NOT NULL) AND ( SELECT public.has_role(@@RUID@@, ''master''::public.app_role) AS has_role)) OR (\1 IN ( SELECT f.id FROM public.rls_staff_company_ids() f(id))))', 'g');

  t := regexp_replace(t, 'company_feature_allowed\(' || col || ', (''[A-Za-z]+''::text)\)',
    '(\1 IN ( SELECT f.id FROM public.rls_feature_company_ids(\2) f(id)))', 'g');

  t := regexp_replace(t, 'is_student_owner\(auth\.uid\(\), ' || col || ', ' || col || '\)',
    '((\1, \2) IN ( SELECT k.company_id, k.student_id FROM public.rls_own_student_keys() k))', 'g');

  t := regexp_replace(t, 'can_manage_staff_student_financial\(' || col || ', ' || col || '\)',
    '((\1, \2) IN ( SELECT k.company_id, k.student_id FROM public.rls_staff_financial_student_keys() k))', 'g');

  t := regexp_replace(t, 'can_(?:manage|read)_staff_student\(' || col || ', ' || col || '\)',
    '((\1, \2) IN ( SELECT k.company_id, k.student_id FROM public.rls_staff_student_keys() k))', 'g');

  t := regexp_replace(t, 'is_student_company_staff\(auth\.uid\(\), ' || col || '\)',
    '(\1 IN ( SELECT k.student_id FROM public.rls_staff_student_keys() k))', 'g');

  t := regexp_replace(t, 'whatsapp_auxiliary_allowed\(''labels''::text, ' || col || ', ' || col || '\)',
    '((\1, \2) IN ( SELECT p.chat_id, p.label_id FROM public.rls_whatsapp_label_pairs() p))', 'g');

  t := regexp_replace(t, 'whatsapp_auxiliary_allowed\(''sessions''::text, ' || col || ', ' || col || '\)',
    '((\1 IN ( SELECT f.id FROM public.rls_whatsapp_session_flow_ids() f(id))) AND ((\2 IS NULL) OR ((\1, \2) IN ( SELECT p.flow_id, p.chat_id FROM public.rls_whatsapp_session_pairs() p))))', 'g');

  t := regexp_replace(t, 'company_feature_flow_allowed\(' || col || '\)',
    '(\1 IN ( SELECT f.id FROM public.rls_automation_flow_ids() f(id)))', 'g');

  t := regexp_replace(t, 'has_role\(auth\.uid\(\), (''[a-z_]+''::app_role)\)',
    '( SELECT public.has_role(@@RUID@@, \1) AS has_role)', 'g');

  t := replace(t, 'current_business_date()', '( SELECT public.current_business_date() AS current_business_date)');
  t := replace(t, 'auth.uid()', '( SELECT auth.uid() AS uid)');
  t := replace(t, '@@RUID@@', 'auth.uid()');
  t := replace(t, '@@WUID@@', '( SELECT auth.uid() AS uid)');
  return t;
end
$$;

do $mig$
declare
  p record;
  v_using text;
  v_check text;
  v_sql text;
  v_count int := 0;
  v_left int;
begin
  for p in
    select schemaname, tablename, policyname, qual, with_check
      from pg_policies
     where schemaname = 'public'
  loop
    v_using := pg_temp.rls_perf_rewrite(p.qual);
    v_check := pg_temp.rls_perf_rewrite(p.with_check);
    continue when v_using is not distinct from p.qual and v_check is not distinct from p.with_check;
    v_sql := format('alter policy %I on %I.%I', p.policyname, p.schemaname, p.tablename);
    if v_using is not null then v_sql := v_sql || ' using (' || v_using || ')'; end if;
    if v_check is not null then v_sql := v_sql || ' with check (' || v_check || ')'; end if;
    execute v_sql;
    v_count := v_count + 1;
  end loop;

  -- Pós-condição: nenhuma política de public ainda chama as funções por linha. Única exceção
  -- conhecida: staff_sessions confere has_role(eu, role) com o papel vindo da própria linha.
  select count(*) into v_left
    from pg_policies
   where schemaname = 'public'
     and replace(coalesce(qual, '') || ' ' || coalesce(with_check, ''),
                 'has_role(( SELECT auth.uid() AS uid), role)', '') ~
       '(is_company_staff|company_feature_allowed|is_student_owner|can_manage_staff_student|can_read_staff_student|is_student_company_staff|whatsapp_auxiliary_allowed|company_feature_flow_allowed)\(|(?<!SELECT )(?<!SELECT public\.)(has_role|current_business_date)\(|(?<!SELECT )(?<!has_role\()auth\.uid\(\)';
  if v_left <> 0 then
    raise exception 'rls_perf: % políticas ainda com chamada por linha', v_left;
  end if;
  if v_count < 500 then
    raise exception 'rls_perf: esperava reescrever 500+ políticas, reescreveu %', v_count;
  end if;
  raise notice 'rls_perf: % políticas reescritas', v_count;
end
$mig$;

drop function pg_temp.rls_perf_rewrite(text);
