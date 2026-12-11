begin;

create table if not exists public.aquasense_device_policy_versions (
  device_id uuid primary key,
  policy_version bigint not null default 1 check (policy_version > 0)
);

insert into public.aquasense_device_policy_versions (device_id)
select id
from public.devices
on conflict (device_id) do nothing;

alter table public.aquasense_device_policy_versions enable row level security;
revoke all on public.aquasense_device_policy_versions from public, anon, authenticated;
grant select on public.aquasense_device_policy_versions to service_role;

create or replace function public.bump_aquasense_device_policy_version()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  target_device_id uuid;
begin
  if tg_op = 'INSERT' then
    target_device_id := new.device_id;
    insert into public.aquasense_device_policy_versions (device_id, policy_version)
    values (target_device_id, 1)
    on conflict (device_id) do update
      set policy_version = aquasense_device_policy_versions.policy_version + 1;
    return new;
  elsif tg_op = 'DELETE' then
    target_device_id := old.device_id;
    insert into public.aquasense_device_policy_versions (device_id, policy_version)
    values (target_device_id, 1)
    on conflict (device_id) do update
      set policy_version = aquasense_device_policy_versions.policy_version + 1;
    return old;
  else
    target_device_id := new.device_id;
    insert into public.aquasense_device_policy_versions (device_id, policy_version)
    values (target_device_id, 1)
    on conflict (device_id) do update
      set policy_version = aquasense_device_policy_versions.policy_version + 1;
    if old.device_id is distinct from new.device_id then
      insert into public.aquasense_device_policy_versions (device_id, policy_version)
      values (old.device_id, 1)
      on conflict (device_id) do update
        set policy_version = aquasense_device_policy_versions.policy_version + 1;
    end if;
    return new;
  end if;
end;
$$;

revoke all on function public.bump_aquasense_device_policy_version() from public, anon, authenticated;

drop trigger if exists aquasense_device_access_policy_version
  on public.aquasense_device_access;
create trigger aquasense_device_access_policy_version
after insert or update or delete on public.aquasense_device_access
for each row execute function public.bump_aquasense_device_policy_version();

drop trigger if exists aquasense_admin_signing_keys_policy_version
  on public.aquasense_admin_signing_keys;
create trigger aquasense_admin_signing_keys_policy_version
after insert or update or delete on public.aquasense_admin_signing_keys
for each row execute function public.bump_aquasense_device_policy_version();

commit;
