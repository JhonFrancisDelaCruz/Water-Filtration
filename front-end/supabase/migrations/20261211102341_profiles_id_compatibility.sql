-- Make public.profiles match the authenticated-user id contract used by the app.

begin;

do $$
begin
  if exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'profiles'
      and column_name = 'user_id'
  ) and not exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'profiles'
      and column_name = 'id'
  ) then
    alter table public.profiles
      rename column user_id to id;
  end if;
end;
$$;

alter table public.profiles
  add column if not exists id uuid;

alter table public.profiles
  add column if not exists full_name text;

alter table public.profiles
  add column if not exists created_at timestamptz not null default now();

alter table public.profiles
  add column if not exists updated_at timestamptz not null default now();

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.profiles'::regclass
      and contype = 'p'
  ) then
    alter table public.profiles
      add primary key (id);
  end if;
end;
$$;

alter table public.profiles enable row level security;

revoke all on public.profiles from public, anon;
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

  if profile_full_name is not null
     and length(profile_full_name) <= 80 then
    insert into public.profiles(id, full_name)
    values (new.id, profile_full_name)
    on conflict (id) do update
      set full_name = excluded.full_name,
          updated_at = now();
  end if;
  return new;
end;
$$;

revoke all on function public.aquasense_create_profile_for_auth_user()
  from public, anon, authenticated;

drop trigger if exists aquasense_auth_user_profile_created on auth.users;
create trigger aquasense_auth_user_profile_created
after insert on auth.users
for each row execute function public.aquasense_create_profile_for_auth_user();

commit;
