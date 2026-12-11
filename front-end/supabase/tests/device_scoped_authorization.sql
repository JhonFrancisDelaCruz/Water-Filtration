-- Run only against a disposable local Supabase database after all migrations.
-- All fixtures are generated per run and the transaction is rolled back.
begin;

create temporary table aquasense_test_ids on commit drop as
select
  gen_random_uuid() as owner_a_user_id,
  gen_random_uuid() as admin_user_id,
  gen_random_uuid() as owner_b_user_id,
  gen_random_uuid() as viewer_user_id,
  gen_random_uuid() as unassigned_user_id,
  gen_random_uuid() as device_a_id,
  gen_random_uuid() as device_b_id,
  gen_random_uuid() as cycle_a_id,
  gen_random_uuid() as cycle_b_id,
  gen_random_uuid() as cycle_a_start_op_id,
  gen_random_uuid() as cycle_a_complete_op_id,
  gen_random_uuid() as cycle_a_replay_op_id,
  gen_random_uuid() as reading_a_id,
  gen_random_uuid() as reading_b_id,
  gen_random_uuid() as alert_a_id,
  gen_random_uuid() as alert_b_id;

insert into auth.users (id, aud, role, email, encrypted_password, email_confirmed_at)
select owner_a_user_id, 'authenticated', 'authenticated',
       owner_a_user_id::text || '@test.invalid', '', now()
from aquasense_test_ids
union all
select admin_user_id, 'authenticated', 'authenticated',
       admin_user_id::text || '@test.invalid', '', now()
from aquasense_test_ids
union all
select owner_b_user_id, 'authenticated', 'authenticated',
       owner_b_user_id::text || '@test.invalid', '', now()
from aquasense_test_ids
union all
select viewer_user_id, 'authenticated', 'authenticated',
       viewer_user_id::text || '@test.invalid', '', now()
from aquasense_test_ids
union all
select unassigned_user_id, 'authenticated', 'authenticated',
       unassigned_user_id::text || '@test.invalid', '', now()
from aquasense_test_ids;

insert into public.devices (id, device_name, device_key_hash)
select device_a_id, 'RLS test device A', repeat('a', 64) from aquasense_test_ids
union all
select device_b_id, 'RLS test device B', repeat('b', 64) from aquasense_test_ids;

insert into public.aquasense_device_owners (device_id, user_id)
select device_a_id, owner_a_user_id from aquasense_test_ids
union all
select device_b_id, owner_b_user_id from aquasense_test_ids;

insert into public.aquasense_device_access (device_id, user_id, role)
select device_a_id, owner_a_user_id, 'owner' from aquasense_test_ids
union all
select device_a_id, admin_user_id, 'admin' from aquasense_test_ids
union all
select device_b_id, owner_b_user_id, 'owner' from aquasense_test_ids
union all
select device_b_id, viewer_user_id, 'viewer' from aquasense_test_ids;

insert into public.aquasense_mqtt_device_bindings
  (device_id, mqtt_username, mqtt_topic, enabled)
select device_a_id, 'mqtt-test-device-a',
       'aquasense/devices/' || device_a_id::text || '/turbidity', true
from aquasense_test_ids
union all
select device_b_id, 'mqtt-test-device-b',
       'aquasense/devices/' || device_b_id::text || '/turbidity', true
from aquasense_test_ids;

insert into public.aquasense_admin_signing_keys (device_id, user_id, public_key_hex)
select device_a_id, owner_a_user_id, repeat('c', 128) from aquasense_test_ids
union all
select device_a_id, admin_user_id, repeat('d', 128) from aquasense_test_ids
union all
select device_b_id, owner_b_user_id, repeat('e', 128) from aquasense_test_ids;

insert into public.filtration_cycles (
  id, device_id, cycle_number, start_operation_id, started_at, status
)
select cycle_b_id, device_b_id, 910001, gen_random_uuid(), now(), 'in_progress'
from aquasense_test_ids;

