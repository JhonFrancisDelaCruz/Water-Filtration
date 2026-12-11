
-- AquaSense account profiles: non-authoritative display data only.
-- Existing Auth users are preserved; their profile fields remain nullable until updated.

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text,
  username text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint profiles_full_name_length_check
    check (full_name is null or char_length(btrim(full_name)) between 1 and 100),
  constraint profiles_username_format_check
    check (username is null or username ~ '^[a-z0-9_]{3,24}$')
);

create unique index if not exists profiles_username_lower_unique
  on public.profiles (lower(username))
  where username is not null;

alter table public.profiles enable row level security;

revoke all on table public.profiles from anon;
revoke all on table public.profiles from authenticated;
grant select, insert, update on table public.profiles to authenticated;

drop policy if exists profiles_select_own on public.profiles;
create policy profiles_select_own
  on public.profiles for select to authenticated
  using ((select auth.uid()) = id);

drop policy if exists profiles_insert_own on public.profiles;
create policy profiles_insert_own
  on public.profiles for insert to authenticated
  with check ((select auth.uid()) = id);

drop policy if exists profiles_update_own on public.profiles;
create policy profiles_update_own
  on public.profiles for update to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

create or replace function public.aquasense_set_updated_at()
returns trigger
language plpgsql
set search_path = pg_catalog
as $function$
begin
  new.updated_at := now();
  return new;
end;
$function$;

revoke all on function public.aquasense_set_updated_at() from public, anon, authenticated;

drop trigger if exists profiles_set_updated_at on public.profiles;
create trigger profiles_set_updated_at
before update on public.profiles
for each row execute function public.aquasense_set_updated_at();

create or replace function public.aquasense_handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog
as $function$
declare
  v_full_name text;
  v_username text;
begin
  v_full_name := nullif(pg_catalog.btrim(new.raw_user_meta_data ->> 'full_name'), '');
  v_username := nullif(pg_catalog.lower(pg_catalog.btrim(new.raw_user_meta_data ->> 'username')), '');

  if v_full_name is not null and pg_catalog.char_length(v_full_name) > 100 then
    raise exception 'Full name must be 100 characters or fewer';
  end if;

  if v_username is not null and v_username !~ '^[a-z0-9_]{3,24}$' then
    raise exception 'Username must be 3-24 characters using lowercase letters, numbers, or underscores';
  end if;

  insert into public.profiles (id, full_name, username)
  values (new.id, v_full_name, v_username)
  on conflict (id) do update
    set full_name = excluded.full_name,
        username = excluded.username,
        updated_at = now();

  return new;
end;
$function$;

revoke all on function public.aquasense_handle_new_auth_user() from public, anon, authenticated;

drop trigger if exists aquasense_on_auth_user_created on auth.users;
create trigger aquasense_on_auth_user_created
after insert on auth.users
for each row execute function public.aquasense_handle_new_auth_user();

insert into public.profiles (id)
select u.id
from auth.users u
where not exists (
  select 1 from public.profiles p where p.id = u.id
);

