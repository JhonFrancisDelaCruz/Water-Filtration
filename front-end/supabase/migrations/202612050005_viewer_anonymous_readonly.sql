-- Allow unauthenticated Viewer monitoring for the configured AquaSense device only.
begin;

grant select (id, device_name, is_online, last_seen, created_at)
  on public.devices to anon;
grant select (id, device_id, turbidity_value, water_status, created_at, data_source, cycle_id)
  on public.sensor_readings to anon;
grant select (id, device_id, device_reading_id, message, severity, is_read, created_at,
              event_type, event_key, data_source)
  on public.alerts to anon;
grant select on public.filtration_cycles to anon;

drop policy if exists aquasense_viewer_device_read_anon on public.devices;
create policy aquasense_viewer_device_read_anon on public.devices
  for select to anon
  using (id = '4427891b-7a76-4512-b797-d158d8c4e619'::uuid);

drop policy if exists aquasense_viewer_readings_read_anon on public.sensor_readings;
create policy aquasense_viewer_readings_read_anon on public.sensor_readings
  for select to anon
  using (device_id = '4427891b-7a76-4512-b797-d158d8c4e619'::uuid);

drop policy if exists aquasense_viewer_alerts_read_anon on public.alerts;
create policy aquasense_viewer_alerts_read_anon on public.alerts
  for select to anon
  using (device_id = '4427891b-7a76-4512-b797-d158d8c4e619'::uuid);

drop policy if exists aquasense_viewer_cycles_read_anon on public.filtration_cycles;
create policy aquasense_viewer_cycles_read_anon on public.filtration_cycles
  for select to anon
  using (device_id = '4427891b-7a76-4512-b797-d158d8c4e619'::uuid);

commit;
