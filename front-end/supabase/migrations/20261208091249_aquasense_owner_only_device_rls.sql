
-- AquaSense: move direct client RLS authorization to the canonical Owner table.
-- This is additive/non-destructive: legacy access tables and functions remain intact.

create or replace function public.aquasense_user_is_device_owner(p_device_id uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog
as $function$
  select auth.uid() is not null
    and p_device_id is not null
    and exists (
      select 1
      from public.devices d
      join public.aquasense_device_owners o
        on o.device_id = d.id
      where d.id = p_device_id
        and d.is_active = true
        and o.user_id = auth.uid()
    );
$function$;

revoke all on function public.aquasense_user_is_device_owner(uuid) from public;
grant execute on function public.aquasense_user_is_device_owner(uuid) to authenticated;

drop policy if exists aquasense_assigned_devices_read on public.devices;
drop policy if exists aquasense_owner_admin_total_cycles_update on public.devices;
create policy aquasense_owner_devices_read
  on public.devices
  for select
  to authenticated
  using (public.aquasense_user_is_device_owner(id));
create policy aquasense_owner_devices_update
  on public.devices
  for update
  to authenticated
  using (public.aquasense_user_is_device_owner(id))
  with check (public.aquasense_user_is_device_owner(id));

drop policy if exists aquasense_assigned_readings_read on public.sensor_readings;
create policy aquasense_owner_readings_read
  on public.sensor_readings
  for select
  to authenticated
  using (public.aquasense_user_is_device_owner(device_id));

drop policy if exists aquasense_assigned_alerts_read on public.alerts;
create policy aquasense_owner_alerts_read
  on public.alerts
  for select
  to authenticated
  using (public.aquasense_user_is_device_owner(device_id));

drop policy if exists aquasense_assigned_cycles_read on public.filtration_cycles;
create policy aquasense_owner_cycles_read
  on public.filtration_cycles
  for select
  to authenticated
  using (public.aquasense_user_is_device_owner(device_id));

