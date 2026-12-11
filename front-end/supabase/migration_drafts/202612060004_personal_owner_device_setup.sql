
begin;

-- Enable the existing device without changing its identity.
alter table public.devices
  add column if not exists is_active boolean not null default true;

-- Create the immutable Owner assignment.
create table if not exists public.aquasense_device_owners (
  device_id uuid primary key references public.devices(id) on delete cascade,
  user_id uuid not null unique references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

-- Verify and assign the existing Owner.
do $$
declare
  v_device uuid := '4427891b-7a76-4512-b797-d158d8c4e619';
  v_user uuid := 'e7d5ecb9-fa87-437d-9606-6e01070dc44b';
begin
  if not exists (select 1 from public.devices where id = v_device) then
    raise exception 'Existing AquaSense device was not found';
  end if;

  if not exists (select 1 from auth.users where id = v_user) then
    raise exception 'Owner account was not found';
  end if;

  insert into public.aquasense_device_owners(device_id, user_id)
  values (v_device, v_user)
  on conflict (device_id) do nothing;

  if not exists (
    select 1 from public.aquasense_device_owners
    where device_id = v_device and user_id = v_user
  ) then
    raise exception 'Device already belongs to another Owner';
  end if;
end;
$$;

-- Create the access assignments used by the app and BLE authorization.
create table if not exists public.aquasense_device_access (
  device_id uuid not null references public.devices(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('owner', 'admin', 'viewer')),
  created_at timestamptz not null default now(),
  primary key (device_id, user_id)
);

create unique index if not exists aquasense_device_access_one_admin_per_device
  on public.aquasense_device_access(device_id)
  where role = 'admin';

insert into public.aquasense_device_access(device_id, user_id, role)
values (
  '4427891b-7a76-4512-b797-d158d8c4e619',
  'e7d5ecb9-fa87-437d-9606-6e01070dc44b',
  'owner'
)
on conflict (device_id, user_id)
do update set role = 'owner';

-- Store the Owner's device signing key.
create table if not exists public.aquasense_admin_signing_keys (
  device_id uuid not null,
  user_id uuid not null,
  public_key_hex text not null check (public_key_hex ~ '^[0-9a-f]{128}$'),
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  primary key (device_id, user_id),
  foreign key (device_id, user_id)
    references public.aquasense_device_access(device_id, user_id)
    on delete cascade
);

-- Policy versions are required by authorize-ble-admin.
create table if not exists public.aquasense_device_policy_versions (
  device_id uuid primary key references public.devices(id) on delete cascade,
  policy_version bigint not null default 1 check (policy_version > 0)
);

insert into public.aquasense_device_policy_versions(device_id)
select id from public.devices
on conflict (device_id) do nothing;

-- Keep BLE policy versions synchronized with access and signing-key changes.
create or replace function public.bump_aquasense_device_policy_version()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_device_id uuid;
begin
  if tg_op = 'DELETE' then
    v_device_id := old.device_id;
  else
    v_device_id := new.device_id;
  end if;

  insert into public.aquasense_device_policy_versions(device_id, policy_version)
  values (v_device_id, 1)
  on conflict (device_id)
  do update set policy_version =
    public.aquasense_device_policy_versions.policy_version + 1;

  if tg_op = 'UPDATE' and old.device_id is distinct from new.device_id then
    insert into public.aquasense_device_policy_versions(device_id, policy_version)
    values (old.device_id, 1)
    on conflict (device_id)
    do update set policy_version =
      public.aquasense_device_policy_versions.policy_version + 1;
  end if;

  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

drop trigger if exists aquasense_access_policy_version
  on public.aquasense_device_access;
create trigger aquasense_access_policy_version
after insert or update or delete on public.aquasense_device_access
for each row execute function public.bump_aquasense_device_policy_version();

drop trigger if exists aquasense_signing_key_policy_version
  on public.aquasense_admin_signing_keys;
create trigger aquasense_signing_key_policy_version
after insert or update or delete on public.aquasense_admin_signing_keys
for each row execute function public.bump_aquasense_device_policy_version();

-- Keep authorization tables server-only.
alter table public.aquasense_device_owners enable row level security;
alter table public.aquasense_device_access enable row level security;
alter table public.aquasense_admin_signing_keys enable row level security;
alter table public.aquasense_device_policy_versions enable row level security;

revoke all on public.aquasense_device_owners
  from public, anon, authenticated;
revoke all on public.aquasense_device_access
  from public, anon, authenticated;
revoke all on public.aquasense_admin_signing_keys
  from public, anon, authenticated;
revoke all on public.aquasense_device_policy_versions
  from public, anon, authenticated;

grant select, insert, update, delete on public.aquasense_device_owners to service_role;
grant select, insert, update, delete on public.aquasense_device_access to service_role;
grant select, insert, update, delete on public.aquasense_admin_signing_keys to service_role;
grant select on public.aquasense_device_policy_versions to service_role;

-- Server-side role check for authenticated app reads.
create or replace function public.aquasense_user_has_device_role(
  p_device_id uuid,
  p_roles text[]
)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select 1
    from public.aquasense_device_access a
    where a.device_id = p_device_id
      and a.user_id = auth.uid()
      and a.role = any(p_roles)
  );
$$;

revoke all on function public.aquasense_user_has_device_role(uuid, text[])
  from public, anon;
grant execute on function public.aquasense_user_has_device_role(uuid, text[])
  to authenticated, service_role;

-- Authenticated users can read only devices assigned to their account.
grant select on public.devices,
  public.sensor_readings,
  public.alerts,
  public.filtration_cycles
to authenticated;

drop policy if exists aquasense_owner_device_read on public.devices;
create policy aquasense_owner_device_read on public.devices
for select to authenticated
using (
  public.aquasense_user_has_device_role(
    id, array['owner', 'admin', 'viewer']::text[]
  )
);

drop policy if exists aquasense_owner_readings_read on public.sensor_readings;
create policy aquasense_owner_readings_read on public.sensor_readings
for select to authenticated
using (
  public.aquasense_user_has_device_role(
    device_id, array['owner', 'admin', 'viewer']::text[]
  )
);

drop policy if exists aquasense_owner_alerts_read on public.alerts;
create policy aquasense_owner_alerts_read on public.alerts
for select to authenticated
using (
  public.aquasense_user_has_device_role(
    device_id, array['owner', 'admin', 'viewer']::text[]
  )
);

drop policy if exists aquasense_owner_cycles_read on public.filtration_cycles;
create policy aquasense_owner_cycles_read on public.filtration_cycles
for select to authenticated
using (
  public.aquasense_user_has_device_role(
    device_id, array['owner', 'admin', 'viewer']::text[]
  )
);

commit;
