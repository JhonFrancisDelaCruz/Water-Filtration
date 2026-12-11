begin;

create table if not exists public.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  full_name text,
  username text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint aquasense_profile_full_name_check
    check (full_name is null or length(btrim(full_name)) between 1 and 80),
  constraint aquasense_profile_username_check
    check (username is null or username ~ '^[a-z0-9][a-z0-9_]{2,29}$')
);

create unique index if not exists aquasense_profiles_username_unique
  on public.profiles (lower(username))
  where username is not null;

insert into public.profiles (user_id, full_name, username)
select
  u.id,
  nullif(left(btrim(coalesce(
    u.raw_user_meta_data ->> 'full_name',
    u.raw_user_meta_data ->> 'display_name',
    ''
  )), 80), ''),
  null
from auth.users u
on conflict (user_id) do nothing;

create or replace function public.aquasense_create_profile_for_auth_user()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  profile_full_name text;
  profile_username text;
begin
  profile_full_name := nullif(btrim(coalesce(
    new.raw_user_meta_data ->> 'full_name',
    new.raw_user_meta_data ->> 'display_name',
    ''
  )), '');
  profile_username := lower(nullif(btrim(
    coalesce(new.raw_user_meta_data ->> 'username', '')
  ), ''));

  if profile_full_name is null or length(profile_full_name) > 80 then
    raise exception using errcode = '22023', message = 'profile_full_name_invalid';
  end if;
  if profile_username is null
     or profile_username !~ '^[a-z0-9][a-z0-9_]{2,29}$' then
    raise exception using errcode = '22023', message = 'profile_username_invalid';
  end if;

  insert into public.profiles (user_id, full_name, username)
  values (new.id, profile_full_name, profile_username);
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
  using (user_id = auth.uid());

drop policy if exists aquasense_profiles_insert_own on public.profiles;
create policy aquasense_profiles_insert_own
  on public.profiles for insert to authenticated
  with check (user_id = auth.uid());

drop policy if exists aquasense_profiles_update_own on public.profiles;
create policy aquasense_profiles_update_own
  on public.profiles for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

revoke all on function public.aquasense_create_profile_for_auth_user()
  from public, anon, authenticated;
revoke all on function public.aquasense_touch_profile_updated_at()
  from public, anon, authenticated;

commit;
