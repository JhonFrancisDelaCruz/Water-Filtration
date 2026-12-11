
create or replace function public.enroll_aquasense_device(
  p_device_id uuid,
  p_device_name text,
  p_device_key_hash text,
  p_enrolled_by uuid
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog
as $function$
begin
  if p_device_id is null
     or p_device_name is null
     or length(btrim(p_device_name)) not between 1 and 80
     or p_device_key_hash is null
     or p_device_key_hash !~ '^[0-9a-f]{64}$'
     or p_enrolled_by is null
     or not exists (
       select 1 from public.aquasense_enrollment_operators o
       where o.user_id = p_enrolled_by and o.enabled
     ) then
    raise exception 'Device provisioning is not authorized or the device details are invalid';
  end if;

  insert into public.devices (id, device_name, device_key_hash, is_active)
  values (p_device_id, btrim(p_device_name), p_device_key_hash, true);

  -- Provisioning must not claim the device for the operator.
  -- Customer ownership is assigned only by the separate authenticated claim flow.
  return p_device_id;
end;
$function$;

