begin;

-- This project uses profiles.id = auth.users.id. Do not recreate the
-- obsolete user_id/username schema on databases that already have profiles.
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.profiles
  add column if not exists id uuid,
  add column if not exists full_name text,
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists updated_at timestamptz not null default now();

insert into public.profiles (id, full_name)
select
  u.id,
  nullif(left(btrim(coalesce(
    u.raw_user_meta_data ->> 'full_name',
    u.raw_user_meta_data ->> 'display_name',
    ''
  )), 80), '')
from auth.users u
on conflict (id) do nothing;

create or replace function public.aquasense_create_profile_for_auth_user()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  profile_full_name text;
begin
  profile_full_name := nullif(btrim(coalesce(
    new.raw_user_meta_data ->> 'full_name',
    new.raw_user_meta_data ->> 'display_name',
    ''
  )), '');

  if profile_full_name is not null and length(profile_full_name) <= 100 then
    insert into public.profiles (id, full_name)
    values (new.id, profile_full_name)
    on conflict (id) do update
      set full_name = excluded.full_name,
          updated_at = now();
  end if;
  return new;
end;
$$;

drop trigger if exists aquasense_auth_user_profile_created on auth.users;
create trigger aquasense_auth_user_profile_created
after insert on auth.users
for each row execute function public.aquasense_create_profile_for_auth_user();

create or replace function public.aquasense_touch_profile_updated_at()
returns trigger
language plpgsql
set search_path = pg_catalog
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists aquasense_profile_updated_at on public.profiles;
create trigger aquasense_profile_updated_at
before update on public.profiles
for each row execute function public.aquasense_touch_profile_updated_at();

alter table public.profiles enable row level security;
revoke all on public.profiles from public, anon, authenticated;
grant select, insert, update on public.profiles to authenticated;

drop policy if exists aquasense_profiles_select_own on public.profiles;
create policy aquasense_profiles_select_own
  on public.profiles for select to authenticated
  using (id = auth.uid());

drop policy if exists aquasense_profiles_insert_own on public.profiles;
create policy aquasense_profiles_insert_own
  on public.profiles for insert to authenticated
  with check (id = auth.uid());

drop policy if exists aquasense_profiles_update_own on public.profiles;
create policy aquasense_profiles_update_own
  on public.profiles for update to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

revoke all on function public.aquasense_create_profile_for_auth_user()
  from public, anon, authenticated;
revoke all on function public.aquasense_touch_profile_updated_at()
  from public, anon, authenticated;

commit;
