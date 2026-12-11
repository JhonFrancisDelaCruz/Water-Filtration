begin;
drop trigger if exists aquasense_on_auth_user_created on auth.users;
drop trigger if exists profiles_set_updated_at on public.profiles;
revoke all on function public.aquasense_handle_new_auth_user()
  from public, anon, authenticated;
revoke all on function public.aquasense_set_updated_at()
  from public, anon, authenticated;
commit;
