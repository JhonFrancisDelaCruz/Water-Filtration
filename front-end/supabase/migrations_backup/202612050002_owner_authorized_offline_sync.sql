-- Secure app-originated offline synchronization with server-managed ownership.
-- This migration is additive: it preserves existing device records and indexes.
begin;

create table if not exists public.aquasense_device_owners (
  device_id uuid primary key references public.devices(id) on delete cascade,
  user_id uuid not null unique references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

do $$
declare
  v_device_id uuid := '4427891b-7a76-4512-b797-d158d8c4e619'::uuid;
  v_owner_id uuid := 'e7d5ecb9-fa87-437d-9606-6e01070dc44b'::uuid;
  v_assigned_owner uuid;
begin
  if not exists (
    select 1 from public.devices where id = v_device_id
  ) then
    raise exception 'Initial Owner assignment device was not found';
  end if;

  if not exists (
    select 1 from auth.users where id = v_owner_id
  ) then
    raise exception 'Initial Owner Auth user was not found';
  end if;

  insert into public.aquasense_device_owners (device_id, user_id)
  values (v_device_id, v_owner_id)
  on conflict (device_id) do nothing;

  select user_id into v_assigned_owner
  from public.aquasense_device_owners
  where device_id = v_device_id;

  if v_assigned_owner is distinct from v_owner_id then
    raise exception 'Device already has a different Owner assignment';
  end if;
end;
$$;

alter table public.aquasense_device_owners enable row level security;
revoke all on public.aquasense_device_owners from public, anon, authenticated;
grant select, insert, update, delete on public.aquasense_device_owners to service_role;

-- This app has a deliberately public, device-scoped read surface. Authenticated
-- requests need the same column and row limits because they use role=authenticated.
grant select (id, device_name, is_online, last_seen, created_at)
  on public.devices to authenticated;
grant select (id, device_id, turbidity_value, water_status, created_at, data_source, cycle_id)
  on public.sensor_readings to authenticated;
grant select (id, device_id, device_reading_id, message, severity, is_read, created_at,
              event_type, event_key, data_source)
  on public.alerts to authenticated;
grant select on public.filtration_cycles to authenticated;

drop policy if exists aquasense_app_device_read_authenticated on public.devices;
create policy aquasense_app_device_read_authenticated on public.devices
  for select to authenticated
  using (id = '4427891b-7a76-4512-b797-d158d8c4e619'::uuid);

drop policy if exists aquasense_app_readings_read_authenticated on public.sensor_readings;
create policy aquasense_app_readings_read_authenticated on public.sensor_readings
  for select to authenticated
  using (device_id = '4427891b-7a76-4512-b797-d158d8c4e619'::uuid);

drop policy if exists aquasense_app_alerts_read_authenticated on public.alerts;
create policy aquasense_app_alerts_read_authenticated on public.alerts
  for select to authenticated
  using (device_id = '4427891b-7a76-4512-b797-d158d8c4e619'::uuid);

drop policy if exists aquasense_app_cycles_read_authenticated on public.filtration_cycles;
create policy aquasense_app_cycles_read_authenticated on public.filtration_cycles
  for select to authenticated
  using (device_id = '4427891b-7a76-4512-b797-d158d8c4e619'::uuid);

-- No client role can mutate application data or issue table-wide destructive DDL.
revoke insert, update, delete, truncate, references, trigger
  on public.devices, public.sensor_readings, public.alerts, public.filtration_cycles
  from public, anon, authenticated;
revoke update (is_read) on public.alerts from public, anon, authenticated;
drop policy if exists aquasense_app_alerts_mark_read on public.alerts;

create or replace function public.sync_offline_sensor_readings(
  p_device_id uuid,
  p_readings jsonb
)
returns table (
  device_reading_id uuid,
  synced boolean
)
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_item jsonb;
  v_id_text text;
  v_reading_id uuid;
  v_value numeric;
  v_status text;
  v_created_at timestamptz;
  v_inserted_id bigint;
  v_existing public.sensor_readings%rowtype;
  v_previous_status text;
  v_max_seen timestamptz;
  v_matches boolean;
begin
  if p_device_id is null then
    raise exception 'Device is required';
  end if;
  if p_readings is null or pg_catalog.jsonb_typeof(p_readings) <> 'array' then
    raise exception 'Readings must be a JSON array';
  end if;
  if pg_catalog.jsonb_array_length(p_readings) > 100 then
    raise exception 'Batch size exceeds 100 readings';
  end if;
  perform 1 from public.devices d where d.id = p_device_id;
  if not found then
    raise exception 'Device was not found';
  end if;

  for v_item in select value from pg_catalog.jsonb_array_elements(p_readings)
  loop
    v_reading_id := null;
    v_matches := false;
    begin
      if pg_catalog.jsonb_typeof(v_item) <> 'object' then
        continue;
      end if;

      v_id_text := v_item->>'device_reading_id';
      if v_id_text is null or v_id_text !~*
        '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
        continue;
      end if;
      v_reading_id := v_id_text::uuid;

      if pg_catalog.jsonb_typeof(v_item->'turbidity_value') is distinct from 'number'
         or pg_catalog.jsonb_typeof(v_item->'water_status') is distinct from 'string'
         or pg_catalog.jsonb_typeof(v_item->'created_at') is distinct from 'string' then
        device_reading_id := v_reading_id;
        synced := false;
        return next;
        continue;
      end if;

      v_value := (v_item->>'turbidity_value')::numeric;
      v_status := v_item->>'water_status';
      v_created_at := (v_item->>'created_at')::timestamptz;
      if v_value is null or v_status is null or v_created_at is null
         or v_value <> pg_catalog.trunc(v_value)
         or v_value < 0 or v_value > 4095
         or v_status not in ('Good', 'Warning', 'Poor', 'Uncalibrated')
         or v_created_at is null then
        device_reading_id := v_reading_id;
        synced := false;
        return next;
        continue;
      end if;

      insert into public.sensor_readings (
        reading_id,
        device_reading_id,
        data_source,
        device_id,
        turbidity_value,
        water_status,
        created_at
      )
      values (
        v_reading_id,
        v_reading_id,
        'physical_sensor',
        p_device_id,
        v_value::integer,
        v_status,
        v_created_at
      )
      on conflict (device_id, device_reading_id) do nothing
      returning id into v_inserted_id;

      if v_inserted_id is not null then
        v_matches := true;

        if v_status in ('Warning', 'Poor') then
          select sr.water_status into v_previous_status
          from public.sensor_readings sr
          where sr.device_id = p_device_id
            and sr.data_source = 'physical_sensor'
            and sr.created_at < v_created_at
          order by sr.created_at desc, sr.id desc
          limit 1;

          if v_previous_status is null or v_previous_status <> v_status then
            insert into public.alerts (
              device_reading_id,
              data_source,
              device_id,
              message,
              severity,
              is_read,
              created_at
            )
            values (
              v_reading_id,
              'physical_sensor',
              p_device_id,
              case
                when v_status = 'Poor' then 'Turbidity reached the poor water quality range. Check the water and filter.'
                else 'Turbidity reached the warning range. Monitor the filter and water quality.'
              end,
              pg_catalog.lower(v_status),
              false,
              v_created_at
            )
            on conflict (device_id, device_reading_id) do nothing;
          end if;
        end if;
      else
        select sr.* into v_existing
        from public.sensor_readings sr
        where sr.device_id = p_device_id
          and sr.device_reading_id = v_reading_id;

        v_matches := found
          and v_existing.reading_id = v_reading_id
          and v_existing.data_source = 'physical_sensor'
          and v_existing.turbidity_value = v_value::integer
          and v_existing.water_status = v_status
          and v_existing.created_at = v_created_at;
      end if;

      if v_matches and (v_max_seen is null or v_created_at > v_max_seen) then
        v_max_seen := v_created_at;
      end if;
      device_reading_id := v_reading_id;
      synced := v_matches;
      return next;
    exception
      when data_exception or integrity_constraint_violation then
        if v_reading_id is not null then
          device_reading_id := v_reading_id;
          synced := false;
          return next;
        end if;
    end;
  end loop;

  if v_max_seen is not null then
    update public.devices d
    set last_seen = greatest(coalesce(d.last_seen, v_max_seen), v_max_seen)
    where d.id = p_device_id;
  end if;
end;
$$;

create or replace function public.sync_offline_filtration_cycles(
  p_device_id uuid,
  p_cycles jsonb
)
returns table (
  start_operation_id uuid,
  synced boolean
)
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_item jsonb;
  v_start_text text;
  v_comp_text text;
  v_cancel_text text;
  v_start_op uuid;
  v_comp_op uuid;
  v_cancel_op uuid;
  v_status text;
  v_started timestamptz;
  v_completed timestamptz;
  v_cancelled timestamptz;
  v_initial numeric;
  v_final numeric;
  v_existing public.filtration_cycles%rowtype;
  v_next_number integer;
  v_has_existing boolean;
  v_ok boolean;
  v_conflicting_operation boolean;
begin
  if p_device_id is null then
    raise exception 'Device is required';
  end if;
  if p_cycles is null or pg_catalog.jsonb_typeof(p_cycles) <> 'array' then
    raise exception 'Cycles must be a JSON array';
  end if;
  if pg_catalog.jsonb_array_length(p_cycles) > 100 then
    raise exception 'Batch size exceeds 100 cycles';
  end if;

  perform 1 from public.devices d where d.id = p_device_id for update;
  if not found then
    raise exception 'Device was not found';
  end if;

  for v_item in select value from pg_catalog.jsonb_array_elements(p_cycles)
  loop
    v_start_op := null;
    v_comp_op := null;
    v_cancel_op := null;
    v_ok := false;
    v_has_existing := false;

    begin
      if pg_catalog.jsonb_typeof(v_item) <> 'object' then
        continue;
      end if;
      v_start_text := v_item->>'start_operation_id';
      if v_start_text is null or v_start_text !~*
        '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
        continue;
      end if;
      v_start_op := v_start_text::uuid;

      v_comp_text := nullif(v_item->>'completion_operation_id', '');
      v_cancel_text := nullif(v_item->>'cancellation_operation_id', '');
      if (v_comp_text is not null and v_comp_text !~*
            '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
         or (v_cancel_text is not null and v_cancel_text !~*
            '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') then
        start_operation_id := v_start_op;
        synced := false;
        return next;
        continue;
      end if;
      v_comp_op := case when v_comp_text is null then null else v_comp_text::uuid end;
      v_cancel_op := case when v_cancel_text is null then null else v_cancel_text::uuid end;
      v_status := v_item->>'status';

      if pg_catalog.jsonb_typeof(v_item->'started_at') <> 'string'
         or (v_item ? 'completed_at' and pg_catalog.jsonb_typeof(v_item->'completed_at') not in ('string', 'null'))
         or (v_item ? 'cancelled_at' and pg_catalog.jsonb_typeof(v_item->'cancelled_at') not in ('string', 'null'))
         or (v_item ? 'initial_turbidity' and pg_catalog.jsonb_typeof(v_item->'initial_turbidity') not in ('number', 'null'))
         or (v_item ? 'final_turbidity' and pg_catalog.jsonb_typeof(v_item->'final_turbidity') not in ('number', 'null')) then
        start_operation_id := v_start_op;
        synced := false;
        return next;
        continue;
      end if;

      v_started := (v_item->>'started_at')::timestamptz;
      v_completed := nullif(v_item->>'completed_at', '')::timestamptz;
      v_cancelled := nullif(v_item->>'cancelled_at', '')::timestamptz;
      v_initial := nullif(v_item->>'initial_turbidity', '')::numeric;
      v_final := nullif(v_item->>'final_turbidity', '')::numeric;

      if v_status is null
         or v_status not in ('in_progress', 'completed', 'cancelled')
         or v_started is null
         or (v_initial is not null and (v_initial < 0 or v_initial > 4095 or v_initial <> pg_catalog.trunc(v_initial)))
         or (v_final is not null and (v_final < 0 or v_final > 4095 or v_final <> pg_catalog.trunc(v_final)))
         or v_start_op = v_comp_op
         or v_start_op = v_cancel_op
         or (v_comp_op is not null and v_comp_op = v_cancel_op)
         or (v_status = 'in_progress' and (
              v_comp_op is not null or v_cancel_op is not null
              or v_completed is not null or v_cancelled is not null or v_final is not null))
         or (v_status = 'completed' and (
              v_comp_op is null or v_cancel_op is not null or v_completed is null
              or v_cancelled is not null or v_completed < v_started))
         or (v_status = 'cancelled' and (
              v_cancel_op is null or v_comp_op is not null or v_cancelled is null
              or v_completed is not null or v_final is not null or v_cancelled < v_started)) then
        start_operation_id := v_start_op;
        synced := false;
        return next;
        continue;
      end if;

      select c.* into v_existing
      from public.filtration_cycles c
      where c.device_id = p_device_id
        and c.start_operation_id = v_start_op
      for update;
      v_has_existing := found;

      select exists (
        select 1
        from public.filtration_cycles c
        where c.device_id = p_device_id
          and (v_existing.id is null or c.id <> v_existing.id)
          and (
            c.start_operation_id in (v_start_op, v_comp_op, v_cancel_op)
            or c.completion_operation_id in (v_start_op, v_comp_op, v_cancel_op)
            or c.cancellation_operation_id in (v_start_op, v_comp_op, v_cancel_op)
          )
      ) into v_conflicting_operation;

      if v_conflicting_operation then
        start_operation_id := v_start_op;
        synced := false;
        return next;
        continue;
      end if;

      if v_has_existing then
        if v_existing.started_at is distinct from v_started
           or v_existing.initial_turbidity is distinct from v_initial then
          v_ok := false;
        elsif v_existing.status = v_status then
          v_ok := v_existing.completed_at is not distinct from v_completed
            and v_existing.cancelled_at is not distinct from v_cancelled
            and v_existing.final_turbidity is not distinct from v_final
            and v_existing.completion_operation_id is not distinct from v_comp_op
            and v_existing.cancellation_operation_id is not distinct from v_cancel_op;
        elsif v_existing.status = 'in_progress' and v_status in ('completed', 'cancelled') then
          update public.filtration_cycles c
          set status = v_status,
              completed_at = v_completed,
              cancelled_at = v_cancelled,
              final_turbidity = v_final,
              completion_operation_id = v_comp_op,
              cancellation_operation_id = v_cancel_op
          where c.id = v_existing.id
            and c.device_id = p_device_id
            and c.status = 'in_progress'
          returning c.* into v_existing;
          v_ok := found;
        end if;
      else
        if v_status = 'in_progress' and exists (
          select 1 from public.filtration_cycles c
          where c.device_id = p_device_id and c.status = 'in_progress'
        ) then
          v_ok := false;
        else
          select coalesce(max(c.cycle_number), 0) + 1
            into v_next_number
          from public.filtration_cycles c
          where c.device_id = p_device_id;

          insert into public.filtration_cycles (
            device_id, cycle_number, start_operation_id, completion_operation_id,
            cancellation_operation_id, started_at, completed_at, cancelled_at,
            initial_turbidity, final_turbidity, status
          )
          values (
            p_device_id, v_next_number, v_start_op, v_comp_op,
            v_cancel_op, v_started, v_completed, v_cancelled,
            v_initial, v_final, v_status
          )
          returning * into v_existing;
          v_ok := found;
        end if;
      end if;

      start_operation_id := v_start_op;
      synced := v_ok;
      return next;
    exception
      when data_exception or integrity_constraint_violation then
        if v_start_op is not null then
          start_operation_id := v_start_op;
          synced := false;
          return next;
        end if;
    end;
  end loop;
end;
$$;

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
set search_path = pg_catalog
as $$
begin
  if p_device_id is null or not exists (
    select 1 from public.devices d where d.id = p_device_id
  ) then
    raise exception 'Device was not found';
  end if;
  if p_event_type is null or p_event_type not in (
    'device_offline', 'device_online', 'sensor_disconnected',
    'sensor_uncalibrated', 'cloud_sync_successful', 'cloud_sync_failed',
    'filtration_cycle_started', 'filtration_cycle_completed'
  ) then
    raise exception 'Unsupported AquaSense alert type';
  end if;
  if p_event_key is null or pg_catalog.length(p_event_key) < 1 or pg_catalog.length(p_event_key) > 200 then
    raise exception 'Alert event key is invalid';
  end if;
  if p_message is null or pg_catalog.length(p_message) < 1 or pg_catalog.length(p_message) > 500 then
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
set search_path = pg_catalog
as $$
begin
  if p_device_id is null or not exists (
    select 1 from public.devices d where d.id = p_device_id
  ) then
    raise exception 'Device was not found';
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

create or replace function public.sync_aquasense_alert_event(
  p_device_id uuid,
  p_event_type text,
  p_event_key text,
  p_message text,
  p_severity text,
  p_created_at timestamptz
)
returns table (
  event_key text,
  synced boolean
)
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_inserted_id bigint;
  v_existing public.alerts%rowtype;
begin
  if p_device_id is null or not exists (
    select 1 from public.devices d where d.id = p_device_id
  ) then
    raise exception 'Device was not found';
  end if;
  if p_event_type is null or p_event_type not in (
    'device_offline', 'device_online', 'sensor_disconnected',
    'sensor_uncalibrated', 'cloud_sync_successful', 'cloud_sync_failed',
    'filtration_cycle_started', 'filtration_cycle_completed'
  ) then
    raise exception 'Unsupported AquaSense alert type';
  end if;
  if p_event_key is null or pg_catalog.length(p_event_key) < 1 or pg_catalog.length(p_event_key) > 200
     or p_message is null or pg_catalog.length(p_message) < 1 or pg_catalog.length(p_message) > 500
     or p_severity is null or p_severity not in ('critical', 'warning', 'info')
     or p_created_at is null then
    raise exception 'Alert event data is invalid';
  end if;

  insert into public.alerts (
    device_id, message, severity, is_read, created_at,
    data_source, event_type, event_key
  )
  values (
    p_device_id, p_message, p_severity, false, p_created_at,
    'app_event', p_event_type, p_event_key
  )
  on conflict (device_id, event_key) where event_key is not null
  do nothing
  returning id into v_inserted_id;

  if v_inserted_id is not null then
    event_key := p_event_key;
    synced := true;
    return next;
    return;
  end if;

  select a.* into v_existing
  from public.alerts a
  where a.device_id = p_device_id and a.event_key = p_event_key;

  event_key := p_event_key;
  synced := found
    and v_existing.data_source = 'app_event'
    and v_existing.event_type = p_event_type
    and v_existing.message = p_message
    and v_existing.severity = p_severity
    and v_existing.created_at = p_created_at;
  return next;
end;
$$;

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
