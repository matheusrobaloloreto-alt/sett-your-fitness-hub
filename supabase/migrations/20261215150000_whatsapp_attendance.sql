-- Atendimento na aba de conversas: status + responsável, notas internas,
-- lembretes de retorno e mensagens agendadas. Tudo aditivo.

-- 1) Status do atendimento e responsável pela conversa
alter table public.whatsapp_chats
  add column if not exists attendance_status text not null default 'open',
  add column if not exists assigned_user_id uuid references auth.users(id) on delete set null,
  add column if not exists attendance_updated_at timestamptz,
  add column if not exists attendance_updated_by uuid references auth.users(id) on delete set null;

do $$ begin
  alter table public.whatsapp_chats add constraint whatsapp_chats_attendance_status_check
    check (attendance_status in ('open', 'waiting', 'resolved'));
exception when duplicate_object then null; end $$;

create index if not exists idx_whatsapp_chats_assigned_user
  on public.whatsapp_chats (company_id, assigned_user_id) where assigned_user_id is not null;

create or replace function public.whatsapp_chat_attendance_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.assigned_user_id is not null
     and new.assigned_user_id is distinct from old.assigned_user_id
     and not public.is_company_staff(new.assigned_user_id, new.company_id) then
    raise exception 'whatsapp_assignee_not_staff' using errcode = '22023';
  end if;
  if new.attendance_status is distinct from old.attendance_status
     or new.assigned_user_id is distinct from old.assigned_user_id then
    new.attendance_updated_at := now();
    new.attendance_updated_by := auth.uid();
  elsif auth.uid() is not null then
    -- Colunas de auditoria só mudam junto com status/responsável.
    new.attendance_updated_at := old.attendance_updated_at;
    new.attendance_updated_by := old.attendance_updated_by;
  end if;
  return new;
end $$;

drop trigger if exists whatsapp_chats_attendance_guard on public.whatsapp_chats;
create trigger whatsapp_chats_attendance_guard
  before update of attendance_status, assigned_user_id, attendance_updated_at, attendance_updated_by on public.whatsapp_chats
  for each row execute function public.whatsapp_chat_attendance_guard();

-- Mensagem nova do contato reabre a conversa (não vale para histórico sincronizado
-- nem para mensagens mais antigas que a última mudança de status).
create or replace function public.whatsapp_reopen_attendance_on_incoming()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.whatsapp_chats c
     set attendance_status = 'open'
   where c.id = new.chat_id
     and c.attendance_status <> 'open'
     and (c.attendance_updated_at is null
          or coalesce(new.timestamp, new.created_at) > c.attendance_updated_at);
  return null;
end $$;

drop trigger if exists whatsapp_messages_reopen_attendance on public.whatsapp_messages;
create trigger whatsapp_messages_reopen_attendance
  after insert on public.whatsapp_messages
  for each row
  when (new.source = 'incoming' and new.origin is distinct from 'provider_history_sync')
  execute function public.whatsapp_reopen_attendance_on_incoming();

