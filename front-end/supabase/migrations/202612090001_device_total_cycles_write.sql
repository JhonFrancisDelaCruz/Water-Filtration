-- Let verified Owner/Admin users set the per-device filtration cycle target.
-- Additive and RLS-enforced: no service-role key, no new Edge Function, and the
-- app role can write only the total_cycles column of devices it administers.
begin;

-- Zero is not a meaningful filtration target: it would assert that no cycles
-- are ever needed and bypass the start/complete workflow. Enforce it in the
-- database as well as in the UI.
do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.devices'::regclass
      and conname = 'devices_total_cycles_positive'
  ) then
    alter table public.devices
      add constraint devices_total_cycles_positive
      check (total_cycles is null or total_cycles > 0);
  end if;
end $$;

-- Column-level write privilege: only total_cycles is writable by app roles.
grant update (total_cycles) on public.devices to authenticated;

-- Owner/Admin of an active device may set the target. Viewers keep read-only
-- access through the existing select policy. The USING clause scopes which rows
-- may be updated; the WITH CHECK clause re-validates the new row.
drop policy if exists aquasense_owner_admin_total_cycles_update on public.devices;
create policy aquasense_owner_admin_total_cycles_update
  on public.devices
  for update
  to authenticated
  using (public.aquasense_user_has_device_role(id, array['owner', 'admin']))
  with check (public.aquasense_user_has_device_role(id, array['owner', 'admin']));

commit;