begin;

do $$
declare
  target_device_id constant uuid := '4427891b-7a76-4512-b797-d158d8c4e619';
  existing_device_id uuid;
begin
  if not exists (
    select 1 from public.devices where id = target_device_id
  ) then
    raise exception 'Existing AquaSense device was not found';
  end if;

  select device_id
  into existing_device_id
  from public.aquasense_mqtt_device_bindings
  where mqtt_username = 'AquaSense_esp32';

  if found and existing_device_id <> target_device_id then
    raise exception 'MQTT username is already assigned to another device';
  end if;

  insert into public.aquasense_mqtt_device_bindings (
    device_id,
    mqtt_username,
    enabled
  )
  values (
    target_device_id,
    'AquaSense_esp32',
    true
  )
  on conflict (device_id) do nothing;

  if not exists (
    select 1
    from public.aquasense_mqtt_device_bindings
    where device_id = target_device_id
      and mqtt_username = 'AquaSense_esp32'
      and enabled = true
  ) then
    raise exception 'Existing device MQTT binding conflicts with expected configuration';
  end if;
end;
$$;

commit;
