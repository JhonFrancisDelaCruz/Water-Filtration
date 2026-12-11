do $$
declare
  target_device_id constant uuid := '4427891b-7a76-4512-b797-d158d8c4e619';
  existing_device_id uuid;
begin
  if not exists (select 1 from public.devices where id = target_device_id and is_active = true) then
    raise exception 'Existing active AquaSense device was not found';
  end if;

  select device_id into existing_device_id
  from public.aquasense_mqtt_device_bindings
  where mqtt_username = 'AquaSense_esp32';

  if found and existing_device_id <> target_device_id then
    raise exception 'MQTT username is assigned to a different device';
  end if;

  insert into public.aquasense_mqtt_device_bindings (
    device_id, mqtt_username, mqtt_topic, enabled, revoked_at
  ) values (
    target_device_id,
    'AquaSense_esp32',
    'aquasense/devices/' || target_device_id::text || '/turbidity',
    true,
    null
  )
  on conflict (device_id) do nothing;

  if not exists (
    select 1 from public.aquasense_mqtt_device_bindings
    where device_id = target_device_id
      and mqtt_username = 'AquaSense_esp32'
      and mqtt_topic = 'aquasense/devices/' || target_device_id::text || '/turbidity'
      and enabled = true
      and revoked_at is null
  ) then
    raise exception 'Existing device MQTT binding conflicts with the expected configuration';
  end if;
end;
$$;