do $$
declare
  device_a uuid;
  admin_a uuid;
  start_op uuid;
  started public.filtration_cycles;
begin
  select device_a_id, admin_user_id, cycle_a_start_op_id
    into device_a, admin_a, start_op
  from aquasense_test_ids;
  select * into started
  from public.start_filtration_cycle(device_a, admin_a, repeat('d', 128), start_op);
  update aquasense_test_ids set cycle_a_id = started.id;
end;
$$;

insert into public.sensor_readings (
  reading_id, device_reading_id, data_source, device_id, cycle_id,
  turbidity_value, water_status, created_at
)
select reading_a_id, reading_a_id, 'physical_sensor', device_a_id, cycle_a_id,
       100, 'Good', now()
from aquasense_test_ids
union all
select reading_b_id, reading_b_id, 'physical_sensor', device_b_id, cycle_b_id,
       200, 'Good', now()
from aquasense_test_ids;

insert into public.sensor_readings (
  reading_id, device_reading_id, data_source, device_id, cycle_id,
  turbidity_value, water_status, created_at
)
select gen_random_uuid(), gen_random_uuid(), 'physical_sensor', device_a_id, null,
       110, 'Good', now()
from aquasense_test_ids;

do $$
declare
  device_a uuid;
  active_cycle_a uuid;
begin
  select device_a_id, cycle_a_id into device_a, active_cycle_a
  from aquasense_test_ids;
  if not exists (
    select 1
    from public.sensor_readings
    where device_id = device_a
      and cycle_id = active_cycle_a
      and turbidity_value = 110
  ) then
    raise exception 'Automatic same-device cycle attachment failed';
  end if;
  if not exists (
    select 1
    from public.sensor_readings
    where device_id = device_a
      and cycle_id = active_cycle_a
      and turbidity_value = 100
  ) then
    raise exception 'Explicit same-device cycle assignment failed';
  end if;
end;
$$;

insert into public.alerts (
  device_id, message, severity, is_read, created_at, data_source, event_type, event_key
)
select device_a_id, 'RLS test alert A', 'info', false, now(), 'app_event',
       'sensor_threshold', 'test:' || alert_a_id::text
from aquasense_test_ids
union all
select device_b_id, 'RLS test alert B', 'info', false, now(), 'app_event',
       'sensor_threshold', 'test:' || alert_b_id::text
from aquasense_test_ids;

select set_config('request.jwt.claim.sub', admin_user_id::text, true)
from aquasense_test_ids;
select set_config('aquasense.test.device_a', device_a_id::text, true)
from aquasense_test_ids;
select set_config('aquasense.test.device_b', device_b_id::text, true)
from aquasense_test_ids;
set local role authenticated;
do $$
begin
  if (select count(*) from public.devices) <> 1
     or not exists (
       select 1 from public.devices
       where id = current_setting('aquasense.test.device_a', true)::uuid
     ) then
    raise exception 'Admin RLS test failed: expected access only to assigned device A';
  end if;
  if (select count(*) from public.sensor_readings) <> 2
     or (select count(*) from public.filtration_cycles) <> 1
     or (select count(*) from public.alerts) <> 1 then
    raise exception 'Admin RLS test failed: expected assigned readings, cycles, and alerts only';
  end if;
  if has_table_privilege(current_user, 'public.alerts', 'UPDATE') then
    raise exception 'Admin RLS test failed: direct alert writes must not be granted';
  end if;
  if has_function_privilege(
    current_user,
    'public.sync_offline_sensor_readings(uuid,jsonb)',
    'EXECUTE'
  ) then
    raise exception 'Admin RLS test failed: direct offline RPC execution must not be granted';
  end if;
end;
$$;
reset role;

