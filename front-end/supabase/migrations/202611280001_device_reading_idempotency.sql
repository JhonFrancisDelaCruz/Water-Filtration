-- Keep the existing generated bigint primary keys while allowing queued device
-- readings and alert retries to be deduplicated by their UUID event IDs.
begin;

alter table public.sensor_readings
  add column if not exists device_reading_id uuid;

alter table public.alerts
  add column if not exists device_reading_id uuid;

-- Older rows have no verifiable source. Keep them for audit/history, but make
-- them ineligible for current sensor displays until the backend certifies a
-- reading from the authenticated physical-device ingestion path.
alter table public.sensor_readings
  add column if not exists data_source text not null default 'unverified'
  check (data_source in ('physical_sensor', 'unverified'));

alter table public.alerts
  add column if not exists data_source text not null default 'unverified'
  check (data_source in ('physical_sensor', 'unverified'));

create unique index if not exists sensor_readings_device_reading_id_uidx
  on public.sensor_readings (device_id, device_reading_id);

create unique index if not exists alerts_device_reading_id_uidx
  on public.alerts (device_id, device_reading_id);

grant select (data_source) on public.sensor_readings, public.alerts to anon;

commit;
