-- Resolution is independent from replies, read receipts and WhatsApp reactions.
-- No backfill: existing pending and historical reviewed records remain intact.
create table public.workout_feedback_resolutions (
  feedback_id uuid primary key references public.workout_feedback(id),
  company_id uuid not null,
  student_id uuid not null,
  resolved_at timestamptz not null default now(),
  resolved_by uuid not null,
  resolution_note text not null check (char_length(btrim(resolution_note)) between 15 and 1500)
);
alter table public.workout_feedback_resolutions enable row level security;
revoke all on public.workout_feedback_resolutions from public, anon, authenticated, service_role;
grant select on public.workout_feedback_resolutions to authenticated;
create policy "Permitted staff read explicit feedback resolutions"
  on public.workout_feedback_resolutions for select to authenticated
  using (public.is_company_staff(auth.uid(), company_id)
    and public.can_read_staff_student(company_id, student_id));

create function public.resolve_workout_feedback(
  _company_id uuid, _feedback_id uuid, _resolution_note text, _training_reviewed boolean
) returns public.workout_feedback_resolutions
language plpgsql security definer set search_path = ''
as $$
declare
  v_feedback public.workout_feedback%rowtype;
  v_resolution public.workout_feedback_resolutions%rowtype;
  v_note text := btrim(coalesce(_resolution_note, ''));
begin
  if auth.uid() is null or _company_id is null then
    raise exception 'Authentication and company required' using errcode = '42501';
  end if;
  -- Scope the lock to the requested company. Authorization also applies to replays.
  select * into v_feedback from public.workout_feedback
    where id = _feedback_id and company_id = _company_id for update;
  if not found or not public.is_company_staff(auth.uid(), _company_id)
    or not public.can_manage_staff_student(_company_id, v_feedback.student_id) then
    raise exception 'Feedback unavailable or forbidden' using errcode = '42501';
  end if;
  if _training_reviewed is distinct from true or char_length(v_note) not between 15 and 1500
     or v_note !~ '[[:alpha:]]' then
    raise exception 'Confirme a revisão do treino e descreva a providência (15 a 1500 caracteres)' using errcode = '22023';
  end if;
  select * into v_resolution from public.workout_feedback_resolutions where feedback_id = _feedback_id;
  if found then return v_resolution; end if;
  -- Preserve historical reaction review status. It is not a new resolution.
  if exists (select 1 from public.workout_feedback_whatsapp_origins
    where feedback_id = _feedback_id and reviewed_at is not null) then
    raise exception 'Feedback já revisado no histórico' using errcode = '22023';
  end if;
  if not (coalesce(jsonb_typeof(v_feedback.pain_areas) = 'array'
       and jsonb_array_length(case when jsonb_typeof(v_feedback.pain_areas) = 'array'
         then v_feedback.pain_areas else '[]'::jsonb end) > 0, false)
    or exists (select 1 from public.workout_feedback_whatsapp_origins
      where feedback_id = _feedback_id and company_id = _company_id
        and student_id = v_feedback.student_id and needs_adjustment)) then
    raise exception 'Feedback não requer resolução de ajuste' using errcode = '22023';
  end if;
  insert into public.workout_feedback_resolutions
    (feedback_id, company_id, student_id, resolved_by, resolution_note)
    values (_feedback_id, _company_id, v_feedback.student_id, auth.uid(), v_note)
    returning * into v_resolution;
  return v_resolution;
end;
$$;
revoke all on function public.resolve_workout_feedback(uuid, uuid, text, boolean) from public, anon, service_role;
grant execute on function public.resolve_workout_feedback(uuid, uuid, text, boolean) to authenticated;

-- Keep dashboard IO proportional to pending work, never to all historical replies.
create index workout_feedback_unreplied_queue_idx on public.workout_feedback(company_id, created_at desc, id)
  where trainer_replied_at is null;
create index workout_feedback_replied_pain_queue_idx on public.workout_feedback(company_id, created_at desc, id)
  where trainer_replied_at is not null and jsonb_typeof(pain_areas) = 'array' and pain_areas <> '[]'::jsonb;
create index workout_feedback_adjustment_origin_idx on public.workout_feedback_whatsapp_origins(company_id, feedback_id)
  where needs_adjustment and reviewed_at is null;

create function public.pending_workout_feedback(
  _company_id uuid, _student_ids uuid[] default null, _offset integer default 0, _limit integer default 500
) returns table (
  id uuid, student_id uuid, workout_title text, created_at timestamptz,
  pain_areas jsonb, trainer_replied_at timestamptz, students jsonb, needs_adjustment boolean
)
language sql stable security invoker set search_path = ''
as $$
  with candidate as (
    select f.* from public.workout_feedback f
      where f.company_id = _company_id and f.trainer_replied_at is null
    union all
    select f.* from public.workout_feedback f
      where f.company_id = _company_id and f.trainer_replied_at is not null
        and jsonb_typeof(f.pain_areas) = 'array' and f.pain_areas <> '[]'::jsonb
    union all
    select f.* from public.workout_feedback_whatsapp_origins o
      join public.workout_feedback f on f.id = o.feedback_id and f.company_id = o.company_id
      where o.company_id = _company_id and o.needs_adjustment and o.reviewed_at is null
        and f.trainer_replied_at is not null
        and not (coalesce(jsonb_typeof(f.pain_areas) = 'array' and f.pain_areas <> '[]'::jsonb, false))
  )
  select f.id, f.student_id, f.workout_title, f.created_at, f.pain_areas, f.trainer_replied_at,
    jsonb_build_object('full_name', s.full_name),
    (coalesce(jsonb_typeof(f.pain_areas) = 'array' and f.pain_areas <> '[]'::jsonb, false)
      or exists(select 1 from public.workout_feedback_whatsapp_origins a
        where a.feedback_id = f.id and a.company_id = f.company_id and a.needs_adjustment))
  from candidate f join public.students s on s.id = f.student_id and s.company_id = f.company_id
  where auth.uid() is not null and public.is_company_staff(auth.uid(), _company_id)
    and (_student_ids is null or f.student_id = any(_student_ids))
    and not exists (select 1 from public.workout_feedback_whatsapp_origins o
      where o.feedback_id = f.id and o.reviewed_at is not null)
    and not exists (select 1 from public.workout_feedback_resolutions r where r.feedback_id = f.id)
  order by f.created_at desc, f.id
  limit greatest(1, least(coalesce(_limit, 500), 500)) offset greatest(0, coalesce(_offset, 0));
$$;
revoke all on function public.pending_workout_feedback(uuid, uuid[], integer, integer) from public, anon, service_role;
grant execute on function public.pending_workout_feedback(uuid, uuid[], integer, integer) to authenticated;