select set_config('request.jwt.claim.sub', owner_a_user_id::text, true)
from aquasense_test_ids;
select set_config('aquasense.test.device_a', device_a_id::text, true)
from aquasense_test_ids;
select set_config('aquasense.test.device_b', device_b_id::text, true)
from aquasense_test_ids;
set local role authenticated;
do $$
begin
  if (select count(*) from public.devices) <> 1
     or not exists (
       select 1 from public.devices
       where id = current_setting('aquasense.test.device_a', true)::uuid
     ) then
    raise exception 'Owner RLS test failed: expected access to owned device A';
  end if;
  if (select count(*) from public.sensor_readings) <> 2
     or (select count(*) from public.filtration_cycles) <> 1 then
    raise exception 'Owner RLS test failed: owned device data should be visible';
  end if;
end;
$$;
reset role;

select set_config('request.jwt.claim.sub', viewer_user_id::text, true)
from aquasense_test_ids;
select set_config('aquasense.test.device_a', device_a_id::text, true)
from aquasense_test_ids;
select set_config('aquasense.test.device_b', device_b_id::text, true)
from aquasense_test_ids;
set local role authenticated;
do $$
begin
  if (select count(*) from public.devices) <> 1
     or not exists (
       select 1 from public.devices
       where id = current_setting('aquasense.test.device_b', true)::uuid
     )
     or (select count(*) from public.sensor_readings) <> 1
     or (select count(*) from public.filtration_cycles) <> 1
     or (select count(*) from public.alerts) <> 1 then
    raise exception 'Viewer RLS test failed: expected read-only access to assigned device B';
  end if;
  if exists (
    select 1 from public.devices
    where id = current_setting('aquasense.test.device_a', true)::uuid
  ) then
    raise exception 'Viewer RLS test failed: device A must remain hidden';
  end if;
  if has_table_privilege(current_user, 'public.sensor_readings', 'INSERT')
     or has_table_privilege(current_user, 'public.alerts', 'UPDATE') then
    raise exception 'Viewer RLS test failed: direct writes must not be granted';
  end if;
  if has_function_privilege(
    current_user,
    'public.start_filtration_cycle(uuid,uuid,text,uuid)',
    'EXECUTE'
  ) then
    raise exception 'Viewer RLS test failed: cycle control RPC execution must not be granted';
  end if;
  if has_function_privilege(
    current_user,
    'public.sync_offline_sensor_readings(uuid,jsonb)',
    'EXECUTE'
  ) then
    raise exception 'Viewer RLS test failed: offline RPC execution must not be granted';
  end if;
end;
$$;
reset role;

select set_config('request.jwt.claim.sub', unassigned_user_id::text, true)
from aquasense_test_ids;
set local role authenticated;
do $$
begin
  if (select count(*) from public.devices) <> 0
     or (select count(*) from public.sensor_readings) <> 0
     or (select count(*) from public.filtration_cycles) <> 0
     or (select count(*) from public.alerts) <> 0 then
    raise exception 'Unauthorized-user RLS test failed: no assigned data should be visible';
  end if;
end;
$$;
reset role;

set local role anon;
do $$
begin
  if has_table_privilege(current_user, 'public.devices', 'SELECT')
     or has_table_privilege(current_user, 'public.sensor_readings', 'INSERT')
     or has_column_privilege(current_user, 'public.devices', 'id', 'SELECT')
     or has_column_privilege(current_user, 'public.sensor_readings', 'device_id', 'SELECT')
     or has_column_privilege(current_user, 'public.filtration_cycles', 'device_id', 'SELECT')
     or has_column_privilege(current_user, 'public.alerts', 'message', 'SELECT')
     or has_function_privilege(
       current_user,
       'public.sync_offline_sensor_readings(uuid,jsonb)',
       'EXECUTE'
     ) then
    raise exception 'Anonymous privilege test failed: app data and RPC access must be revoked';
  end if;
end;
$$;
reset role;

do $$
declare
  device_a uuid;
  cycle_b uuid;
