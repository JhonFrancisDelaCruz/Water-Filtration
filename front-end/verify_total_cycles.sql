select column_name, data_type, is_nullable
from information_schema.columns
where table_schema = 'public' and table_name = 'devices' and column_name = 'total_cycles';

select conname, pg_get_constraintdef(oid) as definition
from pg_constraint
where conrelid = 'public.devices'::regclass
  and contype = 'c'
  and conname like '%total_cycles%';

select policyname, cmd, roles::text as roles, qual, with_check
from pg_policies
where schemaname = 'public'
  and tablename = 'devices'
  and polname = 'aquasense_owner_admin_total_cycles_update';

select has_column_privilege('authenticated', 'public.devices', 'total_cycles', 'SELECT') as select_granted,
       has_column_privilege('authenticated', 'public.devices', 'total_cycles', 'UPDATE') as update_granted;