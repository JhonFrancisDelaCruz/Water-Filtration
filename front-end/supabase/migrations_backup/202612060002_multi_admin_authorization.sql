-- Add one Owner and multiple independently keyed Admins per device.
-- Existing device, reading, cycle, alert, and certificate rows are retained.
begin;

-- Existing device_owners rows are the source of truth for the Owner. Fail
-- instead of guessing when a device has no unambiguous owner.
do $$
begin
  if exists (
    select 1
    from public.devices d
    left join public.aquasense_device_owners o on o.device_id = d.id
    where o.device_id is null
  ) then
    raise exception 'Every existing device must have exactly one registered owner before this migration';
  end if;
  if exists (
    select 1
    from public.aquasense_device_owners o
    join public.aquasense_device_access a
      on a.device_id = o.device_id and a.user_id = o.user_id
    where a.role not in ('admin', 'owner')
  ) then
    raise exception 'An existing device owner has a conflicting assignment; resolve it before migration';
  end if;
end;
$$;

alter table public.aquasense_device_owners
  drop constraint if exists aquasense_device_owners_user_id_key;

alter table public.aquasense_device_access
  drop constraint if exists aquasense_device_access_role_check;
alter table public.aquasense_device_access
  add constraint aquasense_device_access_role_check
  check (role in ('owner', 'admin', 'viewer'));

drop index if exists public.aquasense_device_access_one_admin_per_device;
drop index if exists public.aquasense_device_access_one_owner_per_device;
create unique index aquasense_device_access_one_owner_per_device
  on public.aquasense_device_access (device_id)
  where role = 'owner';

drop policy if exists aquasense_assigned_devices_read on public.devices;
drop policy if exists aquasense_assigned_readings_read on public.sensor_readings;
drop policy if exists aquasense_assigned_cycles_read on public.filtration_cycles;
drop policy if exists aquasense_assigned_alerts_read on public.alerts;
create policy aquasense_assigned_devices_read
  on public.devices for select to authenticated
  using (public.aquasense_user_has_device_role(id, array['owner', 'admin', 'viewer']));
create policy aquasense_assigned_readings_read
  on public.sensor_readings for select to authenticated
  using (public.aquasense_user_has_device_role(device_id, array['owner', 'admin', 'viewer']));
create policy aquasense_assigned_cycles_read
  on public.filtration_cycles for select to authenticated
  using (public.aquasense_user_has_device_role(device_id, array['owner', 'admin', 'viewer']));
create policy aquasense_assigned_alerts_read
  on public.alerts for select to authenticated
  using (public.aquasense_user_has_device_role(device_id, array['owner', 'admin', 'viewer']));

-- Promote the existing owner assignment rather than creating a second role.
insert into public.aquasense_device_access (device_id, user_id, role)
select device_id, user_id, 'owner'
from public.aquasense_device_owners
on conflict (device_id, user_id) do update
set role = 'owner';

do $$
begin
  if exists (
    select 1
    from public.devices d
    left join public.aquasense_device_owners o on o.device_id = d.id
    left join public.aquasense_device_access a
      on a.device_id = o.device_id and a.user_id = o.user_id and a.role = 'owner'
    where o.device_id is null or a.user_id is null
  ) then
    raise exception 'Owner assignment backfill did not produce exactly one Owner per device';
  end if;
end;
$$;

create or replace function public.aquasense_prevent_owner_assignment_change()
returns trigger
language plpgsql
set search_path = pg_catalog
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'A device Owner assignment cannot be removed';
  end if;
  if new.device_id is distinct from old.device_id
     or new.user_id is distinct from old.user_id
     or new.role is distinct from 'owner' then
    raise exception 'A device Owner assignment cannot be changed';
  end if;
  return new;
end;
$$;
revoke all on function public.aquasense_prevent_owner_assignment_change()
  from public, anon, authenticated;
drop trigger if exists aquasense_prevent_owner_assignment_change
  on public.aquasense_device_access;
create trigger aquasense_prevent_owner_assignment_change
before update or delete on public.aquasense_device_access
for each row when (old.role = 'owner')
execute function public.aquasense_prevent_owner_assignment_change();

create or replace function public.aquasense_prevent_device_owner_change()
returns trigger
language plpgsql
set search_path = pg_catalog
as $$
begin
  raise exception 'A registered device Owner cannot be removed or changed';
end;
$$;
revoke all on function public.aquasense_prevent_device_owner_change()
  from public, anon, authenticated;
