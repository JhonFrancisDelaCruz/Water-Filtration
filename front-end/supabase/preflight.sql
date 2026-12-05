-- Read-only preflight for device-scoped authorization. Does not expose device
-- key hashes, signing keys, user IDs, or device IDs.
select *
from (
  select
    'column'::text as object_type,
    table_name::text as object_name,
    column_name::text as item_name,
    concat(
      data_type,
      '; nullable=', is_nullable,
      '; default=', coalesce(column_default, 'none'),
      '; identity=', is_identity
    ) as detail
  from information_schema.columns
  where table_schema = 'public'
    and table_name in (
      'devices', 'sensor_readings', 'filtration_cycles', 'alerts',
      'aquasense_device_access', 'aquasense_admin_signing_keys',
      'aquasense_device_policy_versions', 'aquasense_device_owners',
      'aquasense_enrollment_operators', 'aquasense_mqtt_device_bindings'
    )

  union all

  select
    'policy'::text,
    tablename::text,
    policyname::text,
    concat('command=', cmd, '; roles=', roles, '; using=', coalesce(qual, 'none'))
  from pg_policies
  where schemaname = 'public'
    and tablename in ('devices', 'sensor_readings', 'filtration_cycles', 'alerts')

  union all

  select
    'table-grant'::text,
    table_name::text,
    grantee::text,
    concat('privilege=', privilege_type, '; grantable=', is_grantable)
  from information_schema.role_table_grants
  where table_schema = 'public'
    and table_name in ('devices', 'sensor_readings', 'filtration_cycles', 'alerts')
    and grantee in ('anon', 'authenticated', 'PUBLIC')

  union all

  select
    'column-grant'::text,
    table_name::text,
    concat(grantee, '.', column_name),
    concat('privilege=', privilege_type, '; grantable=', is_grantable)
  from information_schema.role_column_grants
  where table_schema = 'public'
    and table_name in ('devices', 'sensor_readings', 'filtration_cycles', 'alerts')
    and grantee in ('anon', 'authenticated', 'PUBLIC')

  union all

  select
    'index'::text,
    tablename::text,
    indexname::text,
    indexdef::text
  from pg_indexes
  where schemaname = 'public'
    and tablename in ('devices', 'sensor_readings', 'filtration_cycles', 'alerts')

  union all

  select
    'function'::text,
    p.proname::text,
    pg_get_function_identity_arguments(p.oid)::text,
    concat('security_definer=', p.prosecdef, '; execute=', has_function_privilege('anon', p.oid, 'execute'),
      '/', has_function_privilege('authenticated', p.oid, 'execute'))
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.prosecdef
    and (
      p.proname like 'aquasense_%'
      or p.proname like 'sync_offline_%'
      or p.proname in (
        'create_aquasense_alert',
        'manage_aquasense_alert',
        'start_filtration_cycle',
        'complete_filtration_cycle',
        'cancel_filtration_cycle'
      )
    )

  union all

  select
    'data-check'::text,
    'devices'::text,
    'registered-device-count'::text,
    count(*)::text
  from public.devices

  union all

  select
    'data-check'::text,
    'sensor_readings'::text,
    'cross-device-cycle-links'::text,
    count(*)::text
  from public.sensor_readings r
  join public.filtration_cycles c on c.id = r.cycle_id
  where r.cycle_id is not null and r.device_id <> c.device_id

  union all

  select
    'data-check'::text,
    'alerts'::text,
    'orphaned-or-cross-device-reading-links'::text,
    count(*)::text
  from public.alerts a
  left join public.sensor_readings r
    on r.device_id = a.device_id
   and r.device_reading_id = a.device_reading_id
  where a.device_reading_id is not null and r.id is null

  union all

  select
    'data-check'::text,
    'devices'::text,
    'duplicate-device-key-hashes'::text,
    count(*)::text
  from (
    select pg_catalog.lower(device_key_hash)
    from public.devices
    where device_key_hash is not null
    group by pg_catalog.lower(device_key_hash)
    having count(*) > 1
  ) duplicate_hashes
) as preflight
order by object_type, object_name, item_name;
