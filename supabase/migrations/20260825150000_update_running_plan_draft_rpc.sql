-- Tenant-safe editing for deterministic running/swimming/cycling plans.
-- Authorization and row ownership are repeated server-side so a forged client
-- cannot edit another student's plan by changing an identifier.
-- Deploy order: apply this function first, then publish the UI. Rollback the UI
-- first; afterward this function can be revoked/dropped without touching data.

create or replace function public.update_running_plan_draft(
  _plan_id uuid,
  _student_id uuid,
  _company_id uuid,
  _plan jsonb
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor uuid := auth.uid();
  v_existing public.running_plans%rowtype;
  v_duration integer;
  v_warnings text[];
  v_sport text := nullif(btrim(_plan->>'sport'), '');
  v_week jsonb;
  v_session jsonb;
  v_sessions_out jsonb;
  v_weeks jsonb := '[]'::jsonb;
  v_warmup numeric;
  v_main numeric;
  v_cooldown numeric;
  v_session_total numeric;
  v_week_total numeric;
  v_week_distance numeric;
  v_distance numeric;
  v_has_distance boolean;
begin
  if v_actor is null then
    raise exception 'Sessão expirada.' using errcode = '42501';
  end if;
  if _plan is null or jsonb_typeof(_plan) <> 'object' then
    raise exception 'Plano inválido.' using errcode = '22023';
  end if;
  if pg_column_size(_plan) > 1048576 then
    raise exception 'Plano excede o limite de 1 MB.' using errcode = '22023';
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
  if v_sport not in ('corrida', 'natacao', 'ciclismo') then
    raise exception 'Modalidade inválida.' using errcode = '22023';
  end if;
  if char_length(coalesce(_plan->>'plan_name', '')) > 200
     or char_length(coalesce(_plan->>'goal', '')) > 1000
     or char_length(coalesce(_plan->>'general_tips', '')) > 10000
     or char_length(coalesce(_plan->>'nutrition_alert', '')) > 5000 then
    raise exception 'Um dos textos do plano excede o limite permitido.' using errcode = '22023';
  end if;
  if jsonb_typeof(_plan->'weeks') <> 'array'
     or jsonb_array_length(_plan->'weeks') not between 1 and 52 then
    raise exception 'O plano precisa conter entre 1 e 52 semanas.' using errcode = '22023';
  end if;
  if jsonb_typeof(_plan->'warnings') <> 'array'
     or jsonb_array_length(_plan->'warnings') > 50
     or exists (
       select 1 from jsonb_array_elements(_plan->'warnings') item
       where jsonb_typeof(item) <> 'string' or char_length(item #>> '{}') > 1000
     ) then
    raise exception 'Alertas inválidos ou acima do limite.' using errcode = '22023';
  end if;
  if jsonb_typeof(_plan->'complementary_strength') <> 'array'
     or jsonb_array_length(_plan->'complementary_strength') > 50 then
    raise exception 'Força complementar inválida ou acima do limite.' using errcode = '22023';
  end if;
  if jsonb_typeof(_plan->'fc_zones') <> 'object'
     or jsonb_typeof(_plan->'safety_check') <> 'object' then
    raise exception 'Zonas de FC ou verificação de segurança inválidas.' using errcode = '22023';
  end if;

  -- Recalcula os agregados a partir das sessões. O próximo ciclo usa estes
  -- volumes, então nunca aceitamos os totais semanais enviados pelo cliente.
  for v_week in select value from jsonb_array_elements(_plan->'weeks') loop
    if jsonb_typeof(v_week) <> 'object'
       or jsonb_typeof(v_week->'sessions') <> 'array'
       or jsonb_array_length(v_week->'sessions') not between 1 and 14 then
      raise exception 'Cada semana precisa conter entre 1 e 14 sessões.' using errcode = '22023';
    end if;
    if char_length(coalesce(v_week->>'focus', '')) > 1000 then
      raise exception 'Foco semanal acima do limite.' using errcode = '22023';
    end if;

    v_sessions_out := '[]'::jsonb;
    v_week_total := 0;
    v_week_distance := 0;
    v_has_distance := false;
    for v_session in select value from jsonb_array_elements(v_week->'sessions') loop
      if jsonb_typeof(v_session) <> 'object'
         or nullif(btrim(v_session->>'day'), '') is null
         or nullif(btrim(v_session->>'title'), '') is null
         or char_length(v_session->>'day') > 80
         or char_length(v_session->>'title') > 200
         or char_length(coalesce(v_session->>'type', '')) > 100
         or char_length(coalesce(v_session->>'zone', '')) > 40
         or char_length(coalesce(v_session->>'fc_target', '')) > 120
         or char_length(coalesce(v_session->>'intervals', '')) > 2000
         or char_length(coalesce(v_session->>'notes', '')) > 5000 then
        raise exception 'Sessão sem campos mínimos ou acima do limite.' using errcode = '22023';
      end if;
      if jsonb_typeof(v_session->'warmup_min') <> 'number'
         or jsonb_typeof(v_session->'main_min') <> 'number'
         or jsonb_typeof(v_session->'cooldown_min') <> 'number' then
        raise exception 'Duração da sessão precisa ser numérica.' using errcode = '22023';
      end if;

      v_warmup := (v_session->>'warmup_min')::numeric;
      v_main := (v_session->>'main_min')::numeric;
      v_cooldown := (v_session->>'cooldown_min')::numeric;
      if v_warmup not between 0 and 1440
         or v_main not between 0 and 1440
         or v_cooldown not between 0 and 1440
         or v_warmup + v_main + v_cooldown > 1440 then
        raise exception 'Duração da sessão fora do limite.' using errcode = '22023';
      end if;
      v_session_total := v_warmup + v_main + v_cooldown;

      if v_session ? 'distance_km' and v_session->'distance_km' <> 'null'::jsonb then
        if jsonb_typeof(v_session->'distance_km') <> 'number' then
          raise exception 'Distância precisa ser numérica.' using errcode = '22023';
        end if;
        v_distance := (v_session->>'distance_km')::numeric;
        if v_distance not between 0 and 1000 then
          raise exception 'Distância fora do limite.' using errcode = '22023';
        end if;
        v_week_distance := v_week_distance + v_distance;
        v_has_distance := true;
      end if;

      v_session := jsonb_set(v_session, '{total_min}', to_jsonb(v_session_total), true);
      v_sessions_out := v_sessions_out || jsonb_build_array(v_session);
      v_week_total := v_week_total + v_session_total;
    end loop;

    v_week := jsonb_set(v_week, '{sessions}', v_sessions_out, true);
    v_week := jsonb_set(v_week, '{volume_hours}', to_jsonb(round(v_week_total / 60.0, 1)), true);
    v_week := jsonb_set(
      v_week,
      '{volume_km}',
      case when v_sport = 'natacao' or not v_has_distance
        then 'null'::jsonb
        else to_jsonb(round(v_week_distance, 1))
      end,
      true
    );
    v_weeks := v_weeks || jsonb_build_array(v_week);
  end loop;

  select rp.* into v_existing
  from public.running_plans rp
  where rp.id = _plan_id
    and rp.student_id = _student_id
    and rp.company_id = _company_id
  for update;

  if not found then
    raise exception 'Plano não encontrado para este aluno e empresa.' using errcode = 'P0002';
  end if;
  if v_sport is distinct from v_existing.sport then
    raise exception 'A modalidade de um plano existente não pode ser alterada.' using errcode = '22023';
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
    weeks = v_weeks,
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
