-- Provision an ESP32 as an unowned, claimable device.
-- Ownership is assigned later only by the verified claim flow.

begin;

create or replace function public.enroll_aquasense_device(
  p_device_id uuid,
  p_device_name text,
  p_device_key_hash text,
  p_enrolled_by uuid
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if p_device_id is null
     or p_device_name is null
     or length(btrim(p_device_name)) not between 1 and 80
     or p_device_key_hash is null
     or p_device_key_hash !~ '^[0-9a-f]{64}$'
     or p_enrolled_by is null
     or not exists (
       select 1
       from public.aquasense_enrollment_operators o
       where o.user_id = p_enrolled_by
         and o.enabled = true
     ) then
    raise exception 'Device enrollment is not authorized or the device details are invalid';
  end if;

  insert into public.devices (
    id,
    device_name,
    device_key_hash,
    is_active
  )
  values (
    p_device_id,
    btrim(p_device_name),
    lower(p_device_key_hash),
    true
  );

  return p_device_id;
end;
$$;

revoke all on function public.enroll_aquasense_device(uuid, text, text, uuid)
  from public, anon, authenticated;
grant execute on function public.enroll_aquasense_device(uuid, text, text, uuid)
  to service_role;

commit;
