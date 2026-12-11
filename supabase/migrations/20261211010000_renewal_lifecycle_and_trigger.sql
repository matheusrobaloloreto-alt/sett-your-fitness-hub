begin;

-- 1) Lifecycle: an enrollment stuck in 'awaiting_training' after training already
--    started never reached 'awaiting_renewal' when its contract ended, so the
--    student stayed "active" with no warning. Apply the same expiry rule as
--    'active'. Refunded/cancelled charges are no longer flipped to OVERDUE.
create or replace function public.process_enrollment_lifecycle()
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_today date := public.current_business_date();
begin
  perform public.advance_training_cycles();

  update public.enrollments e
  set status = 'awaiting_renewal', updated_at = now()
  where e.status in ('active', 'awaiting_training')
    and (
      (e.end_date is not null and e.end_date < v_today)
      or (
        e.training_start_date is not null
        and exists (select 1 from public.training_cycles tc where tc.enrollment_id = e.id)
        and not exists (
          select 1 from public.training_cycles tc
          where tc.enrollment_id = e.id and tc.status in ('active', 'pending')
        )
        and (select max(tc.end_date) from public.training_cycles tc where tc.enrollment_id = e.id) < v_today
      )
    );

  update public.students s
  set status = 'awaiting_renewal', updated_at = now()
  where s.status not in ('inactive', 'awaiting_renewal')
    and not exists (
      select 1 from public.enrollments e
      where e.student_id = s.id and e.status in ('active', 'awaiting_training')
    )
    and exists (
      select 1 from public.enrollments e
      where e.student_id = s.id and e.status = 'awaiting_renewal'
    );

  update public.students s
  set status = 'active', updated_at = now()
  where s.status = 'awaiting_renewal'
    and exists (
      select 1 from public.enrollments e
      where e.student_id = s.id and e.status in ('active', 'awaiting_training')
    );

  update public.payments p
  set status = 'OVERDUE', updated_at = now()
  where p.due_date is not null
    and p.due_date < v_today
    and coalesce(p.status, 'PENDING') not in (
      'CONFIRMED', 'RECEIVED', 'RECEIVED_IN_CASH', 'OVERDUE',
      'REFUNDED', 'REFUND_REQUESTED', 'REFUND_IN_PROGRESS', 'DELETED', 'CANCELLED'
    );

  update public.enrollments e
  set payment_status = 'overdue', updated_at = now()
  where coalesce(e.payment_status, 'pending') not in ('paid', 'overdue')
    and exists (
      select 1 from public.payments p
      where p.enrollment_id = e.id and p.status = 'OVERDUE'
    );

  perform public.process_automation_triggers();
end;
$function$;

-- 2) Renewal reminder trigger. Nothing is sent unless a company creates and
--    activates an automation flow with trigger_type = 'renewal_due'; the flow's
--    own messages are what the student receives. One session per enrollment and
--    stage, ever: 'aviso' (1..notice days before), 'hoje' (end day) and
--    'atrasado' (3..10 days late, so long-expired contracts are not messaged).
create or replace function public.renewal_due_candidates(_today date default public.current_business_date())
returns table (
  company_id uuid, flow_id uuid, chat_id uuid, start_node_id text, student_id uuid, student_name text,
  enrollment_id uuid, end_date date, days_left integer, stage text, plan_name text
)
language sql stable security definer set search_path to 'public'
as $$
  with current_enrollment as (
    select distinct on (e.student_id) e.id, e.student_id, e.company_id, e.end_date, e.plan_id
    from public.enrollments e
    where e.status in ('active', 'awaiting_training', 'awaiting_renewal')
    order by e.student_id,
      case e.status when 'active' then 0 when 'awaiting_training' then 1 else 2 end,
      e.created_at desc, e.id desc
  ), staged as (
    select ce.*, (ce.end_date - _today)::integer as days_left,
      greatest(1, least(90, coalesce((
        select case when cps.settings->'experience'->>'renewal_notice_days' ~ '^\d{1,3}$'
          then (cps.settings->'experience'->>'renewal_notice_days')::integer end
        from public.company_product_settings cps where cps.company_id = ce.company_id
      ), 7))) as notice_days
    from current_enrollment ce
    where ce.end_date is not null
  )
  select f.company_id, f.id, c.id, public.get_automation_start_node(f.id)::text, s.id, s.full_name,
    st.id, st.end_date, st.days_left,
    case when st.days_left > 0 then 'aviso' when st.days_left = 0 then 'hoje' else 'atrasado' end,
    p.name
  from staged st
  join public.students s on s.id = st.student_id and s.company_id = st.company_id
  join public.automation_flows f on f.company_id = st.company_id and f.is_active and f.trigger_type = 'renewal_due'
  join public.whatsapp_chats c on c.company_id = st.company_id and c.student_id = s.id
  left join public.plans p on p.id = st.plan_id
  where coalesce(s.status, '') in ('active', 'awaiting_training', 'awaiting_renewal')
    and (st.days_left between 1 and st.notice_days or st.days_left = 0 or st.days_left between -10 and -3)
    and not exists (
      select 1 from public.payments pay
      where pay.renewal_of_enrollment_id = st.id
        and pay.status in ('CONFIRMED', 'RECEIVED', 'RECEIVED_IN_CASH')
    );
$$;

revoke all on function public.renewal_due_candidates(date) from public, anon, authenticated;

do $migration$
declare
  definition text := pg_get_functiondef('public.process_automation_triggers()'::regprocedure);
  declare_marker text := 'v_weekly_contact integer := 0; v_abandoned integer := 0;';
  return_marker text := 'return jsonb_build_object(''no_workout_7d'',v_no_workout,';
  renewal_block text := $block$
  with candidates as (
    select * from public.renewal_due_candidates()
  ), inserted as (
    insert into public.flow_sessions(flow_id,chat_id,current_node_id,status,context,started_at,last_activity_at,created_at,updated_at)
    select distinct on (c.flow_id, c.student_id) c.flow_id,c.chat_id,c.start_node_id,'active',
      jsonb_build_object('trigger_type','renewal_due','automation_key','renewal_due:'||c.enrollment_id::text||':'||c.stage,
        'student_id',c.student_id,'student_name',c.student_name,'enrollment_id',c.enrollment_id,'renewal_stage',c.stage,
        'prazo',c.days_left,'dias_restantes',greatest(c.days_left,0),'dias_atraso',greatest(-c.days_left,0),
        'vencimento',to_char(c.end_date,'DD/MM/YYYY'),'plano',coalesce(c.plan_name,'')),
      now(),now(),now(),now()
    from candidates c
    where c.start_node_id is not null
      and not exists(select 1 from public.flow_sessions fs where fs.flow_id=c.flow_id
        and fs.context->>'automation_key'='renewal_due:'||c.enrollment_id::text||':'||c.stage)
    order by c.flow_id, c.student_id, c.chat_id
    returning 1
  ) select count(*) into v_renewal from inserted;

  $block$;
begin
  if strpos(definition, 'renewal_due_candidates') > 0 then
    raise notice 'renewal_due trigger already installed';
    return;
  end if;
  if strpos(definition, declare_marker) = 0 or strpos(definition, return_marker) = 0 then
    raise exception 'process_automation_triggers definition changed; renewal trigger not applied';
  end if;
  definition := replace(definition, declare_marker, declare_marker || ' v_renewal integer := 0;');
  definition := replace(definition, return_marker, renewal_block || 'return jsonb_build_object(''renewal_due'',v_renewal,''no_workout_7d'',v_no_workout,');
  execute definition;
end;
$migration$;

commit;
