-- Secretária = mesmas permissões do treinador, por enquanto (pedido do Matheus, 15/12/2026).
-- Onde o banco libera acesso a 'trainer', passa a liberar também a 'secretary'.
-- Fica DE FORA o que é específico de professor: vínculo de treinador ao aluno
-- (enforce_student_staff_assignment, get_company_student_staff_directory), governança e
-- has_staff_permission/set_staff_permission (dashboard completo para treinadores).
-- Cada troca exige exatamente uma ocorrência do texto atual; se produção divergir, a
-- migração aborta inteira. Inclui também as funções em commercial_private (cadastro fiscal,
-- cadência de contato, condições semanais e painel da empresa).

do $mig$
declare
  r record;
  v_oid oid;
  v_def text;
  v_hits int;
begin
  for r in
    select * from (values
      ('public', 'agenda_availability_staff',
       $o$public.has_role(auth.uid(),'trainer'::public.app_role)$o$,
       $n$public.has_role(auth.uid(),'trainer'::public.app_role) or public.has_role(auth.uid(),'secretary'::public.app_role)$n$),
      ('public', 'operations_staff',
       $o$public.has_role(auth.uid(),'trainer'::public.app_role)$o$,
       $n$public.has_role(auth.uid(),'trainer'::public.app_role) or public.has_role(auth.uid(),'secretary'::public.app_role)$n$),
      ('public', 'is_company_staff',
       $o$'trainer'::public.app_role
$o$,
       $n$'trainer'::public.app_role,
              'secretary'::public.app_role
$n$),
      ('public', 'claim_student_login_access_v1',
       $o$('admin','master','coordinator','trainer')$o$,
       $n$('admin','master','coordinator','trainer','secretary')$n$),
      ('public', 'get_user_role',
       $o$WHEN 'trainer' THEN 4 WHEN 'student' THEN 5$o$,
       $n$WHEN 'trainer' THEN 4 WHEN 'secretary' THEN 5 WHEN 'student' THEN 6$n$),
      ('public', 'save_company_automation_graph',
       $o$ur.role in ('coordinator'::public.app_role,'trainer'::public.app_role)$o$,
       $n$ur.role in ('coordinator'::public.app_role,'trainer'::public.app_role,'secretary'::public.app_role)$n$),
      ('public', 'can_edit_company_appearance',
       $o$or (permission.role = 'trainer' and public.has_role(auth.uid(), 'trainer'::public.app_role))$o$,
       $n$or (permission.role = 'trainer' and public.has_role(auth.uid(), 'trainer'::public.app_role))
          or (permission.role = 'secretary' and public.has_role(auth.uid(), 'secretary'::public.app_role))$n$),
      -- Cadastro fiscal / conversão de lead (prepare_registration_link_atomic, convert_lead_to_fiscal_atomic).
      ('commercial_private', 'registration_actor_allowed',
       $o$public.has_role(_actor,'trainer'::public.app_role)$o$,
       $n$public.has_role(_actor,'trainer'::public.app_role) or public.has_role(_actor,'secretary'::public.app_role)$n$),
      -- Cadência de contato (cartões de conversas sem resposta) e condições semanais.
      ('commercial_private', 'contact_cadence_message_times',
       $o$actor.role in ('trainer', 'coordinator')$o$,
       $n$actor.role in ('trainer', 'coordinator', 'secretary')$n$),
      ('public', 'operational_contact_cadence_status',
       $o$ARRAY['trainer'::app_role, 'coordinator'::app_role]$o$,
       $n$ARRAY['trainer'::app_role, 'coordinator'::app_role, 'secretary'::app_role]$n$),
      ('commercial_private', 'guard_weekly_contact_conditions_write',
       $o$ur.role in ('coordinator', 'trainer')$o$,
       $n$ur.role in ('coordinator', 'trainer', 'secretary')$n$),
      -- Painel da empresa: acesso e nomes da equipe.
      ('commercial_private', 'get_company_dashboard_snapshot',
       $o$ur.role in ('admin'::public.app_role, 'coordinator'::public.app_role, 'trainer'::public.app_role)$o$,
       $n$ur.role in ('admin'::public.app_role, 'coordinator'::public.app_role, 'trainer'::public.app_role, 'secretary'::public.app_role)$n$),
      ('commercial_private', 'get_company_dashboard_snapshot',
       $o$ur.role in ('admin','coordinator','trainer')$o$,
       $n$ur.role in ('admin','coordinator','trainer','secretary')$n$)
    ) as t(schema_name, fn, old_text, new_text)
  loop
    select p.oid into strict v_oid
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = r.schema_name and p.proname = r.fn;
    v_def := pg_get_functiondef(v_oid);
    v_hits := (length(v_def) - length(replace(v_def, r.old_text, ''))) / length(r.old_text);
    if v_hits <> 1 then
      raise exception 'secretary_migration: % tem % ocorrências do texto esperado', r.fn, v_hits;
    end if;
    execute replace(v_def, r.old_text, r.new_text);
  end loop;
