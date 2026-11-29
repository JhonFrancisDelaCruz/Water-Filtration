-- Keep the existing generated bigint primary keys while allowing queued device
-- readings and alert retries to be deduplicated by their UUID event IDs.
begin;

alter table public.sensor_readings
  add column if not exists device_reading_id uuid;

alter table public.alerts
  add column if not exists device_reading_id uuid;

create unique index if not exists sensor_readings_device_reading_id_uidx
  on public.sensor_readings (device_id, device_reading_id);

create unique index if not exists alerts_device_reading_id_uidx
  on public.alerts (device_id, device_reading_id);

commit;
