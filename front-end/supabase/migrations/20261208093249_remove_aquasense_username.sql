drop index if exists public.profiles_username_lower_unique;
alter table public.profiles drop column if exists username;
create or replace function public.aquasense_handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog
as $function$
declare
  v_full_name text;
begin
  v_full_name := nullif(pg_catalog.btrim(new.raw_user_meta_data ->> 'full_name'), '');
  if v_full_name is not null and pg_catalog.char_length(v_full_name) > 100 then
    raise exception 'Full name must be 100 characters or fewer';
  end if;
  insert into public.profiles (id, full_name)
  values (new.id, v_full_name)
  on conflict (id) do update
    set full_name = excluded.full_name,
        updated_at = now();
  return new;
end;
$function$;
revoke all on function public.aquasense_handle_new_auth_user() from public, anon, authenticated;
