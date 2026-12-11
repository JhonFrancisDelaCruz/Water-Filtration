-- Owner-approved device access requests.
-- App roles have no direct table privileges; privileged Edge Functions use
-- service_role and call server-side RPCs for every mutation.

begin;

create table if not exists public.aquasense_device_access_requests (
  id uuid primary key default gen_random_uuid(),
  device_id uuid not null references public.devices(id) on delete restrict,
  requester_user_id uuid not null references auth.users(id) on delete cascade,
  requester_name text,
  requester_email text,
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  assigned_role text
    check (assigned_role is null or assigned_role in ('admin', 'viewer')),
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid references auth.users(id) on delete restrict,
  cancelled_at timestamptz,
  constraint aquasense_access_request_review_consistency
    check (
      (status = 'pending' and reviewed_at is null and reviewed_by is null
        and assigned_role is null and cancelled_at is null)
      or
      (status = 'approved' and reviewed_at is not null and reviewed_by is not null
        and assigned_role in ('admin', 'viewer') and cancelled_at is null)
      or
      (status = 'rejected' and reviewed_at is not null and reviewed_by is not null
        and assigned_role is null and cancelled_at is null)
      or
      (status = 'cancelled' and cancelled_at is not null
        and reviewed_at is null and reviewed_by is null and assigned_role is null)
    )
);

create unique index if not exists aquasense_one_pending_access_request
  on public.aquasense_device_access_requests(device_id, requester_user_id)
  where status = 'pending';

create index if not exists aquasense_access_requests_owner_inbox
  on public.aquasense_device_access_requests(device_id, status, created_at desc);

create index if not exists aquasense_access_requests_requester
  on public.aquasense_device_access_requests(requester_user_id, created_at desc);

alter table public.aquasense_device_access_requests enable row level security;
revoke all on public.aquasense_device_access_requests
  from public, anon, authenticated;
grant select, insert, update, delete
  on public.aquasense_device_access_requests to service_role;

create or replace function public.submit_aquasense_device_access_request(
  p_device_id uuid,
  p_requester_user_id uuid,
  p_requester_name text,
  p_requester_email text
)
returns public.aquasense_device_access_requests
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  result public.aquasense_device_access_requests;
begin
  if p_device_id is null or p_requester_user_id is null then
    raise exception 'Device and requester are required';
  end if;

  if not exists (
    select 1
    from public.devices d
    where d.id = p_device_id and d.is_active = true
  ) then
    raise exception 'The requested device is unavailable';
  end if;

  if exists (
    select 1
    from public.aquasense_device_access a
    where a.device_id = p_device_id
      and a.user_id = p_requester_user_id
  ) then
    raise exception 'The requester already has device access';
  end if;

  insert into public.aquasense_device_access_requests(
    device_id,
    requester_user_id,
    requester_name,
    requester_email
  )
  values (
    p_device_id,
    p_requester_user_id,
    nullif(btrim(coalesce(p_requester_name, '')), ''),
    nullif(btrim(coalesce(p_requester_email, '')), '')
  )
  on conflict do nothing
  returning * into result;

  if result.id is null then
    select * into result
    from public.aquasense_device_access_requests r
    where r.device_id = p_device_id
      and r.requester_user_id = p_requester_user_id
      and r.status = 'pending';
  end if;

  if result.id is null then
    raise exception 'An access request could not be created';
  end if;
  return result;
end;
$$;

revoke all on function public.submit_aquasense_device_access_request(
  uuid, uuid, text, text
) from public, anon, authenticated;
grant execute on function public.submit_aquasense_device_access_request(
  uuid, uuid, text, text
) to service_role;

create or replace function public.review_aquasense_device_access_request(
  p_request_id uuid,
  p_reviewer_user_id uuid,
  p_action text,
  p_assigned_role text default null
)
returns public.aquasense_device_access_requests
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  request_row public.aquasense_device_access_requests%rowtype;
  now_at timestamptz := clock_timestamp();
begin
  if p_request_id is null or p_reviewer_user_id is null
     or p_action not in ('approve', 'reject', 'cancel') then
    raise exception 'A valid request, reviewer, and action are required';
  end if;

  select * into request_row
  from public.aquasense_device_access_requests r
  where r.id = p_request_id
  for update;

  if request_row.id is null then
    raise exception 'Access request was not found';
  end if;
  if request_row.status <> 'pending' then
    raise exception 'Only pending access requests can be reviewed';
  end if;
  if p_action <> 'cancel'
     and request_row.requester_user_id = p_reviewer_user_id then
    raise exception 'A requester cannot approve or reject their own access request';
  end if;

  if p_action = 'cancel' then
    if request_row.requester_user_id <> p_reviewer_user_id then
      raise exception 'Only the requester can cancel a pending access request';
    end if;
    update public.aquasense_device_access_requests
      set status = 'cancelled',
          cancelled_at = now_at
      where id = p_request_id
      returning * into request_row;
    return request_row;
  end if;

  if not exists (
    select 1
    from public.aquasense_device_access a
    join public.aquasense_device_owners o
      on o.device_id = a.device_id and o.user_id = a.user_id
    where a.device_id = request_row.device_id
      and a.user_id = p_reviewer_user_id
      and a.role = 'owner'
  ) then
    raise exception 'Only the device Owner can review access requests';
  end if;

  if p_action = 'reject' then
    update public.aquasense_device_access_requests
      set status = 'rejected',
          reviewed_at = now_at,
          reviewed_by = p_reviewer_user_id,
          assigned_role = null
      where id = p_request_id
      returning * into request_row;
    return request_row;
  end;

  if p_assigned_role not in ('admin', 'viewer') then
    raise exception 'Approval requires an Admin or Viewer role';
  end if;

  if exists (
    select 1
    from public.aquasense_device_access a
    where a.device_id = request_row.device_id
      and a.user_id = request_row.requester_user_id
      and a.role = 'owner'
  ) then
    raise exception 'The Owner role cannot be assigned by an access request';
  end if;

  insert into public.aquasense_device_access(
    device_id,
    user_id,
    role
  )
  values (
    request_row.device_id,
    request_row.requester_user_id,
    p_assigned_role
  )
  on conflict (device_id, user_id)
  do update set role = excluded.role;

  update public.aquasense_device_access_requests
    set status = 'approved',
        reviewed_at = now_at,
        reviewed_by = p_reviewer_user_id,
        assigned_role = p_assigned_role
    where id = p_request_id
  returning * into request_row;

  return request_row;
end;
$$;

revoke all on function public.review_aquasense_device_access_request(
  uuid, uuid, text, text
) from public, anon, authenticated;
grant execute on function public.review_aquasense_device_access_request(
  uuid, uuid, text, text
) to service_role;

commit;
