-- Auth changes and master promotions synchronize on the same auth.users row.
create schema team_credentials_private;
revoke all on schema team_credentials_private from public, anon, authenticated;

create function team_credentials_private.lock_master_promotion()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  -- A row version change also makes an older repeatable-read writer retry.
  update auth.users set updated_at = updated_at where id = new.user_id;
  return new;
end;
$$;

revoke all on function team_credentials_private.lock_master_promotion() from public, anon, authenticated, service_role;

create trigger serialize_master_promotion
before insert or update on public.user_roles
for each row when (new.role = 'master')
execute function team_credentials_private.lock_master_promotion();

create function team_credentials_private.validate_credential_update()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  metadata jsonb;
  actor_id uuid;
  company_id uuid;
begin
  -- GoTrue updates the password/email before app_metadata, in one transaction.
  -- Read the final row at commit, after both writes.
  select raw_app_meta_data into metadata from auth.users where id = new.id;
  if metadata is null or not (metadata ? 'sett_team_credential_actor') then
    return new;
  end if;
  actor_id := (metadata ->> 'sett_team_credential_actor')::uuid;
  if actor_id is null then
    raise exception 'Invalid team credential actor' using errcode = '42501';
  end if;

  if not exists (select from public.user_roles where user_id = actor_id and role = 'master') then
    if not exists (select from public.user_roles where user_id = actor_id and role = 'admin') then
      raise exception 'Team credential actor is no longer authorized' using errcode = '42501';
    end if;
    if exists (select from public.user_roles where user_id = new.id and role = 'master') then
      raise exception 'Master credentials require a master actor' using errcode = '42501';
    end if;

    select actor.company_id into company_id
    from public.company_members actor
    join public.company_members target on target.company_id = actor.company_id
    where actor.user_id = actor_id and target.user_id = new.id;
    if company_id is null or not public.service_company_feature_allowed(company_id, 'hasTeam') then
      raise exception 'Team credential tenant is no longer authorized' using errcode = '42501';
    end if;
  end if;

  -- Never retain an authorization marker on the account.
  update auth.users
  set raw_app_meta_data = raw_app_meta_data - 'sett_team_credential_actor'
  where id = new.id;
  return new;
end;
$$;

revoke all on function team_credentials_private.validate_credential_update() from public, anon, authenticated, service_role;

create constraint trigger validate_team_credential_update
after update on auth.users
deferrable initially deferred
for each row
when (
  new.raw_app_meta_data ? 'sett_team_credential_actor'
  or old.encrypted_password is distinct from new.encrypted_password
  or old.email is distinct from new.email
)
execute function team_credentials_private.validate_credential_update();

create function public.service_team_credential_guard_ready()
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select
    exists (
      select from pg_catalog.pg_trigger
      where tgrelid = 'auth.users'::regclass
        and tgname = 'validate_team_credential_update'
        and tgenabled in ('O', 'A') and tgdeferrable and tginitdeferred
    )
    and exists (
      select from pg_catalog.pg_trigger
      where tgrelid = 'public.user_roles'::regclass
        and tgname = 'serialize_master_promotion' and tgenabled in ('O', 'A')
    );
$$;

revoke all on function public.service_team_credential_guard_ready() from public, anon, authenticated;
grant execute on function public.service_team_credential_guard_ready() to service_role;
