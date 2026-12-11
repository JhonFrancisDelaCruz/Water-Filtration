-- Run only against a disposable local Supabase database after all migrations.
-- The transaction is rolled back at the end.
begin;

create temporary table access_request_test_ids on commit drop as
select
  gen_random_uuid() as owner_id,
  gen_random_uuid() as requester_admin_id,
  gen_random_uuid() as requester_viewer_id,
  gen_random_uuid() as requester_cancel_id,
  gen_random_uuid() as outsider_id,
  gen_random_uuid() as device_id;

insert into auth.users (id, aud, role, email, encrypted_password, email_confirmed_at)
select owner_id, 'authenticated', 'authenticated',
       owner_id::text || '@test.invalid', '', now()
from access_request_test_ids
union all
select requester_admin_id, 'authenticated', 'authenticated',
       requester_admin_id::text || '@test.invalid', '', now()
from access_request_test_ids
union all
select requester_viewer_id, 'authenticated', 'authenticated',
       requester_viewer_id::text || '@test.invalid', '', now()
from access_request_test_ids
union all
select requester_cancel_id, 'authenticated', 'authenticated',
       requester_cancel_id::text || '@test.invalid', '', now()
from access_request_test_ids
union all
select outsider_id, 'authenticated', 'authenticated',
       outsider_id::text || '@test.invalid', '', now()
from access_request_test_ids;

insert into public.devices (id, device_name, device_key_hash)
select device_id, 'Access request test device', repeat('a', 64)
from access_request_test_ids;

insert into public.aquasense_device_owners (device_id, user_id)
select device_id, owner_id
from access_request_test_ids;

insert into public.aquasense_device_access (device_id, user_id, role)
select device_id, owner_id, 'owner'
from access_request_test_ids;

do $$
declare
  ids access_request_test_ids%rowtype;
  first_request public.aquasense_device_access_requests;
  second_request public.aquasense_device_access_requests;
  viewer_request public.aquasense_device_access_requests;
  cancel_request public.aquasense_device_access_requests;
begin
  select * into ids from access_request_test_ids;

  first_request := public.submit_aquasense_device_access_request(
    ids.device_id,
    ids.requester_admin_id,
    'Pending Admin',
    'pending-admin@test.invalid'
  );
  second_request := public.submit_aquasense_device_access_request(
    ids.device_id,
    ids.requester_admin_id,
    'Pending Admin',
    'pending-admin@test.invalid'
  );
  if first_request.id <> second_request.id then
    raise exception 'Duplicate pending requests must return the existing request';
  end if;
  if (select count(*) from public.aquasense_device_access_requests
      where device_id = ids.device_id
        and requester_user_id = ids.requester_admin_id
        and status = 'pending') <> 1 then
    raise exception 'Duplicate pending request was persisted';
  end if;

  first_request := public.review_aquasense_device_access_request(
    first_request.id,
    ids.owner_id,
    'approve',
    'admin'
  );
  if first_request.status <> 'approved'
     or first_request.assigned_role <> 'admin'
     or first_request.reviewed_by <> ids.owner_id then
    raise exception 'Owner approval did not produce the expected audit result';
  end if;
  if not exists (
    select 1 from public.aquasense_device_access
    where device_id = ids.device_id
      and user_id = ids.requester_admin_id
      and role = 'admin'
  ) then
    raise exception 'Approved requester did not receive Admin membership';
  end;

  viewer_request := public.submit_aquasense_device_access_request(
    ids.device_id,
    ids.requester_viewer_id,
    'Pending Viewer',
    'pending-viewer@test.invalid'
  );
  viewer_request := public.review_aquasense_device_access_request(
    viewer_request.id,
    ids.owner_id,
    'approve',
    'viewer'
  );
  if not exists (
    select 1 from public.aquasense_device_access
    where device_id = ids.device_id
      and user_id = ids.requester_viewer_id
      and role = 'viewer'
  ) then
    raise exception 'Owner Viewer approval did not create membership';
  end if;

  cancel_request := public.submit_aquasense_device_access_request(
    ids.device_id,
    ids.requester_cancel_id,
    'Cancelled Request',
    'cancelled@test.invalid'
  );
  cancel_request := public.review_aquasense_device_access_request(
    cancel_request.id,
    ids.requester_cancel_id,
    'cancel',
    null
  );
  if cancel_request.status <> 'cancelled'
     or cancel_request.cancelled_at is null then
    raise exception 'Requester cancellation did not update the request';
  end if;

  cancel_request := public.submit_aquasense_device_access_request(
    ids.device_id,
    ids.outsider_id,
    'Rejected Request',
    'rejected@test.invalid'
  );
  begin
    perform public.review_aquasense_device_access_request(
      cancel_request.id,
      ids.outsider_id,
      'reject',
      null
    );
    raise exception 'Requester unexpectedly self-reviewed an access request';
  exception
    when others then
      null;
  end;
  cancel_request := public.review_aquasense_device_access_request(
    cancel_request.id,
    ids.owner_id,
    'reject',
    null
  );
  if cancel_request.status <> 'rejected'
     or cancel_request.assigned_role is not null
     or exists (
       select 1 from public.aquasense_device_access
       where device_id = ids.device_id
         and user_id = ids.outsider_id
     ) then
    raise exception 'Owner rejection must not create device membership';
  end if;

  begin
    perform public.review_aquasense_device_access_request(
      first_request.id,
      ids.outsider_id,
      'reject',
      null
    );
    raise exception 'Approved request unexpectedly allowed a second review';
  exception
    when others then
      null;
  end;
end;
$$;

rollback;
