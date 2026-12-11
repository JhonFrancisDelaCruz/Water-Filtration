-- Replace single-device and anonymous access with authenticated per-device roles.
-- Existing device IDs, readings, cycles, alerts, assignments, and certificates
-- are retained. Apply only after reviewing the target schema and policies.
begin;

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
    and p_allowed_roles <@ array['admin', 'viewer']::text[]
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

-- App roles can read assigned devices only. All writes stay behind trusted
-- Edge Functions, and anonymous users receive no data or mutation privileges.
do $$
declare
  policy_row record;
begin
  for policy_row in
    select policyname, tablename
    from pg_policies
    where schemaname = 'public'
      and tablename in ('devices', 'sensor_readings', 'filtration_cycles', 'alerts')
  loop
    if not (case policy_row.tablename
      when 'devices' then policy_row.policyname = any (array[
        'aquasense_app_device_read',
        'aquasense_app_device_read_authenticated',
        'aquasense_viewer_device_read_anon',
        'aquasense_assigned_devices_read'
      ])
      when 'sensor_readings' then policy_row.policyname = any (array[
        'Allow app to read sensor readings',
        'aquasense_app_readings_read',
        'aquasense_app_readings_read_authenticated',
        'aquasense_viewer_readings_read_anon',
        'aquasense_assigned_readings_read'
      ])
      when 'filtration_cycles' then policy_row.policyname = any (array[
        'aquasense_app_cycles_read',
        'aquasense_app_cycles_read_authenticated',
        'aquasense_viewer_cycles_read_anon',
        'aquasense_assigned_cycles_read'
      ])
      when 'alerts' then policy_row.policyname = any (array[
        'Allow app to read alerts',
        'aquasense_app_alerts_read',
        'aquasense_app_alerts_mark_read',
        'aquasense_app_alerts_read_authenticated',
        'aquasense_viewer_alerts_read_anon',
        'aquasense_assigned_alerts_read'
      ])
      else false
    end) then
      raise exception 'Unreviewed RLS policy %.% exists; inspect it before replacing device-scoped policies',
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

revoke all privileges on table
  public.devices,
  public.sensor_readings,
  public.filtration_cycles,
  public.alerts
from public, anon, authenticated;

-- Table-level REVOKE does not clear separately granted column privileges.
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

grant select (id, device_name, is_online, last_seen, created_at)
  on public.devices to authenticated;
grant select (
  id, reading_id, device_reading_id, device_id, turbidity_value, water_status,
  created_at, data_source, cycle_id
)
  on public.sensor_readings to authenticated;
grant select
  on public.filtration_cycles to authenticated;
grant select (
  id, device_id, device_reading_id, message, severity, is_read, created_at,
  data_source, event_type, event_key
)
  on public.alerts to authenticated;

create policy aquasense_assigned_devices_read
  on public.devices for select to authenticated
  using (public.aquasense_user_has_device_role(id, array['admin', 'viewer']));
create policy aquasense_assigned_readings_read
  on public.sensor_readings for select to authenticated
  using (public.aquasense_user_has_device_role(device_id, array['admin', 'viewer']));
create policy aquasense_assigned_cycles_read
  on public.filtration_cycles for select to authenticated
  using (public.aquasense_user_has_device_role(device_id, array['admin', 'viewer']));
create policy aquasense_assigned_alerts_read
  on public.alerts for select to authenticated
  using (public.aquasense_user_has_device_role(device_id, array['admin', 'viewer']));

revoke all on public.aquasense_device_access from public, anon, authenticated;
revoke all on public.aquasense_admin_signing_keys from public, anon, authenticated;
revoke all on public.aquasense_device_policy_versions from public, anon, authenticated;
grant select, insert, update, delete on public.aquasense_device_access to service_role;
grant select, insert, update, delete on public.aquasense_admin_signing_keys to service_role;
grant select on public.aquasense_device_policy_versions to service_role;

