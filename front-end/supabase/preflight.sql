-- Read-only deployment preflight. Does not return device secret hashes.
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
    and table_name in ('devices', 'sensor_readings', 'alerts')

  union all

  select
    'policy'::text,
    tablename::text,
    policyname::text,
    concat('command=', cmd, '; roles=', roles, '; using=', coalesce(qual, 'none'))
  from pg_policies
  where schemaname = 'public'
    and tablename in ('devices', 'sensor_readings', 'alerts')

  union all

  select
    'index'::text,
    tablename::text,
    indexname::text,
    indexdef::text
  from pg_indexes
  where schemaname = 'public'
    and tablename in ('devices', 'sensor_readings', 'alerts')

  union all

  select
    'device-check'::text,
    'devices'::text,
    '4427891b-7a76-4512-b797-d158d8c4e619'::text,
    concat(
      'row_exists=', exists (
        select 1 from public.devices
        where id = '4427891b-7a76-4512-b797-d158d8c4e619'::uuid
      ),
      '; hash_is_64_lower_hex=', coalesce((
        select device_key_hash ~ '^[0-9a-f]{64}$'
        from public.devices
        where id = '4427891b-7a76-4512-b797-d158d8c4e619'::uuid
      ), false)
    )
) as preflight
order by object_type, object_name, item_name;
