begin;
drop policy if exists profiles_select_own on public.profiles;
drop policy if exists profiles_insert_own on public.profiles;
drop policy if exists profiles_update_own on public.profiles;
drop policy if exists aquasense_profiles_select_own on public.profiles;
drop policy if exists aquasense_profiles_insert_own on public.profiles;
drop policy if exists aquasense_profiles_update_own on public.profiles;

create policy aquasense_profiles_select_own
  on public.profiles for select to authenticated
  using (id = (select auth.uid()));
create policy aquasense_profiles_insert_own
  on public.profiles for insert to authenticated
  with check (id = (select auth.uid()));
create policy aquasense_profiles_update_own
  on public.profiles for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));
commit;