-- A cycle reference must belong to the same device as its reading.
do $$
begin
  if exists (
    select 1 from public.sensor_readings r
    left join public.devices d on d.id = r.device_id
    where r.device_id is null or d.id is null
  ) then
    raise exception 'Orphaned or unscoped sensor_readings exist; repair them before applying this migration';
  end if;
  if exists (
    select 1 from public.alerts a
    left join public.devices d on d.id = a.device_id
    where a.device_id is null or d.id is null
  ) then
    raise exception 'Orphaned or unscoped alerts exist; repair them before applying this migration';
  end if;
  if exists (
    select 1
    from public.sensor_readings r
    join public.filtration_cycles c on c.id = r.cycle_id
    where r.cycle_id is not null and r.device_id <> c.device_id
  ) then
    raise exception 'Cross-device sensor_readings.cycle_id data exists; repair it before applying this migration';
  end if;
  if exists (
    select 1
    from public.alerts a
    left join public.sensor_readings r
      on r.device_id = a.device_id
     and r.device_reading_id = a.device_reading_id
    where a.device_reading_id is not null and r.id is null
  ) then
    raise exception 'Orphaned or cross-device alerts.device_reading_id data exists; repair it before applying this migration';
  end if;
end;
$$;

alter table public.sensor_readings alter column device_id set not null;
alter table public.alerts alter column device_id set not null;

do $$
begin
  if not exists (
    select 1
    from pg_constraint c
    where c.contype = 'f'
      and c.conrelid = 'public.sensor_readings'::regclass
      and c.confrelid = 'public.devices'::regclass
      and c.conkey = array[(
        select a.attnum::smallint from pg_attribute a
        where a.attrelid = 'public.sensor_readings'::regclass and a.attname = 'device_id'
      )]::smallint[]
      and c.confkey = array[(
        select a.attnum::smallint from pg_attribute a
        where a.attrelid = 'public.devices'::regclass and a.attname = 'id'
      )]::smallint[]
  ) then
    alter table public.sensor_readings
      add constraint sensor_readings_device_id_devices_fkey
      foreign key (device_id) references public.devices(id);
  end if;

  if not exists (
    select 1
    from pg_constraint c
    where c.contype = 'f'
      and c.conrelid = 'public.alerts'::regclass
      and c.confrelid = 'public.devices'::regclass
      and c.conkey = array[(
        select a.attnum::smallint from pg_attribute a
        where a.attrelid = 'public.alerts'::regclass and a.attname = 'device_id'
      )]::smallint[]
      and c.confkey = array[(
        select a.attnum::smallint from pg_attribute a
        where a.attrelid = 'public.devices'::regclass and a.attname = 'id'
      )]::smallint[]
  ) then
    alter table public.alerts
      add constraint alerts_device_id_devices_fkey
      foreign key (device_id) references public.devices(id);
  end if;
end;
$$;

create unique index if not exists filtration_cycles_device_id_id_uidx
  on public.filtration_cycles (device_id, id);
alter table public.sensor_readings
  drop constraint if exists sensor_readings_cycle_id_fkey;
alter table public.sensor_readings
  add constraint sensor_readings_device_cycle_fkey
  foreign key (device_id, cycle_id)
  references public.filtration_cycles (device_id, id)
  on delete set null (cycle_id);

create unique index if not exists sensor_readings_device_reading_id_uidx
  on public.sensor_readings (device_id, device_reading_id);
alter table public.alerts
  add constraint alerts_device_reading_fkey
  foreign key (device_id, device_reading_id)
  references public.sensor_readings (device_id, device_reading_id)
  on delete set null (device_reading_id);

-- Device IDs are the immutable identity used by certificates, data, and queues.
do $$
begin
  if exists (
    select 1
    from public.devices
    where device_key_hash is not null
    group by pg_catalog.lower(device_key_hash)
    having count(*) > 1
  ) then
    raise exception 'Duplicate device key hashes exist; rotate them before applying this migration';
  end if;
end;
$$;

create unique index if not exists devices_unique_device_key_hash_uidx
  on public.devices (pg_catalog.lower(device_key_hash))
  where device_key_hash is not null;

do $$
begin
  if exists (
    select 1
    from public.aquasense_device_policy_versions v
    left join public.devices d on d.id = v.device_id
    where d.id is null
  ) then
    raise exception 'Orphaned device policy-version records exist; repair them before applying this migration';
  end if;
end;
$$;
alter table public.aquasense_device_policy_versions
  add constraint aquasense_device_policy_versions_device_fkey
  foreign key (device_id) references public.devices(id);