-- "on delete set null" de um usuário apagado: a referência pode virar nula,
-- mas ninguém consegue apagar a autoria de um usuário que ainda existe.
create or replace function public.whatsapp_attendance_ref_released(_old uuid, _new uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select _new is null and _old is not null
     and not exists (select 1 from auth.users u where u.id = _old);
$$;

-- Guarda comum: company_id vem sempre da conversa.
create or replace function public.whatsapp_attendance_row_company()
returns trigger language plpgsql security definer set search_path = '' as $$
declare chat_company uuid;
begin
  if tg_op = 'UPDATE' and (new.chat_id is distinct from old.chat_id or new.company_id is distinct from old.company_id) then
    raise exception 'whatsapp_attendance_scope_immutable' using errcode = '22023';
  end if;
  select company_id into chat_company from public.whatsapp_chats where id = new.chat_id;
  if chat_company is null then
    raise exception 'whatsapp_attendance_chat_missing' using errcode = '22023';
  end if;
  if new.company_id is not null and new.company_id <> chat_company then
    raise exception 'whatsapp_attendance_company_mismatch' using errcode = '22023';
  end if;
  new.company_id := chat_company;
  return new;
end $$;

-- 2) Notas internas (só a equipe vê; nunca vão para o WhatsApp)
create table if not exists public.whatsapp_chat_notes (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  chat_id uuid not null references public.whatsapp_chats(id) on delete cascade,
  author_id uuid references auth.users(id) on delete set null default auth.uid(),
  body text not null check (char_length(btrim(body)) between 1 and 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_whatsapp_chat_notes_chat on public.whatsapp_chat_notes (chat_id, created_at desc);

create or replace function public.whatsapp_chat_notes_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is not null then
    if tg_op = 'INSERT' then
      new.author_id := auth.uid();
    elsif new.author_id is distinct from old.author_id
          and not public.whatsapp_attendance_ref_released(old.author_id, new.author_id) then
      raise exception 'whatsapp_note_author_immutable' using errcode = '22023';
    end if;
  end if;
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists whatsapp_chat_notes_company on public.whatsapp_chat_notes;
create trigger whatsapp_chat_notes_company before insert or update on public.whatsapp_chat_notes
  for each row execute function public.whatsapp_attendance_row_company();
drop trigger if exists whatsapp_chat_notes_guard on public.whatsapp_chat_notes;
create trigger whatsapp_chat_notes_guard before insert or update on public.whatsapp_chat_notes
  for each row execute function public.whatsapp_chat_notes_guard();

alter table public.whatsapp_chat_notes enable row level security;
drop policy if exists "Staff read chat notes" on public.whatsapp_chat_notes;
create policy "Staff read chat notes" on public.whatsapp_chat_notes for select to authenticated
  using (has_role(auth.uid(), 'master'::app_role)
    or (is_company_staff(auth.uid(), company_id) and company_feature_allowed(company_id, 'hasWhatsApp')));
drop policy if exists "Staff write own chat notes" on public.whatsapp_chat_notes;
create policy "Staff write own chat notes" on public.whatsapp_chat_notes for insert to authenticated
  with check (is_company_staff(auth.uid(), company_id) and company_feature_allowed(company_id, 'hasWhatsApp'));
drop policy if exists "Author or managers edit chat notes" on public.whatsapp_chat_notes;
create policy "Author or managers edit chat notes" on public.whatsapp_chat_notes for update to authenticated
  using (has_role(auth.uid(), 'master'::app_role)
    or (is_company_staff(auth.uid(), company_id) and company_feature_allowed(company_id, 'hasWhatsApp') and author_id = auth.uid()))
  with check (has_role(auth.uid(), 'master'::app_role)
    or (is_company_staff(auth.uid(), company_id) and company_feature_allowed(company_id, 'hasWhatsApp') and author_id = auth.uid()));
drop policy if exists "Author or managers delete chat notes" on public.whatsapp_chat_notes;
create policy "Author or managers delete chat notes" on public.whatsapp_chat_notes for delete to authenticated
  using (has_role(auth.uid(), 'master'::app_role)
    or (is_company_staff(auth.uid(), company_id) and company_feature_allowed(company_id, 'hasWhatsApp')
        and (author_id = auth.uid() or has_role(auth.uid(), 'admin'::app_role) or has_role(auth.uid(), 'coordinator'::app_role))));

-- 3) Lembretes de retorno
create table if not exists public.whatsapp_chat_reminders (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  chat_id uuid not null references public.whatsapp_chats(id) on delete cascade,
  created_by uuid references auth.users(id) on delete set null default auth.uid(),
  assigned_user_id uuid references auth.users(id) on delete set null,
  remind_at timestamptz not null,
  note text check (note is null or char_length(note) <= 500),
  done_at timestamptz,
  done_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists idx_whatsapp_chat_reminders_open
  on public.whatsapp_chat_reminders (company_id, remind_at) where done_at is null;

create or replace function public.whatsapp_chat_reminders_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if auth.uid() is not null then new.created_by := auth.uid(); end if;
    new.assigned_user_id := coalesce(new.assigned_user_id, new.created_by);
    new.done_at := null; new.done_by := null;
  end if;
  if new.assigned_user_id is not null
     and (tg_op = 'INSERT' or new.assigned_user_id is distinct from old.assigned_user_id)
     and not public.is_company_staff(new.assigned_user_id, new.company_id) then
    raise exception 'whatsapp_assignee_not_staff' using errcode = '22023';
  end if;
  if tg_op = 'UPDATE' then
    -- "on delete set null" ao apagar um usuário precisa continuar funcionando.
    if new.created_by is distinct from old.created_by
       and not public.whatsapp_attendance_ref_released(old.created_by, new.created_by) then
      raise exception 'whatsapp_reminder_creator_immutable' using errcode = '22023';
    end if;
    if new.done_at is not null and old.done_at is null then new.done_by := auth.uid(); end if;
    if new.done_at is null then new.done_by := null; end if;
  end if;
  return new;
end $$;

drop trigger if exists whatsapp_chat_reminders_company on public.whatsapp_chat_reminders;
create trigger whatsapp_chat_reminders_company before insert or update on public.whatsapp_chat_reminders
  for each row execute function public.whatsapp_attendance_row_company();
drop trigger if exists whatsapp_chat_reminders_guard on public.whatsapp_chat_reminders;
create trigger whatsapp_chat_reminders_guard before insert or update on public.whatsapp_chat_reminders
  for each row execute function public.whatsapp_chat_reminders_guard();

alter table public.whatsapp_chat_reminders enable row level security;
drop policy if exists "Staff manage chat reminders" on public.whatsapp_chat_reminders;
create policy "Staff manage chat reminders" on public.whatsapp_chat_reminders for all to authenticated
  using (has_role(auth.uid(), 'master'::app_role)
    or (is_company_staff(auth.uid(), company_id) and company_feature_allowed(company_id, 'hasWhatsApp')))
  with check (has_role(auth.uid(), 'master'::app_role)
    or (is_company_staff(auth.uid(), company_id) and company_feature_allowed(company_id, 'hasWhatsApp')));

-- 4) Mensagens agendadas (o despachante do servidor envia na hora marcada)
create table if not exists public.whatsapp_scheduled_messages (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  chat_id uuid not null references public.whatsapp_chats(id) on delete cascade,
  created_by uuid references auth.users(id) on delete set null default auth.uid(),
  content text not null check (char_length(btrim(content)) between 1 and 4096),
  sign_messages boolean not null default false,
  send_at timestamptz not null,
  status text not null default 'pending'
    check (status in ('pending', 'sending', 'sent', 'failed', 'cancelled')),
  attempts integer not null default 0,
  claimed_at timestamptz,
  sent_at timestamptz,
  error_code text check (error_code is null or char_length(error_code) <= 80),
  cancelled_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_whatsapp_scheduled_due
  on public.whatsapp_scheduled_messages (send_at) where status in ('pending', 'sending');
create index if not exists idx_whatsapp_scheduled_chat
  on public.whatsapp_scheduled_messages (chat_id, send_at desc);

-- Usuários só criam pendentes, editam enquanto pendente e cancelam; o resto é do servidor.
create or replace function public.whatsapp_scheduled_messages_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
declare jid text;
begin
  if auth.uid() is null then
    new.updated_at := now();
    return new;
  end if;
  -- Apagar o autor ("on delete set null") só zera referências; nada mais muda.
  if tg_op = 'UPDATE' and row(new.content, new.sign_messages, new.send_at, new.status, new.attempts, new.claimed_at, new.sent_at, new.error_code)
       is not distinct from row(old.content, old.sign_messages, old.send_at, old.status, old.attempts, old.claimed_at, old.sent_at, old.error_code)
     and (new.created_by is not distinct from old.created_by or public.whatsapp_attendance_ref_released(old.created_by, new.created_by))
     and (new.cancelled_by is not distinct from old.cancelled_by or public.whatsapp_attendance_ref_released(old.cancelled_by, new.cancelled_by)) then
    return new;
  end if;
  if tg_op = 'INSERT' then
    select remote_jid into jid from public.whatsapp_chats where id = new.chat_id;
    if jid is null or jid !~ '^[1-9][0-9]{7,14}@s\.whatsapp\.net$' then
      raise exception 'whatsapp_schedule_recipient_unsupported' using errcode = '22023';
    end if;
    new.created_by := auth.uid();
    new.status := 'pending';
    new.attempts := 0; new.claimed_at := null; new.sent_at := null;
    new.error_code := null; new.cancelled_by := null;
  else
    if old.status <> 'pending' then
      raise exception 'whatsapp_schedule_not_pending' using errcode = '22023';
    end if;
    if new.status not in ('pending', 'cancelled')
       or new.created_by is distinct from old.created_by
       or new.attempts is distinct from old.attempts
       or new.claimed_at is distinct from old.claimed_at
       or new.sent_at is distinct from old.sent_at
       or new.error_code is distinct from old.error_code then
      raise exception 'whatsapp_schedule_update_forbidden' using errcode = '22023';
    end if;
    if new.status = 'cancelled' then new.cancelled_by := auth.uid(); else new.cancelled_by := old.cancelled_by; end if;
  end if;
  if new.status = 'pending'
     and (new.send_at < now() - interval '1 minute' or new.send_at > now() + interval '90 days') then
    raise exception 'whatsapp_schedule_time_invalid' using errcode = '22023';
  end if;
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists whatsapp_scheduled_messages_company on public.whatsapp_scheduled_messages;
create trigger whatsapp_scheduled_messages_company before insert or update on public.whatsapp_scheduled_messages
  for each row execute function public.whatsapp_attendance_row_company();
drop trigger if exists whatsapp_scheduled_messages_guard on public.whatsapp_scheduled_messages;
create trigger whatsapp_scheduled_messages_guard before insert or update on public.whatsapp_scheduled_messages
  for each row execute function public.whatsapp_scheduled_messages_guard();

alter table public.whatsapp_scheduled_messages enable row level security;
drop policy if exists "Staff read scheduled messages" on public.whatsapp_scheduled_messages;
create policy "Staff read scheduled messages" on public.whatsapp_scheduled_messages for select to authenticated
  using (has_role(auth.uid(), 'master'::app_role)
    or (is_company_staff(auth.uid(), company_id) and company_feature_allowed(company_id, 'hasWhatsApp')));
drop policy if exists "Staff schedule messages" on public.whatsapp_scheduled_messages;
create policy "Staff schedule messages" on public.whatsapp_scheduled_messages for insert to authenticated
  with check (is_company_staff(auth.uid(), company_id) and company_feature_allowed(company_id, 'hasWhatsApp'));
drop policy if exists "Staff edit or cancel pending scheduled messages" on public.whatsapp_scheduled_messages;
create policy "Staff edit or cancel pending scheduled messages" on public.whatsapp_scheduled_messages for update to authenticated
  using (has_role(auth.uid(), 'master'::app_role)
    or (is_company_staff(auth.uid(), company_id) and company_feature_allowed(company_id, 'hasWhatsApp')))
  with check (has_role(auth.uid(), 'master'::app_role)
    or (is_company_staff(auth.uid(), company_id) and company_feature_allowed(company_id, 'hasWhatsApp')));

-- Reserva das mensagens vencidas (só o despachante, com a chave de serviço).
create or replace function public.claim_due_whatsapp_scheduled_messages(_limit integer default 20)
returns setof public.whatsapp_scheduled_messages
language plpgsql security definer set search_path = '' as $$
begin
  return query
  update public.whatsapp_scheduled_messages m
     set status = 'sending', attempts = m.attempts + 1, claimed_at = now(), updated_at = now()
   where m.id in (
     select s.id from public.whatsapp_scheduled_messages s
      where (s.status = 'pending' and s.send_at <= now())
         or (s.status = 'sending' and s.claimed_at < now() - interval '15 minutes')
      order by s.send_at
      limit greatest(1, least(coalesce(_limit, 20), 50))
      for update skip locked)
  returning m.*;
end $$;

revoke all on function public.claim_due_whatsapp_scheduled_messages(integer) from public, anon, authenticated;
grant execute on function public.claim_due_whatsapp_scheduled_messages(integer) to service_role;
revoke all on function public.whatsapp_chat_attendance_guard() from public, anon, authenticated;
revoke all on function public.whatsapp_attendance_ref_released(uuid, uuid) from public, anon, authenticated;
revoke all on function public.whatsapp_reopen_attendance_on_incoming() from public, anon, authenticated;
revoke all on function public.whatsapp_attendance_row_company() from public, anon, authenticated;
revoke all on function public.whatsapp_chat_notes_guard() from public, anon, authenticated;
revoke all on function public.whatsapp_chat_reminders_guard() from public, anon, authenticated;
revoke all on function public.whatsapp_scheduled_messages_guard() from public, anon, authenticated;

grant select, insert, update, delete on public.whatsapp_chat_notes to authenticated;
grant select, insert, update, delete on public.whatsapp_chat_reminders to authenticated;
grant select, insert, update on public.whatsapp_scheduled_messages to authenticated;
