begin;

select plan(12);

select ok(
  exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'sensor_readings'
      and column_name = 'sensor_voltage'
  ),
  'sensor_voltage column exists'
);

select ok(
  exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'sensor_readings'
      and column_name = 'ntu_value'
  ),
  'ntu_value column exists'
);

select ok(
  exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'sensor_readings'
      and column_name = 'ntu_calibrated'
  ),
  'ntu_calibrated column exists'
);

select ok(
  exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'sensor_readings'
      and column_name = 'clarity_percentage'
  ),
  'clarity_percentage column exists'
);

select ok(
  exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'sensor_readings'
      and column_name = 'turbidity_value'
      and is_nullable = 'NO'
  ),
  'raw ADC column remains required for new writes'
);

select ok(
  exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'sensor_readings'
      and column_name = 'sensor_voltage'
      and is_nullable = 'YES'
  ),
  'sensor_voltage remains nullable'
);

select ok(
  exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'sensor_readings'
      and column_name = 'ntu_value'
      and is_nullable = 'YES'
  ),
  'ntu_value remains nullable'
);

select ok(
  exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'sensor_readings'
      and column_name = 'clarity_percentage'
      and is_nullable = 'YES'
  ),
  'clarity_percentage remains nullable'
);

select ok(
  exists (
    select 1
    from pg_constraint c
    where c.conrelid = 'public.sensor_readings'::regclass
      and c.conname = 'sensor_readings_calibrated_ntu_check'
      and pg_get_constraintdef(c.oid) ilike '%ntu_value IS NULL%'
  ),
  'uncalibrated readings cannot store an NTU value'
);

select ok(
  has_function_privilege(
    'service_role',
    'public.sync_offline_sensor_readings(uuid,jsonb)',
    'EXECUTE'
  ),
  'service_role can execute offline sync'
);

select ok(
  not has_function_privilege(
    'anon',
    'public.sync_offline_sensor_readings(uuid,jsonb)',
    'EXECUTE'
  ),
  'anon cannot execute offline sync'
);

select ok(
  not has_function_privilege(
    'authenticated',
    'public.sync_offline_sensor_readings(uuid,jsonb)',
    'EXECUTE'
  ),
  'authenticated cannot execute offline sync'
);

select * from finish();

rollback;
