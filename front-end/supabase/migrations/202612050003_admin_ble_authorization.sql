-- Server-managed roles and Admin signing-key enrollment for BLE cycle control.
begin;

create table if not exists public.aquasense_device_access (
  device_id uuid not null references public.devices(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('admin', 'viewer')),
  created_at timestamptz not null default now(),
  primary key (device_id, user_id)
);

create unique index if not exists aquasense_device_access_one_admin_per_device
  on public.aquasense_device_access (device_id)
  where role = 'admin';

insert into public.aquasense_device_access (device_id, user_id, role)
select device_id, user_id, 'admin'
from public.aquasense_device_owners
on conflict (device_id, user_id) do update
set role = 'admin';

alter table public.aquasense_device_access enable row level security;
revoke all on public.aquasense_device_access from public, anon, authenticated;
grant select, insert, update, delete on public.aquasense_device_access to service_role;

create table if not exists public.aquasense_admin_signing_keys (
  device_id uuid not null,
  user_id uuid not null,
  public_key_hex text not null
    check (public_key_hex ~ '^[0-9a-f]{128}$'),
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  primary key (device_id, user_id),
  foreign key (device_id, user_id)
    references public.aquasense_device_access(device_id, user_id)
    on delete cascade
);

alter table public.aquasense_admin_signing_keys enable row level security;
revoke all on public.aquasense_admin_signing_keys from public, anon, authenticated;
grant select, insert, update, delete on public.aquasense_admin_signing_keys to service_role;

commit;