begin
  select device_a_id, cycle_b_id into device_a, cycle_b from aquasense_test_ids;
  begin
    insert into public.sensor_readings (
      reading_id, device_reading_id, data_source, device_id, cycle_id,
      turbidity_value, water_status, created_at
    )
    values (
      gen_random_uuid(), gen_random_uuid(), 'physical_sensor', device_a, cycle_b,
      123, 'Good', now()
    );
    raise exception 'Cross-device cycle link unexpectedly succeeded';
  exception
    when foreign_key_violation then
      raise notice 'Cross-device cycle-link test passed';
  end;
end;
$$;

do $$
declare
  device_a uuid;
  device_b uuid;
  admin_a uuid;
  public_key_hex text := repeat('d', 128);
  start_op uuid;
  completion_op uuid;
  started public.filtration_cycles;
  replayed_start public.filtration_cycles;
  completed public.filtration_cycles;
  replayed_completion public.filtration_cycles;
begin
  select device_a_id, device_b_id, admin_user_id,
         cycle_a_start_op_id, cycle_a_complete_op_id
    into device_a, device_b, admin_a, start_op, completion_op
  from aquasense_test_ids;

  select * into started
  from public.start_filtration_cycle(device_a, admin_a, public_key_hex, start_op);
  select * into replayed_start
  from public.start_filtration_cycle(device_a, admin_a, public_key_hex, start_op);
  if started.id is null or replayed_start.id is distinct from started.id then
    raise exception 'Cycle start retry was not idempotent';
  end if;

  select * into completed
  from public.complete_filtration_cycle(
    device_a, admin_a, public_key_hex, started.id, completion_op
  );
  select * into replayed_completion
  from public.complete_filtration_cycle(
    device_a, admin_a, public_key_hex, started.id, completion_op
  );
  if completed.status <> 'completed'
     or replayed_completion.id is distinct from completed.id then
    raise exception 'Cycle completion retry was not idempotent';
  end if;

  begin
    perform public.complete_filtration_cycle(
      device_a, admin_a, public_key_hex,
      (select cycle_b_id from aquasense_test_ids),
      (select cycle_a_replay_op_id from aquasense_test_ids)
    );
  exception
    when raise_exception then
      raise notice 'Cross-device cycle operation test passed';
      return;
  end;
  raise exception 'Cross-device cycle operation unexpectedly succeeded';
end;
$$;

do $$
declare
  device_a uuid;
  reading_b uuid;
begin
  select device_a_id, reading_b_id into device_a, reading_b from aquasense_test_ids;
  begin
    insert into public.alerts (
      device_id, device_reading_id, message, severity, is_read, created_at, data_source
    )
    values (device_a, reading_b, 'Cross-device test', 'info', false, now(), 'physical_sensor');
    raise exception 'Cross-device alert link unexpectedly succeeded';
  exception
    when foreign_key_violation then
      raise notice 'Cross-device alert-link test passed';
  end;
end;
$$;

do $$
declare
  device_a uuid;
  device_b uuid;
begin
  select device_a_id, device_b_id into device_a, device_b from aquasense_test_ids;
  begin
    update public.devices set id = device_b where id = device_a;
  exception
    when raise_exception then
      raise notice 'Immutable device-ID update test passed';
      return;
  end;
  raise exception 'Changing a registered device ID unexpectedly succeeded';
end;
$$;

do $$
declare
  device_a uuid;
begin
  select device_a_id into device_a from aquasense_test_ids;
  begin
    delete from public.devices where id = device_a;
  exception
    when raise_exception then
      raise notice 'Registered device deletion test passed';
      return;
  end;
  raise exception 'Deleting a registered device unexpectedly succeeded';
end;
$$;

do $$
declare
  hash_value text;
begin
  select device_key_hash into hash_value
  from public.devices
  where id = (select device_a_id from aquasense_test_ids);
  begin
    insert into public.devices (id, device_name, device_key_hash)
    values (gen_random_uuid(), 'Duplicate hash test', hash_value);
  exception
    when unique_violation then
      raise notice 'Unique device-key hash test passed';
      return;
  end;
  raise exception 'Reusing a device-key hash unexpectedly succeeded';
