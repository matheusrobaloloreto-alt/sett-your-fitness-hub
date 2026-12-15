-- Conversas fixadas no topo da aba de conversas. Cada pessoa da equipe fixa as suas: o que a
-- secretária fixa não muda a lista do treinador. Sem limite de quantidade.

create table if not exists public.whatsapp_chat_pins (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  chat_id uuid not null references public.whatsapp_chats(id) on delete cascade,
  company_id uuid not null references public.companies(id) on delete cascade,
  pinned_at timestamptz not null default now(),
  primary key (user_id, chat_id)
);
create index if not exists idx_whatsapp_chat_pins_company_user
  on public.whatsapp_chat_pins (company_id, user_id);

-- company_id vem sempre da conversa (mesma guarda das notas e lembretes).
drop trigger if exists whatsapp_chat_pins_company on public.whatsapp_chat_pins;
create trigger whatsapp_chat_pins_company before insert or update on public.whatsapp_chat_pins
  for each row execute function public.whatsapp_attendance_row_company();

alter table public.whatsapp_chat_pins enable row level security;

drop policy if exists "Staff read own pins" on public.whatsapp_chat_pins;
create policy "Staff read own pins" on public.whatsapp_chat_pins for select to authenticated
  using (user_id = (select auth.uid())
    and public.is_company_staff((select auth.uid()), company_id)
    and public.company_feature_allowed(company_id, 'hasWhatsApp'));

drop policy if exists "Staff pin chats" on public.whatsapp_chat_pins;
create policy "Staff pin chats" on public.whatsapp_chat_pins for insert to authenticated
  with check (user_id = (select auth.uid())
    and public.is_company_staff((select auth.uid()), company_id)
    and public.company_feature_allowed(company_id, 'hasWhatsApp'));

drop policy if exists "Staff unpin own chats" on public.whatsapp_chat_pins;
create policy "Staff unpin own chats" on public.whatsapp_chat_pins for delete to authenticated
  using (user_id = (select auth.uid()));

grant select, insert, delete on public.whatsapp_chat_pins to authenticated;
