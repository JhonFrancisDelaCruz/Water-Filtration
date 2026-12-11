begin;

alter table public.sensor_readings
  add column if not exists ntu_calibrated boolean not null default false,
  add column if not exists clarity_percentage numeric(5, 2);

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'sensor_readings_calibrated_ntu_check'
      and conrelid = 'public.sensor_readings'::regclass
  ) then
    alter table public.sensor_readings
      add constraint sensor_readings_calibrated_ntu_check
      check (
        (
          ntu_calibrated
          and ntu_value is not null
          and sensor_voltage is not null
        )
        or (
          not ntu_calibrated
          and ntu_value is null
        )
      );
  end if;

  if not exists (
    select 1
    from pg_constraint
    where conname = 'sensor_readings_clarity_percentage_range_check'
      and conrelid = 'public.sensor_readings'::regclass
  ) then
    alter table public.sensor_readings
      add constraint sensor_readings_clarity_percentage_range_check
      check (clarity_percentage is null or clarity_percentage between 0 and 100);
  end if;
end;
$$;

grant select (sensor_voltage, ntu_value, ntu_calibrated, clarity_percentage)
  on public.sensor_readings to authenticated;

comment on column public.sensor_readings.turbidity_value is
  'Raw 12-bit ADC value (0-4095) retained independently from voltage, NTU, and clarity.';
comment on column public.sensor_readings.ntu_value is
  'NTU from a validated firmware calibration; new readings store NULL until calibration is available.';
comment on column public.sensor_readings.ntu_calibrated is
  'True only when ntu_value was produced by a validated reference-solution calibration.';
comment on column public.sensor_readings.clarity_percentage is
  'Relative clarity percentage, separate from NTU and calculated from the existing ADC reference scale.';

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
  v_turbidity_value_numeric numeric;
  v_turbidity_value integer;
  v_ntu numeric;
  v_sensor_voltage numeric;
  v_clarity_percentage numeric;
  v_ntu_calibrated boolean;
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
    v_inserted_id := null;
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

      if pg_catalog.jsonb_typeof(v_item->'water_status') is distinct from 'string'
         or pg_catalog.jsonb_typeof(v_item->'created_at') is distinct from 'string'
         or pg_catalog.jsonb_typeof(v_item->'ntu_calibrated') is distinct from 'boolean'
         or pg_catalog.jsonb_typeof(v_item->'turbidity_value') is distinct from 'number'
         or (v_item ? 'sensor_voltage'
           and pg_catalog.jsonb_typeof(v_item->'sensor_voltage') not in ('number', 'null'))
         or (v_item ? 'ntu_value'
           and pg_catalog.jsonb_typeof(v_item->'ntu_value') not in ('number', 'null'))
         or (v_item ? 'clarity_percentage'
           and pg_catalog.jsonb_typeof(v_item->'clarity_percentage') not in ('number', 'null')) then
        device_reading_id := v_reading_id;
        synced := false;
        return next;
        continue;
      end if;

      v_status := v_item->>'water_status';
      v_created_at := (v_item->>'created_at')::timestamptz;
      v_ntu_calibrated := (v_item->>'ntu_calibrated')::boolean;
      v_turbidity_value_numeric := (v_item->>'turbidity_value')::numeric;
      if v_turbidity_value_numeric <> trunc(v_turbidity_value_numeric)
         or v_turbidity_value_numeric < 0
         or v_turbidity_value_numeric > 4095 then
        device_reading_id := v_reading_id;
        synced := false;
        return next;
        continue;
      end if;
      v_turbidity_value := v_turbidity_value_numeric::integer;
      v_sensor_voltage := case
        when pg_catalog.jsonb_typeof(v_item->'sensor_voltage') = 'number'
          then (v_item->>'sensor_voltage')::numeric
        else null
      end;
      v_ntu := case
        when pg_catalog.jsonb_typeof(v_item->'ntu_value') = 'number'
          then (v_item->>'ntu_value')::numeric
        else null
      end;
      v_clarity_percentage := case
        when pg_catalog.jsonb_typeof(v_item->'clarity_percentage') = 'number'
          then (v_item->>'clarity_percentage')::numeric
        else null
      end;

      if v_status not in ('Good', 'Warning', 'Poor', 'Uncalibrated')
         or v_created_at is null
         or v_turbidity_value is null
         or (v_sensor_voltage is not null
           and (v_sensor_voltage < 0 or v_sensor_voltage > 5))
         or (v_clarity_percentage is not null
           and (v_clarity_percentage < 0 or v_clarity_percentage > 100))
         or (v_ntu_calibrated
           and (v_ntu is null or v_sensor_voltage is null or v_ntu < 0 or v_ntu > 3000))
         or (not v_ntu_calibrated and v_ntu is not null) then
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
        sensor_voltage,
        ntu_value,
        ntu_calibrated,
        clarity_percentage,
        water_status,
        created_at
      )
      values (
        v_reading_id,
        v_reading_id,
        'physical_sensor',
        p_device_id,
        v_turbidity_value,
        v_sensor_voltage,
        v_ntu,
        v_ntu_calibrated,
        v_clarity_percentage,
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
          and v_existing.water_status = v_status
          and v_existing.created_at = v_created_at
          and v_existing.turbidity_value = v_turbidity_value
          and (
            (
              v_ntu_calibrated
              and v_existing.ntu_calibrated
              and v_existing.ntu_value is not distinct from v_ntu
              and v_existing.sensor_voltage is not distinct from v_sensor_voltage
              and v_existing.clarity_percentage is not distinct from v_clarity_percentage
            )
            or (
              not v_ntu_calibrated
              and not v_existing.ntu_calibrated
              and v_existing.ntu_value is null
              and v_existing.sensor_voltage is not distinct from v_sensor_voltage
              and v_existing.clarity_percentage is not distinct from v_clarity_percentage
            )
          );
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

revoke all on function public.sync_offline_sensor_readings(uuid, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.sync_offline_sensor_readings(uuid, jsonb)
  to service_role;

commit;
