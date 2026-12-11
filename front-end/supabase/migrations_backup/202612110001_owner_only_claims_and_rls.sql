begin;

create or replace function public.aquasense_is_verified_device_owner(p_device_id uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public, auth
as $$
  select auth.uid() is not null
    and p_device_id is not null
    and exists (
      select 1
      from public.aquasense_device_owners o
      join auth.users u on u.id = o.user_id
      where o.device_id = p_device_id
        and o.user_id = auth.uid()
        and u.email_confirmed_at is not null
    );
$$;

revoke all on function public.aquasense_is_verified_device_owner(uuid)
  from public, anon;
grant execute on function public.aquasense_is_verified_device_owner(uuid)
  to authenticated, service_role;

create table if not exists public.aquasense_device_claim_challenges (
  id uuid primary key default gen_random_uuid(),
  device_id uuid not null references public.devices(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  challenge_hash text not null check (challenge_hash ~ '^[0-9a-f]{64}$'),
  ble_session_hash text not null check (ble_session_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  attempt_count smallint not null default 0 check (attempt_count between 0 and 3),
  verified_at timestamptz,
  consumed_at timestamptz
);

create index if not exists aquasense_claim_challenges_device_user_created_idx
  on public.aquasense_device_claim_challenges(device_id, user_id, created_at desc);

alter table public.aquasense_device_claim_challenges enable row level security;
revoke all on public.aquasense_device_claim_challenges
  from public, anon, authenticated;

create or replace function public.create_aquasense_device_claim_challenge(
  p_device_id uuid,
  p_user_id uuid,
  p_challenge_hash text,
  p_ble_session_hash text
)
returns table(claim_id uuid, expires_at timestamptz)
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
declare
  device_row public.devices%rowtype;
  recent_user_claims integer;
  recent_device_claims integer;
  new_claim_id uuid;
  expires_at_value timestamptz := clock_timestamp() + interval '2 minutes';
begin
  if p_device_id is null or p_user_id is null
     or p_challenge_hash is null
     or p_challenge_hash !~ '^[0-9a-f]{64}$'
     or p_ble_session_hash is null
     or p_ble_session_hash !~ '^[0-9a-f]{64}$'
     or not exists (
       select 1 from auth.users u
       where u.id = p_user_id and u.email_confirmed_at is not null
     ) then
    raise exception using message = 'device_claim_unavailable', errcode = 'P0001';
  end if;

  select * into device_row
  from public.devices d
  where d.id = p_device_id
  for update;
  if not found or device_row.is_active is distinct from true
     or device_row.device_key_hash is null
     or exists (
       select 1 from public.aquasense_device_owners o
       where o.device_id = p_device_id
     )
     or exists (
       select 1 from public.aquasense_device_access a
       where a.device_id = p_device_id and a.role = 'owner'
     ) then
    raise exception using message = 'device_claim_unavailable', errcode = 'P0001';
  end if;

  update public.aquasense_device_claim_challenges c
  set consumed_at = clock_timestamp()
  where c.device_id = p_device_id
    and c.user_id = p_user_id
    and c.consumed_at is null
    and c.expires_at <= clock_timestamp();
  delete from public.aquasense_device_claim_challenges c
  where c.expires_at < clock_timestamp() - interval '1 day'
     or c.consumed_at < clock_timestamp() - interval '1 day';

  select count(*) into recent_user_claims
  from public.aquasense_device_claim_challenges c
  where c.device_id = p_device_id
    and c.user_id = p_user_id
    and c.created_at > clock_timestamp() - interval '10 minutes';
  select count(*) into recent_device_claims
  from public.aquasense_device_claim_challenges c
  where c.device_id = p_device_id
    and c.created_at > clock_timestamp() - interval '10 minutes';
  if recent_user_claims >= 5 or recent_device_claims >= 20 then
    raise exception using message = 'device_claim_rate_limited', errcode = 'P0001';
  end if;

  insert into public.aquasense_device_claim_challenges(
    device_id, user_id, challenge_hash, ble_session_hash, expires_at
  )
  values (
    p_device_id,
    p_user_id,
    lower(p_challenge_hash),
    lower(p_ble_session_hash),
    expires_at_value
  )
  returning id into new_claim_id;

  return query select new_claim_id, expires_at_value;
end;
$$;

create or replace function public.verify_aquasense_device_claim(
  p_claim_id uuid,
  p_device_id uuid,
  p_challenge_hash text,
  p_ble_session_hash text
)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  device_row public.devices%rowtype;
  claim_row public.aquasense_device_claim_challenges%rowtype;
begin
  if p_claim_id is null or p_device_id is null
     or p_challenge_hash is null
     or p_challenge_hash !~ '^[0-9a-f]{64}$'
     or p_ble_session_hash is null
     or p_ble_session_hash !~ '^[0-9a-f]{64}$' then
    return false;
  end if;

  select * into device_row
  from public.devices d
  where d.id = p_device_id
  for update;
  if not found or device_row.is_active is distinct from true then
    return false;
  end if;

  select * into claim_row
  from public.aquasense_device_claim_challenges c
  where c.id = p_claim_id and c.device_id = p_device_id
  for update;
  if not found or claim_row.expires_at <= clock_timestamp()
     or claim_row.consumed_at is not null
     or claim_row.attempt_count >= 3
     or exists (
       select 1 from public.aquasense_device_owners o
       where o.device_id = p_device_id
     ) then
    return false;
  end if;

  if claim_row.challenge_hash <> lower(p_challenge_hash)
     or claim_row.ble_session_hash <> lower(p_ble_session_hash) then
    update public.aquasense_device_claim_challenges
    set attempt_count = attempt_count + 1,
        consumed_at = case when attempt_count + 1 >= 3
          then clock_timestamp() else consumed_at end
    where id = p_claim_id;
    return false;
  end if;

  update public.aquasense_device_claim_challenges
  set verified_at = clock_timestamp()
  where id = p_claim_id;
  return true;
end;
$$;

create or replace function public.claim_aquasense_device(
  p_claim_id uuid,
  p_device_id uuid,
  p_user_id uuid,
  p_device_name text
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
declare
  device_row public.devices%rowtype;
  claim_row public.aquasense_device_claim_challenges%rowtype;
begin
  if p_claim_id is null or p_device_id is null or p_user_id is null
     or p_device_name is null or length(btrim(p_device_name)) not between 1 and 80
     or not exists (
       select 1 from auth.users u
       where u.id = p_user_id and u.email_confirmed_at is not null
     ) then
    raise exception using message = 'device_claim_not_verified', errcode = 'P0001';
  end if;

  select * into device_row
  from public.devices d
  where d.id = p_device_id
  for update;
  if not found or device_row.is_active is distinct from true
     or device_row.device_key_hash is null then
    raise exception using message = 'device_claim_unavailable', errcode = 'P0001';
  end if;

  select * into claim_row
  from public.aquasense_device_claim_challenges c
  where c.id = p_claim_id
    and c.device_id = p_device_id
    and c.user_id = p_user_id
  for update;
  if not found or claim_row.verified_at is null
     or claim_row.expires_at <= clock_timestamp()
     or claim_row.consumed_at is not null
     or claim_row.attempt_count >= 3 then
    raise exception using message = 'device_claim_not_verified', errcode = 'P0001';
  end if;

  if exists (
       select 1 from public.aquasense_device_owners o
       where o.device_id = p_device_id
     )
     or exists (
       select 1 from public.aquasense_device_access a
       where a.device_id = p_device_id and a.role = 'owner'
     ) then
    raise exception using message = 'device_already_claimed', errcode = 'P0001';
  end if;

  insert into public.aquasense_device_owners(device_id, user_id)
  values (p_device_id, p_user_id);
  insert into public.aquasense_device_access(device_id, user_id, role)
  values (p_device_id, p_user_id, 'owner')
  on conflict (device_id, user_id) do update set role = 'owner';
  update public.devices
  set device_name = btrim(p_device_name)
  where id = p_device_id and is_active = true;
  update public.aquasense_device_claim_challenges
  set consumed_at = clock_timestamp()
  where id = p_claim_id;

  return p_device_id;
end;
$$;

revoke all on function public.create_aquasense_device_claim_challenge(uuid, uuid, text, text)
  from public, anon, authenticated;
revoke all on function public.verify_aquasense_device_claim(uuid, uuid, text, text)
  from public, anon, authenticated;
revoke all on function public.claim_aquasense_device(uuid, uuid, uuid, text)
  from public, anon, authenticated;
grant execute on function public.create_aquasense_device_claim_challenge(uuid, uuid, text, text)
  to service_role;
grant execute on function public.verify_aquasense_device_claim(uuid, uuid, text, text)
  to service_role;
grant execute on function public.claim_aquasense_device(uuid, uuid, uuid, text)
  to service_role;

revoke all on function public.aquasense_user_has_device_role(uuid, text[])
  from public, anon, authenticated;

do $$
declare
  policy_row record;
  known_policy boolean;
begin
  for policy_row in
    select policyname, tablename
    from pg_policies
    where schemaname = 'public'
      and tablename in ('devices', 'sensor_readings', 'filtration_cycles', 'alerts')
  loop
    known_policy := case policy_row.tablename
      when 'devices' then policy_row.policyname = any (array[
        'aquasense_app_device_read',
        'aquasense_app_device_read_authenticated',
        'aquasense_viewer_device_read_anon',
        'aquasense_assigned_devices_read',
        'aquasense_owner_device_read',
        'aquasense_owner_admin_total_cycles_update'
      ])
      when 'sensor_readings' then policy_row.policyname = any (array[
        'Allow app to read sensor readings',
        'aquasense_app_readings_read',
        'aquasense_app_readings_read_authenticated',
        'aquasense_viewer_readings_read_anon',
        'aquasense_assigned_readings_read',
        'aquasense_owner_readings_read'
      ])
      when 'filtration_cycles' then policy_row.policyname = any (array[
        'aquasense_app_cycles_read',
        'aquasense_app_cycles_read_authenticated',
        'aquasense_viewer_cycles_read_anon',
        'aquasense_assigned_cycles_read',
        'aquasense_owner_cycles_read'
      ])
      when 'alerts' then policy_row.policyname = any (array[
        'Allow app to read alerts',
        'aquasense_app_alerts_read',
        'aquasense_app_alerts_mark_read',
        'aquasense_app_alerts_read_authenticated',
        'aquasense_viewer_alerts_read_anon',
        'aquasense_assigned_alerts_read',
        'aquasense_owner_alerts_read'
      ])
      else false
    end;
    if not known_policy then
      raise exception 'Unreviewed RLS policy %.% exists; inspect it before applying Owner-only access',
        policy_row.tablename, policy_row.policyname;
    end if;
    execute format('drop policy %I on public.%I', policy_row.policyname, policy_row.tablename);
  end loop;
end;
$$;

alter table public.devices enable row level security;
alter table public.sensor_readings enable row level security;
alter table public.filtration_cycles enable row level security;
alter table public.alerts enable row level security;
alter table public.aquasense_device_access_requests enable row level security;
revoke all on public.aquasense_device_access_requests
  from public, anon, authenticated;

revoke all privileges on table
  public.devices,
  public.sensor_readings,
  public.filtration_cycles,
  public.alerts
from public, anon, authenticated;

do $$
declare
  column_row record;
  privilege_name text;
begin
  for column_row in
    select c.relname as table_name, a.attname as column_name
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    join pg_attribute a on a.attrelid = c.oid
    where n.nspname = 'public'
      and c.relname in ('devices', 'sensor_readings', 'filtration_cycles', 'alerts')
      and a.attnum > 0
      and not a.attisdropped
  loop
    foreach privilege_name in array array['SELECT', 'INSERT', 'UPDATE', 'REFERENCES']
    loop
      execute format(
        'revoke %s (%I) on table public.%I from public, anon, authenticated',
        privilege_name,
        column_row.column_name,
        column_row.table_name
      );
    end loop;
  end loop;
end;
$$;

grant select (id, device_name, is_online, last_seen, created_at, is_active, total_cycles)
  on public.devices to authenticated;
grant update (total_cycles) on public.devices to authenticated;
grant select (
  id, reading_id, device_reading_id, device_id, turbidity_value, water_status,
  created_at, data_source, cycle_id
) on public.sensor_readings to authenticated;
grant select on public.filtration_cycles to authenticated;
grant select (
  id, device_id, device_reading_id, message, severity, is_read, created_at,
  data_source, event_type, event_key
) on public.alerts to authenticated;

create policy aquasense_owner_devices_read
  on public.devices for select to authenticated
  using (public.aquasense_is_verified_device_owner(id));
create policy aquasense_owner_readings_read
  on public.sensor_readings for select to authenticated
  using (public.aquasense_is_verified_device_owner(device_id));
create policy aquasense_owner_cycles_read
  on public.filtration_cycles for select to authenticated
  using (public.aquasense_is_verified_device_owner(device_id));
create policy aquasense_owner_alerts_read
  on public.alerts for select to authenticated
  using (public.aquasense_is_verified_device_owner(device_id));
create policy aquasense_owner_total_cycles_update
  on public.devices for update to authenticated
  using (public.aquasense_is_verified_device_owner(id))
  with check (public.aquasense_is_verified_device_owner(id));

commit;
