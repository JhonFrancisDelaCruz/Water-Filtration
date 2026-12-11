begin;

alter table public.sensor_readings
  add column if not exists sensor_voltage numeric(6, 3),
  add column if not exists ntu_value numeric(8, 2);

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'sensor_readings_sensor_voltage_range_check'
      and conrelid = 'public.sensor_readings'::regclass
  ) then
    alter table public.sensor_readings
      add constraint sensor_readings_sensor_voltage_range_check
      check (sensor_voltage is null or sensor_voltage between 0 and 5);
  end if;

  if not exists (
    select 1
    from pg_constraint
    where conname = 'sensor_readings_ntu_value_range_check'
      and conrelid = 'public.sensor_readings'::regclass
  ) then
    alter table public.sensor_readings
      add constraint sensor_readings_ntu_value_range_check
      check (ntu_value is null or ntu_value between 0 and 3000);
  end if;
end;
$$;

grant select (sensor_voltage, ntu_value)
  on public.sensor_readings to anon, authenticated;

comment on column public.sensor_readings.turbidity_value is
  'Raw 12-bit SEN0189 ADC reading; retained for diagnostics and historical compatibility.';
comment on column public.sensor_readings.sensor_voltage is
  'Reconstructed SEN0189 output voltage in volts, after the configured divider correction.';
comment on column public.sensor_readings.ntu_value is
  'Firmware-calculated turbidity in NTU; NULL for historical, uncalibrated, or invalid readings.';

commit;