end;
$$;

do $$
declare
  device_a uuid;
  device_b uuid;
  binding_a record;
  binding_b record;
  reassignment_succeeded boolean := false;
begin
  select device_a_id, device_b_id
    into device_a, device_b
  from aquasense_test_ids;

  select * into binding_a
  from public.aquasense_mqtt_device_bindings
  where device_id = device_a;
  select * into binding_b
  from public.aquasense_mqtt_device_bindings
  where device_id = device_b;

  if binding_a.mqtt_username = binding_b.mqtt_username
     or binding_a.mqtt_topic = binding_b.mqtt_topic
     or binding_a.mqtt_topic <> 'aquasense/devices/' || device_a::text || '/turbidity'
     or binding_b.mqtt_topic <> 'aquasense/devices/' || device_b::text || '/turbidity' then
    raise exception 'Two-device MQTT binding test failed';
  end if;

  begin
    update public.aquasense_mqtt_device_bindings
    set mqtt_topic = 'aquasense/devices/' || device_b::text || '/turbidity'
    where device_id = device_a;
    reassignment_succeeded := true;
  exception
    when raise_exception then
      reassignment_succeeded := false;
  end;
  if reassignment_succeeded then
    raise exception 'Cross-device MQTT topic reassignment unexpectedly succeeded';
  end;
  raise notice 'Topic/device mismatch binding test passed';
end;
$$;

do $$
declare
  device_a uuid;
  reading_a uuid;
  reading_count integer;
begin
  select device_a_id, reading_a_id
    into device_a, reading_a
  from aquasense_test_ids;

  insert into public.sensor_readings (
    reading_id, device_reading_id, data_source, device_id,
    turbidity_value, water_status, created_at
  )
  values (
    reading_a, reading_a, 'physical_sensor', device_a,
    100, 'Good', now()
  )
  on conflict (device_id, device_reading_id) do nothing;

  select count(*)
    into reading_count
  from public.sensor_readings
  where device_id = device_a
    and device_reading_id = reading_a;

  if reading_count <> 1 then
    raise exception 'Duplicate MQTT reading test failed';
  end if;
end;
$$;

do $$
declare
  device_a uuid;
  admin_a uuid;
  started public.filtration_cycles;
begin
  select device_a_id, admin_user_id into device_a, admin_a
  from aquasense_test_ids;

  select * into started
  from public.start_filtration_cycle(
    device_a, admin_a, repeat('d', 128), gen_random_uuid()
  );
  if started.status <> 'in_progress' then
    raise exception 'Active-device cycle start test failed';
  end if;
  insert into public.sensor_readings (
    reading_id, device_reading_id, data_source, device_id, cycle_id,
    turbidity_value, water_status, created_at
  )
  values (
    gen_random_uuid(), gen_random_uuid(), 'physical_sensor', device_a, started.id,
    105, 'Good', now()
  );
  update aquasense_test_ids set cycle_a_id = started.id;
end;
$$;

update public.devices
set is_active = false
where id in (
  select device_a_id from aquasense_test_ids
  union all
  select device_b_id from aquasense_test_ids
);

select set_config('request.jwt.claim.sub',
       (select owner_a_user_id::text from aquasense_test_ids), true);
set local role authenticated;
do $$
declare
  device_a uuid;
  cycle_a uuid;
  marker_insert_rejected boolean := false;
  update_rejected boolean := false;