drop trigger if exists aquasense_prevent_device_owner_change
  on public.aquasense_device_owners;
create trigger aquasense_prevent_device_owner_change
before update or delete on public.aquasense_device_owners
for each row execute function public.aquasense_prevent_device_owner_change();

-- Keep the certificate policy bounded to fit the BLE chunk-reassembly and
-- ESP32 memory budgets. Owner is included in this limit.
create or replace function public.aquasense_limit_device_admins()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  excluded_user_id uuid;
  admin_count integer;
begin
  if new.role not in ('owner', 'admin') then
    return new;
  end if;
  if tg_op = 'UPDATE' then
    excluded_user_id := old.user_id;
  end if;

  perform 1 from public.devices where id = new.device_id for update;
  select count(*) into admin_count
  from public.aquasense_device_access a
  where a.device_id = new.device_id
    and a.role in ('owner', 'admin')
    and a.user_id is distinct from excluded_user_id;

  if admin_count >= 16 then
    raise exception 'A device supports at most 16 active Admin identities';
  end if;
  return new;
end;
$$;
revoke all on function public.aquasense_limit_device_admins() from public, anon, authenticated;
drop trigger if exists aquasense_limit_device_admins on public.aquasense_device_access;
create trigger aquasense_limit_device_admins
before insert or update of device_id, user_id, role on public.aquasense_device_access
for each row execute function public.aquasense_limit_device_admins();

create or replace function public.aquasense_lock_admin_policy_device()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  target_device_id uuid;
begin
  if tg_op = 'DELETE' then
    target_device_id := old.device_id;
  else
    target_device_id := new.device_id;
  end if;
  perform 1 from public.devices where id = target_device_id for update;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function public.aquasense_lock_admin_policy_device()
  from public, anon, authenticated;
drop trigger if exists aquasense_lock_admin_assignment on public.aquasense_device_access;
create trigger aquasense_lock_admin_assignment
before delete on public.aquasense_device_access
for each row execute function public.aquasense_lock_admin_policy_device();
drop trigger if exists aquasense_lock_admin_signing_key on public.aquasense_admin_signing_keys;
create trigger aquasense_lock_admin_signing_key
before insert or update or delete on public.aquasense_admin_signing_keys
for each row execute function public.aquasense_lock_admin_policy_device();

create or replace function public.aquasense_user_has_device_role(
  p_device_id uuid,
  p_allowed_roles text[]
)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog
as $$
  select auth.uid() is not null
    and p_device_id is not null
    and p_allowed_roles is not null
    and p_allowed_roles <@ array['owner', 'admin', 'viewer']::text[]
    and exists (
      select 1
      from public.aquasense_device_access a
      where a.device_id = p_device_id
        and a.user_id = auth.uid()
        and a.role = any (p_allowed_roles)
    );
$$;
revoke all on function public.aquasense_user_has_device_role(uuid, text[])
  from public, anon, authenticated;
grant execute on function public.aquasense_user_has_device_role(uuid, text[])
  to authenticated;

