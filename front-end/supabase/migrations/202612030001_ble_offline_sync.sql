-- Idempotent offline BLE reading & filtration cycle synchronization RPCs.
-- Keeps existing tables and columns unchanged; review before running `supabase db push --remote`.
begin;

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
set search_path = pg_catalog, public
as $$
declare
  v_item jsonb;
  v_reading_id uuid;
  v_value integer;
  v_status text;
  v_created_at timestamptz;
  v_inserted_id bigint;
  v_prev_status text;
  v_max_seen timestamptz;
begin
  if p_device_id <> '4427891b-7a76-4512-b797-d158d8c4e619'::uuid then
    raise exception 'Device is not authorized for offline sync';
  end if;

  if p_readings is null or jsonb_typeof(p_readings) <> 'array' then
    return;
  end if;

  if jsonb_array_length(p_readings) > 100 then
    raise exception 'Batch size exceeds 100 readings';
  end if;

  for v_item in select value from jsonb_array_elements(p_readings)
  loop
    v_reading_id := nullif(v_item->>'device_reading_id', '')::uuid;
    v_value := (v_item->>'turbidity_value')::integer;
    v_status := v_item->>'water_status';
    v_created_at := (v_item->>'created_at')::timestamptz;

    if v_reading_id is null
       or v_value is null or v_value < 0 or v_value > 4095
       or v_status not in ('Good', 'Warning', 'Poor', 'Uncalibrated')
       or v_created_at is null then
      continue;
    end if;

    v_inserted_id := null;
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
      v_value,
      v_status,
      v_created_at
    )
    on conflict (device_id, device_reading_id) do nothing
    returning id into v_inserted_id;

    if v_inserted_id is not null and v_status in ('Warning', 'Poor') then
      select sr.water_status into v_prev_status
      from public.sensor_readings sr
      where sr.device_id = p_device_id
        and sr.data_source = 'physical_sensor'
        and sr.created_at < v_created_at
      order by sr.created_at desc, sr.id desc
      limit 1;

      if v_prev_status is null or v_prev_status <> v_status then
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
          lower(v_status),
          false,
          v_created_at
        )
        on conflict (device_id, device_reading_id) do nothing;
      end if;
    end if;

    if v_max_seen is null or v_created_at > v_max_seen then
      v_max_seen := v_created_at;
    end if;

    device_reading_id := v_reading_id;
    synced := true;
    return next;
  end loop;

  if v_max_seen is not null then
    update public.devices
    set last_seen = greatest(coalesce(last_seen, v_max_seen), v_max_seen)
    where id = p_device_id;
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
set search_path = pg_catalog, public
as $$
declare
  v_item jsonb;
  v_start_op uuid;
  v_comp_op uuid;
  v_cancel_op uuid;
  v_status text;
  v_started timestamptz;
  v_completed timestamptz;
  v_cancelled timestamptz;
  v_initial numeric;
  v_final numeric;
  v_existing public.filtration_cycles;
  v_next_number integer;
begin
  if p_device_id <> '4427891b-7a76-4512-b797-d158d8c4e619'::uuid then
    raise exception 'Device is not authorized for offline cycle sync';
  end if;

  if p_cycles is null or jsonb_typeof(p_cycles) <> 'array' then
    return;
  end if;

  perform 1 from public.devices where id = p_device_id for update;
  if not found then
    return;
  end if;

  for v_item in select value from jsonb_array_elements(p_cycles)
  loop
    v_start_op := nullif(v_item->>'start_operation_id', '')::uuid;
    v_comp_op := nullif(v_item->>'completion_operation_id', '')::uuid;
    v_cancel_op := nullif(v_item->>'cancellation_operation_id', '')::uuid;
    v_status := v_item->>'status';
    v_started := (v_item->>'started_at')::timestamptz;
    v_completed := nullif(v_item->>'completed_at', '')::timestamptz;
    v_cancelled := nullif(v_item->>'cancelled_at', '')::timestamptz;
    v_initial := nullif(v_item->>'initial_turbidity', '')::numeric;
    v_final := nullif(v_item->>'final_turbidity', '')::numeric;

    if v_start_op is null or v_started is null or v_status not in ('in_progress', 'completed', 'cancelled') then
      continue;
    end if;

    select * into v_existing
    from public.filtration_cycles c
    where c.device_id = p_device_id
      and c.start_operation_id = v_start_op;

    if found then
      if v_existing.status = 'in_progress' and v_status in ('completed', 'cancelled') then
        update public.filtration_cycles
        set status = v_status,
            completed_at = case when v_status = 'completed' then coalesce(v_completed, now()) else completed_at end,
            cancelled_at = case when v_status = 'cancelled' then coalesce(v_cancelled, now()) else cancelled_at end,
            final_turbidity = case when v_status = 'completed' then coalesce(v_final, final_turbidity) else final_turbidity end,
            completion_operation_id = case when v_status = 'completed' then v_comp_op else completion_operation_id end,
            cancellation_operation_id = case when v_status = 'cancelled' then v_cancel_op else cancellation_operation_id end
        where id = v_existing.id;
      end if;
    else
      -- Skip creating an in_progress row if another active cycle already exists on the server.
      if v_status = 'in_progress' and exists (
        select 1 from public.filtration_cycles c
        where c.device_id = p_device_id and c.status = 'in_progress'
      ) then
        continue;
      end if;

      select coalesce(max(c.cycle_number), 0) + 1 into v_next_number
      from public.filtration_cycles c
      where c.device_id = p_device_id;

      insert into public.filtration_cycles (
        device_id,
        cycle_number,
        start_operation_id,
        completion_operation_id,
        cancellation_operation_id,
        started_at,
        completed_at,
        cancelled_at,
        initial_turbidity,
        final_turbidity,
        status
      )
      values (
        p_device_id,
        v_next_number,
        v_start_op,
        v_comp_op,
        v_cancel_op,
        v_started,
        v_completed,
        v_cancelled,
        v_initial,
        v_final,
        v_status
      )
      on conflict (device_id, start_operation_id) do nothing;
    end if;

    start_operation_id := v_start_op;
    synced := true;
    return next;
  end loop;
end;
$$;

revoke all on function public.sync_offline_sensor_readings(uuid, jsonb) from public, anon, authenticated;
revoke all on function public.sync_offline_filtration_cycles(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.sync_offline_sensor_readings(uuid, jsonb) to anon;
grant execute on function public.sync_offline_filtration_cycles(uuid, jsonb) to anon;

commit;