begin
  select device_a_id, cycle_a_id into device_a, cycle_a
  from aquasense_test_ids;
  perform set_config('aquasense.cycle_close_authorization', 'complete', true);
  if has_table_privilege(current_user, 'public.filtration_cycles', 'UPDATE') then
    raise exception 'Authenticated cycle update privilege must remain revoked';
  end if;
  if has_table_privilege(
    current_user, 'public.aquasense_cycle_close_authorizations', 'INSERT'
  ) then
    raise exception 'Authenticated cycle-close marker privilege must remain revoked';
  end if;
  begin
    insert into public.aquasense_cycle_close_authorizations (
      transaction_id, backend_pid, device_id, cycle_id, action, operation_id
    )
    values (
      txid_current(), pg_backend_pid(), device_a, cycle_a, 'complete', gen_random_uuid()
    );
  exception
    when insufficient_privilege then marker_insert_rejected := true;
  end;
  if not marker_insert_rejected then
    raise exception 'Authenticated user forged a cycle-close authorization marker';
  end if;
  begin
    update public.filtration_cycles
    set status = 'completed'
    where id = (select cycle_a_id from aquasense_test_ids);
  exception
    when insufficient_privilege then update_rejected := true;
  end;
  if not update_rejected then
    raise exception 'Unauthorized direct cycle update unexpectedly succeeded';
  end if;
end;
$$;
reset role;

select set_config('request.jwt.claim.sub',
       (select viewer_user_id::text from aquasense_test_ids), true);
set local role authenticated;
do $$
begin
  if exists (
    select 1
    from public.devices
    where id = (select device_b_id from aquasense_test_ids)
  ) then
    raise exception 'Inactive-device RLS test failed';
  end;
end;
$$;
reset role;

select set_config('aquasense.cycle_close_authorization', 'complete', true);
do $$
declare
  spoofed_update_rejected boolean := false;
begin
  begin
    update public.filtration_cycles c
    set status = 'completed',
        completed_at = now(),
        final_turbidity = (
          select r.turbidity_value
          from public.sensor_readings r
          where r.device_id = c.device_id
            and r.cycle_id = c.id
            and r.data_source = 'physical_sensor'
          order by r.created_at desc, r.id desc
          limit 1
        ),
        completion_operation_id = gen_random_uuid()
    where c.id = (select cycle_a_id from aquasense_test_ids);
  exception
    when raise_exception then spoofed_update_rejected := true;
  end;
  if not spoofed_update_rejected then
    raise exception 'A spoofed transaction setting authorized direct cycle closure';
  end if;
end;
$$;

do $$
declare
  device_a uuid;
  device_b uuid;
  admin_a uuid;
  owner_b uuid;
  cycle_a uuid;
  cycle_b uuid;
  cycle_a_before public.filtration_cycles;
  cycle_b_before public.filtration_cycles;
  completed public.filtration_cycles;
  cancelled public.filtration_cycles;
  rejected boolean := false;