create or replace function public.aquasense_reject_device_identity_change()
returns trigger
language plpgsql
set search_path = pg_catalog
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'A registered device identity cannot be deleted';
  end if;
  if new.id is distinct from old.id then
    raise exception 'A registered device identity cannot be changed';
  end if;
  return new;
end;
$$;

revoke all on function public.aquasense_reject_device_identity_change()
  from public, anon, authenticated;
drop trigger if exists aquasense_device_identity_immutable on public.devices;
create trigger aquasense_device_identity_immutable
before update of id on public.devices
for each row execute function public.aquasense_reject_device_identity_change();
drop trigger if exists aquasense_device_identity_no_delete on public.devices;
create trigger aquasense_device_identity_no_delete
before delete on public.devices
for each row execute function public.aquasense_reject_device_identity_change();

-- Enrollment is performed only by a server-managed operator. A device secret
-- is never generated, returned, or placed in a QR code by this database layer.
create table if not exists public.aquasense_enrollment_operators (
  user_id uuid primary key references auth.users(id) on delete cascade,
  enabled boolean not null default true,
  created_at timestamptz not null default now()
);
insert into public.aquasense_enrollment_operators (user_id, enabled)
values ('e7d5ecb9-fa87-437d-9606-6e01070dc44b', true)
on conflict (user_id) do update set enabled = true;

alter table public.aquasense_enrollment_operators enable row level security;
revoke all on public.aquasense_enrollment_operators from public, anon, authenticated;
grant select, insert, update, delete
  on public.aquasense_enrollment_operators to service_role;

create table if not exists public.aquasense_mqtt_device_bindings (
  device_id uuid primary key references public.devices(id) on delete cascade,
  mqtt_username text not null unique check (length(mqtt_username) between 1 and 128),
  enabled boolean not null default true,
  created_at timestamptz not null default now()
);
alter table public.aquasense_mqtt_device_bindings enable row level security;
revoke all on public.aquasense_mqtt_device_bindings from public, anon, authenticated;
grant select, insert, update, delete
  on public.aquasense_mqtt_device_bindings to service_role;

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

  insert into public.aquasense_device_access (device_id, user_id, role)
  values (p_device_id, p_enrolled_by, 'admin');

  return p_device_id;
end;
$$;

revoke all on function public.enroll_aquasense_device(uuid, text, text, uuid)
  from public, anon, authenticated;
grant execute on function public.enroll_aquasense_device(uuid, text, text, uuid)
  to service_role;

-- These privileged RPCs are callable only from trusted server-side code.
revoke all on function public.sync_offline_sensor_readings(uuid, jsonb)
  from public, anon, authenticated;
revoke all on function public.sync_offline_filtration_cycles(uuid, jsonb)
  from public, anon, authenticated;
revoke all on function public.create_aquasense_alert(uuid, text, text, text, text, timestamptz)
  from public, anon, authenticated;
revoke all on function public.manage_aquasense_alert(uuid, text, bigint)
  from public, anon, authenticated;
revoke all on function public.sync_aquasense_alert_event(uuid, text, text, text, text, timestamptz)
  from public, anon, authenticated;
revoke all on function public.start_filtration_cycle(uuid, uuid)
  from public, anon, authenticated;
revoke all on function public.complete_filtration_cycle(uuid, uuid, uuid)
  from public, anon, authenticated;
revoke all on function public.cancel_filtration_cycle(uuid, uuid, uuid)
  from public, anon, authenticated;
revoke all on function public.aquasense_attach_cycle_to_reading()
  from public, anon, authenticated;

grant execute on function public.sync_offline_sensor_readings(uuid, jsonb) to service_role;
grant execute on function public.sync_offline_filtration_cycles(uuid, jsonb) to service_role;
grant execute on function public.create_aquasense_alert(uuid, text, text, text, text, timestamptz)
  to service_role;
grant execute on function public.manage_aquasense_alert(uuid, text, bigint)
  to service_role;
grant execute on function public.sync_aquasense_alert_event(uuid, text, text, text, text, timestamptz)
  to service_role;
grant execute on function public.start_filtration_cycle(uuid, uuid) to service_role;
grant execute on function public.complete_filtration_cycle(uuid, uuid, uuid) to service_role;
grant execute on function public.cancel_filtration_cycle(uuid, uuid, uuid) to service_role;

commit;