end
$mig$;

-- Regras de acesso (RLS) que citam 'trainer'::app_role: acrescenta 'secretary' ao lado.
do $mig$
declare
  p record;
  v_count int := 0;
  v_using text;
  v_check text;
  v_sql text;
begin
  for p in
    select schemaname, tablename, policyname, qual, with_check
      from pg_policies
     where coalesce(qual, '') || coalesce(with_check, '') ~ '''trainer''::app_role'
  loop
    v_using := p.qual;
    v_check := p.with_check;
    v_using := regexp_replace(v_using, 'has_role\(auth\.uid\(\), ''trainer''::app_role\)',
      'has_role(auth.uid(), ''trainer''::app_role) OR has_role(auth.uid(), ''secretary''::app_role)', 'g');
    v_using := regexp_replace(v_using, '''trainer''::app_role([,\]])', '''trainer''::app_role, ''secretary''::app_role\1', 'g');
    v_check := regexp_replace(v_check, 'has_role\(auth\.uid\(\), ''trainer''::app_role\)',
      'has_role(auth.uid(), ''trainer''::app_role) OR has_role(auth.uid(), ''secretary''::app_role)', 'g');
    v_check := regexp_replace(v_check, '''trainer''::app_role([,\]])', '''trainer''::app_role, ''secretary''::app_role\1', 'g');
    if coalesce(v_using, '') || coalesce(v_check, '') !~ '''secretary''::app_role' then
      raise exception 'secretary_migration: política %.% sem troca reconhecida', p.tablename, p.policyname;
    end if;
    v_sql := format('alter policy %I on %I.%I', p.policyname, p.schemaname, p.tablename);
    if v_using is not null then v_sql := v_sql || ' using (' || v_using || ')'; end if;
    if v_check is not null then v_sql := v_sql || ' with check (' || v_check || ')'; end if;
    execute v_sql;
    v_count := v_count + 1;
  end loop;
  if v_count <> 23 then
    raise exception 'secretary_migration: esperava 23 políticas, encontrou %', v_count;
  end if;
end
$mig$;

-- Sessões de presença da equipe aceitam o novo papel.
alter table public.staff_sessions drop constraint staff_sessions_role_check;
alter table public.staff_sessions add constraint staff_sessions_role_check
  check (role = any (array['master'::public.app_role, 'admin'::public.app_role,
    'coordinator'::public.app_role, 'trainer'::public.app_role, 'secretary'::public.app_role]));

-- Matriz de módulos por papel: a secretária começa com a mesma configuração do treinador
-- em cada empresa. Depois o admin ajusta na tela de Equipe sem afetar os treinadores.
insert into public.role_permissions (company_id, role, module, enabled)
select company_id, 'secretary', module, enabled
  from public.role_permissions
 where role = 'trainer'
on conflict (company_id, role, module) do nothing;
