-- Vazamento entre empresas nas regras de acesso (RLS) — correção.
--
-- 47 políticas filtravam assim:  X.company_id IN (SELECT X.company_id FROM user_roles WHERE ...)
-- user_roles não tem company_id, então a subconsulta devolve a empresa da PRÓPRIA linha: a
-- regra só perguntava "tenho algum papel?", nunca "sou desta empresa?". Confirmado em produção
-- (15/12/2026): o treinador de outra empresa via os 19 modelos de treino privados da BN e a
-- política ALL de workout_templates o deixaria editar/apagar.
--
-- Correção: troca só a cabeça da subconsulta por "empresas onde sou membro (company_members),
-- ou todas se sou master". O WHERE original (meu usuário + lista de papéis) fica intacto,
-- então quem não tinha o papel exigido continua sem acesso.
-- A subconsulta deixa de depender da linha (vira um conjunto calculado 1x por consulta).
--
-- Só reduz acesso indevido: a migração termina com asserções e aborta se sobrar alguma
-- subconsulta do padrão antigo.

-- Empresas onde o usuário logado é membro (qualquer papel, inclusive aluno), ou todas se for
-- master (mesma regra de is_company_staff). SECURITY DEFINER porque alunos não leem
-- company_members nem companies pela RLS, e a regra não pode depender disso.
create or replace function public.rls_member_company_ids()
returns setof uuid
language sql stable security definer
set search_path = ''
rows 3
as $$
  select cm.company_id from public.company_members cm where cm.user_id = auth.uid()
  union
  select c.id from public.companies c where public.has_role(auth.uid(), 'master'::public.app_role);
$$;
revoke all on function public.rls_member_company_ids() from public, anon;
grant execute on function public.rls_member_company_ids() to authenticated, service_role;

do $mig$
declare
  p record;
  v_pat constant text := 'SELECT \w+\.company_id\s+FROM user_roles\s+WHERE ';
  v_new constant text := 'SELECT m.id FROM (public.user_roles CROSS JOIN public.rls_member_company_ids() m(id)) WHERE ';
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
       and coalesce(qual, '') || ' ' || coalesce(with_check, '') ~ v_pat
  loop
    v_using := regexp_replace(p.qual, v_pat, v_new, 'g');
    v_check := regexp_replace(p.with_check, v_pat, v_new, 'g');
    v_sql := format('alter policy %I on %I.%I', p.policyname, p.schemaname, p.tablename);
    if v_using is not null then v_sql := v_sql || ' using (' || v_using || ')'; end if;
    if v_check is not null then v_sql := v_sql || ' with check (' || v_check || ')'; end if;
    execute v_sql;
    v_count := v_count + 1;
  end loop;

  select count(*) into v_left
    from pg_policies
   where schemaname = 'public'
     and coalesce(qual, '') || ' ' || coalesce(with_check, '') ~ 'SELECT \w+\.company_id\s+FROM user_roles';
  if v_left <> 0 then
    raise exception 'rls_tenant: % políticas ainda com o padrão antigo', v_left;
  end if;
  if v_count < 40 then
    raise exception 'rls_tenant: esperava 40+ políticas, corrigiu %', v_count;
  end if;
  raise notice 'rls_tenant: % políticas corrigidas', v_count;
end
$mig$;
