-- Add app lifecycle events to the existing device-scoped alerts table.
begin;

alter table public.alerts
  add column if not exists event_type text not null default 'sensor_threshold',
  add column if not exists event_key text;

alter table public.alerts
  drop constraint if exists alerts_data_source_check;
alter table public.alerts
  add constraint alerts_data_source_check
  check (data_source in ('physical_sensor', 'unverified', 'app_event'));

alter table public.alerts
  drop constraint if exists alerts_event_type_check;
alter table public.alerts
  add constraint alerts_event_type_check
  check (event_type in (
    'sensor_threshold',
    'device_offline',
    'device_online',
    'sensor_disconnected',
    'sensor_uncalibrated',
    'cloud_sync_successful',
    'cloud_sync_failed',
    'filtration_cycle_started',
    'filtration_cycle_completed'
  ));

create unique index if not exists alerts_device_event_key_uidx
  on public.alerts (device_id, event_key)
  where event_key is not null;

grant select (event_type, event_key, data_source, device_reading_id) on public.alerts to anon;

create or replace function public.create_aquasense_alert(
  p_device_id uuid,
  p_event_type text,
  p_event_key text,
  p_message text,
  p_severity text,
  p_created_at timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if p_device_id is distinct from '4427891b-7a76-4512-b797-d158d8c4e619'::uuid then
    raise exception 'Device is not configured for alert events';
  end if;
  if p_event_type is null or p_event_type not in (
    'device_offline', 'device_online', 'sensor_disconnected',
    'sensor_uncalibrated', 'cloud_sync_successful', 'cloud_sync_failed',
    'filtration_cycle_started', 'filtration_cycle_completed'
  ) then
    raise exception 'Unsupported AquaSense alert type';
  end if;
  if p_event_key is null or length(p_event_key) < 1 or length(p_event_key) > 200 then
    raise exception 'Alert event key is invalid';
  end if;
  if p_message is null or length(p_message) < 1 or length(p_message) > 500 then
    raise exception 'Alert message is invalid';
  end if;
  if p_severity is null or p_severity not in ('critical', 'warning', 'info') or p_created_at is null then
    raise exception 'Alert severity or timestamp is invalid';
  end if;

  insert into public.alerts (
    device_id, message, severity, is_read, created_at,
    data_source, event_type, event_key
  )
  values (
    p_device_id, p_message, p_severity, false, p_created_at,
    'app_event', p_event_type, p_event_key
  )
  on conflict (device_id, event_key) where event_key is not null do nothing;
end;
$$;

create or replace function public.manage_aquasense_alert(
  p_device_id uuid,
  p_action text,
  p_alert_id bigint default null
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if p_device_id is distinct from '4427891b-7a76-4512-b797-d158d8c4e619'::uuid then
    raise exception 'Device is not configured for alert management';
  end if;

  if p_action = 'mark_read' and p_alert_id is not null then
    update public.alerts set is_read = true
    where id = p_alert_id and device_id = p_device_id;
  elsif p_action = 'mark_all_read' and p_alert_id is null then
    update public.alerts set is_read = true where device_id = p_device_id;
  elsif p_action = 'clear' and p_alert_id is not null then
    delete from public.alerts where id = p_alert_id and device_id = p_device_id;
  else
    raise exception 'Unsupported AquaSense alert action';
  end if;
end;
$$;

revoke all on function public.create_aquasense_alert(uuid, text, text, text, text, timestamptz)
  from public, authenticated;
revoke all on function public.manage_aquasense_alert(uuid, text, bigint)
  from public, authenticated;
grant execute on function public.create_aquasense_alert(uuid, text, text, text, text, timestamptz) to anon;
grant execute on function public.manage_aquasense_alert(uuid, text, bigint) to anon;

commit;
