begin;

do $$
begin
  if exists (
    select 1
    from public.aquasense_device_owners
    group by user_id
    having count(*) > 1
  ) then
    raise exception
      'Review existing multi-device Owner assignments before enforcing one device per account';
  end if;
  if exists (
    select 1
    from public.aquasense_device_access
    where role is distinct from 'owner'
  ) then
    raise exception
      'Review existing non-Owner device access rows before enforcing Owner-only access';
  end if;
end;
$$;

alter table public.aquasense_device_access
  drop constraint if exists aquasense_device_access_role_check;
alter table public.aquasense_device_access
  add constraint aquasense_device_access_role_check
  check (role is not distinct from 'owner');

create unique index if not exists aquasense_device_owners_one_device_per_user_uidx
  on public.aquasense_device_owners(user_id);

commit;
