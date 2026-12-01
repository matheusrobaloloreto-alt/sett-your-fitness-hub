-- No provider effects. Install BEFORE the corresponding checkout/context handlers.
begin;
set local lock_timeout = '2s';
create schema if not exists private;
alter table public.students add column billing_identity_revision bigint not null default 0;

create function private.foreign_payer_identity_snapshot(s jsonb)
returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_object_agg(k, coalesce(s->k, 'null'::jsonb))
    || case when btrim(coalesce(s->>'billing_country_code',''))=''
        or btrim(coalesce(s->>'billing_name',''))='' or btrim(coalesce(s->>'billing_email',''))=''
      then jsonb_build_object('country_code',s->'country_code') else '{}'::jsonb end
    || case when btrim(coalesce(s->>'billing_name',''))=''
      then jsonb_build_object('full_name',s->'full_name') else '{}'::jsonb end
    || case when btrim(coalesce(s->>'billing_email',''))=''
      then jsonb_build_object('email',s->'email') else '{}'::jsonb end
  from unnest(array[
    'billing_country_code','billing_name','billing_email','billing_document_type','billing_document_number',
    'billing_cpf_cnpj','billing_postal_code','billing_address','billing_address_number',
    'billing_neighborhood','billing_city','billing_state','billing_phone'
  ]) k;
$$;

create function private.reserve_foreign_payer_identity()
returns trigger language plpgsql security definer set search_path = '' as $$
declare s public.students;
begin
  if new.event_type <> 'asaas_foreign_customer_creation' then return new; end if;
  -- Reservation INSERT and profile UPDATE/DELETE lock the SAME row.
  select * into s from public.students where id=new.student_id for update;
  if not found or s.company_id is distinct from new.company_id
    or new.event_key is distinct from 'sett-foreign:'||new.company_id::text||':'||new.student_id::text
    or new.payload->'payer_snapshot' is distinct from private.foreign_payer_identity_snapshot(to_jsonb(s))
    or (new.payload->>'payer_revision')::bigint is distinct from s.billing_identity_revision then
    raise exception 'foreign_payer_identity_or_revision_changed' using errcode='PT409';
  end if;
  return new;
end;
$$;

create function private.guard_reserved_foreign_payer_identity()
returns trigger language plpgsql security definer set search_path = '' as $$
declare claim public.student_funnel_events; identity_changed boolean;
begin
  select * into claim from public.student_funnel_events e
  where e.student_id=old.id and e.company_id=old.company_id
    and e.event_type='asaas_foreign_customer_creation'
    and e.event_key='sett-foreign:'||old.company_id::text||':'||old.id::text;
  if tg_op='DELETE' then
    if claim.id is not null then
      raise exception 'foreign_payer_reserved_reconciliation_required' using errcode='PT409';
    end if;
    return old;
  end if;
  identity_changed := new.id is distinct from old.id or new.company_id is distinct from old.company_id
    or private.foreign_payer_identity_snapshot(to_jsonb(new)) is distinct from private.foreign_payer_identity_snapshot(to_jsonb(old));
  if claim.id is not null and identity_changed then
    raise exception 'foreign_payer_reserved_reconciliation_required' using errcode='PT409';
  end if;
  if claim.id is not null and new.asaas_customer_id is distinct from old.asaas_customer_id then
    -- Only a first binding to the recorded provider receipt is allowed. Never
    -- detach/swap an existing customer via a concurrent profile write.
    if old.asaas_customer_id is not null or new.asaas_customer_id is null
      or claim.payload->>'observed_customer_id' is distinct from new.asaas_customer_id
      or claim.payload->'payer_snapshot' is distinct from private.foreign_payer_identity_snapshot(to_jsonb(old)) then
      raise exception 'foreign_customer_binding_receipt_required' using errcode='PT409';
    end if;
  end if;
  if new.billing_identity_revision is distinct from old.billing_identity_revision then
    raise exception 'foreign_payer_revision_is_database_managed' using errcode='PT409';
  end if;
  new.billing_identity_revision := old.billing_identity_revision + case when identity_changed then 1 else 0 end;
  return new;
end;
$$;

revoke all on function private.foreign_payer_identity_snapshot(jsonb),
  private.reserve_foreign_payer_identity(), private.guard_reserved_foreign_payer_identity()
  from public,anon,authenticated,service_role;
create trigger reserve_foreign_payer_identity
before insert on public.student_funnel_events
for each row execute function private.reserve_foreign_payer_identity();
create trigger guard_reserved_foreign_payer_identity
before update or delete on public.students
for each row execute function private.guard_reserved_foreign_payer_identity();

create function public.foreign_payer_identity_guard_ready()
returns boolean language sql stable security definer set search_path = '' as $$
  select current_setting('session_replication_role')='origin'
    and exists(select 1 from pg_catalog.pg_index i where i.indrelid='public.student_funnel_events'::regclass
      and i.indisunique and i.indisvalid and i.indimmediate and i.indpred is null and i.indexprs is null
      and i.indnkeyatts=2 and array(select a.attname::text
        from unnest(i.indkey) with ordinality k(attnum,pos)
        join pg_catalog.pg_attribute a on a.attrelid=i.indrelid and a.attnum=k.attnum
        where k.pos<=i.indnkeyatts order by k.pos)=array['student_id','event_key'])
    and exists(select 1 from pg_catalog.pg_attribute where attrelid='public.students'::regclass
      and attname='billing_identity_revision' and attnotnull and not attisdropped)
    and exists(select 1 from pg_catalog.pg_trigger where tgrelid='public.students'::regclass
      and tgname='guard_reserved_foreign_payer_identity' and tgenabled in ('O','A') and tgtype=27
      and tgfoid='private.guard_reserved_foreign_payer_identity()'::regprocedure)
    and exists(select 1 from pg_catalog.pg_trigger where tgrelid='public.student_funnel_events'::regclass
      and tgname='reserve_foreign_payer_identity' and tgenabled in ('O','A') and tgtype=7
      and tgfoid='private.reserve_foreign_payer_identity()'::regprocedure);
$$;
revoke all on function public.foreign_payer_identity_guard_ready() from public, anon, authenticated;
grant execute on function public.foreign_payer_identity_guard_ready() to service_role;
commit;
