-- Tenant-safe editing for deterministic running/swimming/cycling plans.
-- Authorization and row ownership are repeated server-side so a forged client
-- cannot edit another student's plan by changing an identifier.

create or replace function public.update_running_plan_draft(
  _plan_id uuid,
  _student_id uuid,
  _company_id uuid,
  _plan jsonb
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
  v_existing public.running_plans%rowtype;
  v_duration integer;
  v_warnings text[];
begin
  if v_actor is null then
    raise exception 'Sessão expirada.' using errcode = '42501';
  end if;
  if _plan is null or jsonb_typeof(_plan) <> 'object' then
    raise exception 'Plano inválido.' using errcode = '22023';
  end if;

  select rp.* into v_existing
  from public.running_plans rp
  where rp.id = _plan_id
    and rp.student_id = _student_id
    and rp.company_id = _company_id
  for update;

  if not found then
    raise exception 'Plano não encontrado para este aluno e empresa.' using errcode = 'P0002';
  end if;
  if not public.is_company_staff(v_actor, _company_id) then
    raise exception 'Sem permissão para editar este plano.' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.students s
    where s.id = _student_id and s.company_id = _company_id
  ) then
    raise exception 'Aluno não pertence à empresa do plano.' using errcode = '42501';
  end if;
  if nullif(btrim(_plan->>'sport'), '') is distinct from v_existing.sport then
    raise exception 'A modalidade de um plano existente não pode ser alterada.' using errcode = '22023';
  end if;
  if jsonb_typeof(_plan->'weeks') <> 'array' or jsonb_array_length(_plan->'weeks') = 0 then
    raise exception 'O plano precisa conter ao menos uma semana.' using errcode = '22023';
  end if;

  v_duration := case
    when coalesce(_plan->>'duration_weeks', '') ~ '^[0-9]+$'
      then greatest(1, least(52, (_plan->>'duration_weeks')::integer))
    else v_existing.duration_weeks
  end;
  v_warnings := case
    when jsonb_typeof(_plan->'warnings') = 'array'
      then array(select jsonb_array_elements_text(_plan->'warnings'))
    else coalesce(v_existing.warnings, array[]::text[])
  end;

  update public.running_plans
  set
    plan_name = coalesce(nullif(btrim(_plan->>'plan_name'), ''), v_existing.plan_name),
    goal = coalesce(nullif(btrim(_plan->>'goal'), ''), v_existing.goal),
    duration_weeks = v_duration,
    model = coalesce(nullif(btrim(_plan->>'model'), ''), v_existing.model),
    weeks = _plan->'weeks',
    fc_zones = case when jsonb_typeof(_plan->'fc_zones') = 'object' then _plan->'fc_zones' else v_existing.fc_zones end,
    safety_check = case when jsonb_typeof(_plan->'safety_check') = 'object' then _plan->'safety_check' else v_existing.safety_check end,
    general_tips = coalesce(_plan->>'general_tips', v_existing.general_tips),
    warnings = v_warnings,
    complementary_strength = case when jsonb_typeof(_plan->'complementary_strength') = 'array' then _plan->'complementary_strength' else v_existing.complementary_strength end,
    nutrition_alert = coalesce(_plan->>'nutrition_alert', v_existing.nutrition_alert),
    updated_at = now()
  where id = v_existing.id;

  return v_existing.id;
end;
$$;

revoke all on function public.update_running_plan_draft(uuid, uuid, uuid, jsonb) from public, anon;
grant execute on function public.update_running_plan_draft(uuid, uuid, uuid, jsonb) to authenticated;

comment on function public.update_running_plan_draft(uuid, uuid, uuid, jsonb) is
  'Staff-only tenant-scoped editor for generated cardio plans. Requires matching plan, student and company IDs.';