-- New devices are enrolled with an Owner assignment in one transaction.
create or replace function public.enroll_aquasense_device(
  p_device_id uuid,
  p_device_name text,
  p_device_key_hash text,
  p_enrolled_by uuid
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog
as $$
begin
  if p_device_id is null
     or p_device_name is null
     or length(btrim(p_device_name)) not between 1 and 80
     or p_device_key_hash is null
     or p_device_key_hash !~ '^[0-9a-f]{64}$'
     or p_enrolled_by is null
     or not exists (
       select 1 from public.aquasense_enrollment_operators o
       where o.user_id = p_enrolled_by and o.enabled
     ) then
    raise exception 'Device enrollment is not authorized or the device details are invalid';
  end if;

  insert into public.devices (id, device_name, device_key_hash)
  values (p_device_id, btrim(p_device_name), p_device_key_hash);

  insert into public.aquasense_device_owners (device_id, user_id)
  values (p_device_id, p_enrolled_by);
  insert into public.aquasense_device_access (device_id, user_id, role)
  values (p_device_id, p_enrolled_by, 'owner');
  return p_device_id;
end;
$$;
revoke all on function public.enroll_aquasense_device(uuid, text, text, uuid)
  from public, anon, authenticated;
grant execute on function public.enroll_aquasense_device(uuid, text, text, uuid)
  to service_role;

create table if not exists public.aquasense_admin_cycle_authorizations (
  device_id uuid not null references public.devices(id) on delete cascade,
  challenge text not null check (challenge ~ '^[0-9a-f]{32}$'),
  user_id uuid not null references auth.users(id) on delete cascade,
  operation_id uuid not null,
  action text not null check (action in ('start', 'complete', 'cancel')),
  cycle_id uuid,
  command_hash text not null check (command_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  primary key (device_id, challenge),
  check ((action = 'start' and cycle_id is null) or
         (action in ('complete', 'cancel') and cycle_id is not null))
);
alter table public.aquasense_admin_cycle_authorizations enable row level security;
revoke all on public.aquasense_admin_cycle_authorizations from public, anon, authenticated;
grant select, insert, delete on public.aquasense_admin_cycle_authorizations to service_role;

-- Cycle RPCs are callable only after the Edge Function has verified the
-- device secret, the signed Admin certificate, the operation signature, and
-- the current owner/admin assignment. The RPC rechecks that assignment.
create or replace function public.start_filtration_cycle(
  p_device_id uuid,
  p_admin_user_id uuid,
  p_admin_public_key_hex text,
  p_operation_id uuid
)
returns public.filtration_cycles
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  next_number integer;
  initial_value numeric;
  result public.filtration_cycles;
begin
  if p_device_id is null or p_admin_user_id is null or p_operation_id is null
     or p_admin_public_key_hex !~ '^[0-9a-f]{128}$' then
    raise exception 'Device, Admin identity, key, and operation ID are required';
  end if;
  perform 1 from public.devices where id = p_device_id for update;
  if not found then raise exception 'Device was not found'; end if;
  if not exists (
    select 1 from public.aquasense_device_access a
    where a.device_id = p_device_id and a.user_id = p_admin_user_id
      and a.role in ('owner', 'admin')
  ) then
    raise exception 'An active device Admin assignment is required';
  end if;
  if not exists (
    select 1 from public.aquasense_admin_signing_keys k
    where k.device_id = p_device_id and k.user_id = p_admin_user_id
      and k.public_key_hex = p_admin_public_key_hex and k.revoked_at is null
  ) then
    raise exception 'An active Admin signing key is required';
  end if;

  select * into result from public.filtration_cycles
  where device_id = p_device_id and start_operation_id = p_operation_id;
  if found then return result; end if;
  if exists (
    select 1 from public.filtration_cycles c
    where c.device_id = p_device_id
      and (c.completion_operation_id = p_operation_id
        or c.cancellation_operation_id = p_operation_id)
  ) then
    raise exception 'Operation ID was already used for a different cycle operation';
  end if;
  if exists (
    select 1 from public.filtration_cycles
    where device_id = p_device_id and status = 'in_progress'
  ) then
    raise exception 'A filtration cycle is already in progress';
  end if;

  select coalesce(max(cycle_number), 0) + 1 into next_number
  from public.filtration_cycles where device_id = p_device_id;
  select turbidity_value into initial_value
  from public.sensor_readings
  where device_id = p_device_id and data_source = 'physical_sensor'
  order by created_at desc, id desc limit 1;

  insert into public.filtration_cycles (
    device_id, cycle_number, initial_turbidity, start_operation_id
  )
  values (p_device_id, next_number, initial_value, p_operation_id)
  returning * into result;
  return result;
end;
$$;

create or replace function public.complete_filtration_cycle(
  p_device_id uuid,
  p_admin_user_id uuid,
  p_admin_public_key_hex text,
  p_cycle_id uuid,
  p_operation_id uuid
)
returns public.filtration_cycles
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  final_value numeric;
  result public.filtration_cycles;
begin
  if p_device_id is null or p_admin_user_id is null or p_cycle_id is null or p_operation_id is null
     or p_admin_public_key_hex !~ '^[0-9a-f]{128}$' then
    raise exception 'Device, Admin identity, key, cycle, and operation ID are required';
  end if;
  perform 1 from public.devices where id = p_device_id for update;
  if not found then raise exception 'Device was not found'; end if;
  if not exists (
    select 1 from public.aquasense_device_access a
    where a.device_id = p_device_id and a.user_id = p_admin_user_id
      and a.role in ('owner', 'admin')
  ) then
    raise exception 'An active device Admin assignment is required';
  end if;
  if not exists (
    select 1 from public.aquasense_admin_signing_keys k
    where k.device_id = p_device_id and k.user_id = p_admin_user_id
      and k.public_key_hex = p_admin_public_key_hex and k.revoked_at is null
  ) then
    raise exception 'An active Admin signing key is required';
  end if;

  select * into result from public.filtration_cycles
  where id = p_cycle_id and device_id = p_device_id for update;
  if not found then raise exception 'Cycle was not found for this device'; end if;
  if result.status = 'completed' and result.completion_operation_id = p_operation_id then
    return result;
  end if;
  if exists (
    select 1 from public.filtration_cycles c
    where c.device_id = p_device_id
      and (c.start_operation_id = p_operation_id
        or c.completion_operation_id = p_operation_id
        or c.cancellation_operation_id = p_operation_id)
  ) then
    raise exception 'Operation ID was already used for a different cycle operation';
  end if;
  if result.status <> 'in_progress' then raise exception 'No active cycle found to complete'; end if;

  select turbidity_value into final_value
  from public.sensor_readings
  where device_id = p_device_id and cycle_id = p_cycle_id
    and data_source = 'physical_sensor'
  order by created_at desc, id desc limit 1;

  update public.filtration_cycles
  set status = 'completed', completed_at = now(), final_turbidity = final_value,
      completion_operation_id = p_operation_id
  where id = p_cycle_id and device_id = p_device_id and status = 'in_progress'
  returning * into result;
  if not found then raise exception 'No active cycle found to complete'; end if;
  return result;
end;
$$;

create or replace function public.cancel_filtration_cycle(
  p_device_id uuid,
  p_admin_user_id uuid,
  p_admin_public_key_hex text,
  p_cycle_id uuid,
  p_operation_id uuid
)
returns public.filtration_cycles
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  result public.filtration_cycles;
begin
  if p_device_id is null or p_admin_user_id is null or p_cycle_id is null or p_operation_id is null
     or p_admin_public_key_hex !~ '^[0-9a-f]{128}$' then
    raise exception 'Device, Admin identity, key, cycle, and operation ID are required';
  end if;
  perform 1 from public.devices where id = p_device_id for update;
  if not found then raise exception 'Device was not found'; end if;
  if not exists (
    select 1 from public.aquasense_device_access a
    where a.device_id = p_device_id and a.user_id = p_admin_user_id
      and a.role in ('owner', 'admin')
  ) then
    raise exception 'An active device Admin assignment is required';
  end if;
  if not exists (
    select 1 from public.aquasense_admin_signing_keys k
    where k.device_id = p_device_id and k.user_id = p_admin_user_id
      and k.public_key_hex = p_admin_public_key_hex and k.revoked_at is null
  ) then
    raise exception 'An active Admin signing key is required';
  end if;

  select * into result from public.filtration_cycles
  where id = p_cycle_id and device_id = p_device_id for update;
  if not found then raise exception 'Cycle was not found for this device'; end if;
  if result.status = 'cancelled' and result.cancellation_operation_id = p_operation_id then
    return result;
  end if;
  if exists (
    select 1 from public.filtration_cycles c
    where c.device_id = p_device_id
      and (c.start_operation_id = p_operation_id
        or c.completion_operation_id = p_operation_id
        or c.cancellation_operation_id = p_operation_id)
  ) then
    raise exception 'Operation ID was already used for a different cycle operation';
  end if;
  if result.status <> 'in_progress' then raise exception 'No active cycle found to cancel'; end if;

  update public.filtration_cycles
  set status = 'cancelled', cancelled_at = now(), cancellation_operation_id = p_operation_id
  where id = p_cycle_id and device_id = p_device_id and status = 'in_progress'
  returning * into result;
  if not found then raise exception 'No active cycle found to cancel'; end if;
  return result;
end;
$$;

revoke all on function public.start_filtration_cycle(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function public.complete_filtration_cycle(uuid, uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function public.cancel_filtration_cycle(uuid, uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function public.start_filtration_cycle(uuid, uuid, text, uuid) from public, anon, authenticated;
revoke all on function public.complete_filtration_cycle(uuid, uuid, text, uuid, uuid) from public, anon, authenticated;
revoke all on function public.cancel_filtration_cycle(uuid, uuid, text, uuid, uuid) from public, anon, authenticated;
grant execute on function public.start_filtration_cycle(uuid, uuid, text, uuid) to service_role;
grant execute on function public.complete_filtration_cycle(uuid, uuid, text, uuid, uuid) to service_role;
grant execute on function public.cancel_filtration_cycle(uuid, uuid, text, uuid, uuid) to service_role;

commit;
