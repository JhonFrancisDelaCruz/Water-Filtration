-- Add explicit per-device MQTT identity and topic fields while preserving
-- the existing unique publisher/device binding. This migration is reversible
-- only at the application/configuration layer; registered device IDs remain
-- immutable and existing owner/access policies remain intact.
begin;

alter table public.devices
  add column if not exists is_active boolean not null default true;

alter table public.aquasense_mqtt_device_bindings
  add column if not exists mqtt_topic text,
  add column if not exists revoked_at timestamptz;

update public.aquasense_mqtt_device_bindings
set mqtt_topic = 'aquasense/devices/' || device_id::text || '/turbidity'
where mqtt_topic is null;

alter table public.aquasense_mqtt_device_bindings
  alter column mqtt_topic set not null;

alter table public.aquasense_mqtt_device_bindings
  add constraint aquasense_mqtt_topic_format_check
  check (
    mqtt_topic ~ '^aquasense/devices/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/turbidity$'
  );

create unique index if not exists aquasense_mqtt_topic_uidx
  on public.aquasense_mqtt_device_bindings (mqtt_topic);

create or replace function public.aquasense_validate_mqtt_binding()
returns trigger
language plpgsql
set search_path = pg_catalog
as $$
begin
  if new.device_id is null
     or new.mqtt_topic is distinct from
        ('aquasense/devices/' || new.device_id::text || '/turbidity') then
    raise exception 'MQTT topic must match the bound device identity';
  end if;
  if tg_op = 'UPDATE'
     and (
       new.device_id is distinct from old.device_id
       or new.mqtt_username is distinct from old.mqtt_username
       or new.mqtt_topic is distinct from old.mqtt_topic
     ) then
    raise exception 'A registered MQTT publisher identity cannot be reassigned';
  end if;
  if new.revoked_at is not null and new.enabled then
    raise exception 'A revoked MQTT publisher must be disabled';
  end if;
  return new;
end;
$$;

revoke all on function public.aquasense_validate_mqtt_binding()
  from public, anon, authenticated;

drop trigger if exists aquasense_validate_mqtt_binding_insert
  on public.aquasense_mqtt_device_bindings;
create trigger aquasense_validate_mqtt_binding_insert
before insert or update on public.aquasense_mqtt_device_bindings
for each row execute function public.aquasense_validate_mqtt_binding();

create or replace function public.aquasense_validate_device_active_change()
returns trigger
language plpgsql
set search_path = pg_catalog
as $$
begin
  if tg_op = 'UPDATE' and old.is_active and not new.is_active then
    update public.aquasense_mqtt_device_bindings
    set enabled = false
    where device_id = new.id
      and revoked_at is null;
  end if;
  return new;
end;
$$;

revoke all on function public.aquasense_validate_device_active_change()
  from public, anon, authenticated;

drop trigger if exists aquasense_validate_device_active_change
  on public.devices;
create trigger aquasense_validate_device_active_change
after update of is_active on public.devices
for each row execute function public.aquasense_validate_device_active_change();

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
      from public.devices d
      join public.aquasense_device_access a
        on a.device_id = d.id
      where d.id = p_device_id
        and d.is_active
        and a.user_id = auth.uid()
        and a.role = any (p_allowed_roles)
    );
$$;

revoke all on function public.aquasense_user_has_device_role(uuid, text[])
  from public, anon, authenticated;
grant execute on function public.aquasense_user_has_device_role(uuid, text[])
  to authenticated;

commit;