begin
  select device_a_id, device_b_id, admin_user_id, owner_b_user_id,
         cycle_a_id, cycle_b_id
    into device_a, device_b, admin_a, owner_b, cycle_a, cycle_b
  from aquasense_test_ids;

  select * into cycle_a_before
  from public.filtration_cycles
  where id = cycle_a and device_id = device_a;
  select * into cycle_b_before
  from public.filtration_cycles
  where id = cycle_b and device_id = device_b;

  select * into completed
  from public.complete_filtration_cycle(
    device_a, admin_a, repeat('d', 128), cycle_a, gen_random_uuid()
  );
  if completed.status <> 'completed'
     or completed.id is distinct from cycle_a_before.id
     or completed.device_id is distinct from cycle_a_before.device_id
     or completed.cycle_number is distinct from cycle_a_before.cycle_number
     or completed.start_operation_id is distinct from cycle_a_before.start_operation_id
     or completed.started_at is distinct from cycle_a_before.started_at
     or completed.initial_turbidity is distinct from cycle_a_before.initial_turbidity
     or completed.created_at is distinct from cycle_a_before.created_at
     or completed.cancelled_at is distinct from cycle_a_before.cancelled_at
     or completed.cancellation_operation_id is distinct from cycle_a_before.cancellation_operation_id
     or completed.completed_at is null
     or completed.final_turbidity is distinct from 105 then
    raise exception 'Authorized inactive-device cycle completion or field-preservation test failed';
  end if;

  select * into cancelled
  from public.cancel_filtration_cycle(
    device_b, owner_b, repeat('e', 128), cycle_b, gen_random_uuid()
  );
  if cancelled.status <> 'cancelled'
     or cancelled.id is distinct from cycle_b_before.id
     or cancelled.device_id is distinct from cycle_b_before.device_id
     or cancelled.cycle_number is distinct from cycle_b_before.cycle_number
     or cancelled.start_operation_id is distinct from cycle_b_before.start_operation_id
     or cancelled.started_at is distinct from cycle_b_before.started_at
     or cancelled.initial_turbidity is distinct from cycle_b_before.initial_turbidity
     or cancelled.created_at is distinct from cycle_b_before.created_at
     or cancelled.completed_at is distinct from cycle_b_before.completed_at
     or cancelled.completion_operation_id is distinct from cycle_b_before.completion_operation_id
     or cancelled.final_turbidity is distinct from cycle_b_before.final_turbidity
     or cancelled.cancelled_at is null then
    raise exception 'Authorized inactive-device cycle cancellation or field-preservation test failed';
  end if;

  begin
    perform public.start_filtration_cycle(
      device_b, owner_b, repeat('e', 128), gen_random_uuid()
    );
  exception
    when raise_exception then rejected := true;
  end;
  if not rejected then
    raise exception 'Starting a cycle on an inactive device unexpectedly succeeded';
  end if;

  rejected := false;
  begin
    insert into public.sensor_readings (
      reading_id, device_reading_id, data_source, device_id,
      turbidity_value, water_status, created_at
    )
    values (
      gen_random_uuid(), gen_random_uuid(), 'physical_sensor', device_b,
      123, 'Good', now()
    );
  exception
    when raise_exception then rejected := true;
  end;
  if not rejected then
    raise exception 'Inserting a reading for an inactive device unexpectedly succeeded';
  end if;
end;
$$;

update public.devices
set is_active = true
where id in (
  select device_a_id from aquasense_test_ids
  union all
  select device_b_id from aquasense_test_ids
);
update public.aquasense_mqtt_device_bindings
set enabled = true, revoked_at = null
where device_id in (
  select device_a_id from aquasense_test_ids
  union all
  select device_b_id from aquasense_test_ids
);

do $$
declare
  device_a uuid;
begin
  select device_a_id into device_a from aquasense_test_ids;

  update public.aquasense_mqtt_device_bindings
  set enabled = false, revoked_at = now()
  where device_id = device_a;

  if exists (
    select 1
    from public.aquasense_mqtt_device_bindings
    where device_id = device_a
      and (enabled or revoked_at is null)
  ) then
    raise exception 'Disabled MQTT publisher test failed';
  end if;

  update public.aquasense_mqtt_device_bindings
  set enabled = true, revoked_at = null
  where device_id = device_a;
end;
$$;

insert into public.sensor_readings (
  reading_id, device_reading_id, data_source, device_id, cycle_id,
  turbidity_value, water_status, created_at
)
select gen_random_uuid(), gen_random_uuid(), 'physical_sensor', device_a_id, null,
       120, 'Good', now()
from aquasense_test_ids;

do $$
declare
  device_a uuid;
  reading_b uuid;
  cycle_b uuid;
begin
  select device_a_id, reading_b_id, cycle_b_id
    into device_a, reading_b, cycle_b
  from aquasense_test_ids;

  if exists (
    select 1 from public.sensor_readings
    where device_id = device_a and turbidity_value = 120 and cycle_id is not null
  ) then
    raise exception 'A reading without an active cycle was attached';
  end if;

  delete from public.filtration_cycles where id = cycle_b;
  if not exists (
    select 1 from public.sensor_readings
    where device_reading_id = reading_b
      and device_id = (select device_b_id from aquasense_test_ids)
      and cycle_id is null
  ) then
    raise exception 'Deleting a cycle did not preserve the reading device identity';
  end if;
end;
$$;

rollback;
