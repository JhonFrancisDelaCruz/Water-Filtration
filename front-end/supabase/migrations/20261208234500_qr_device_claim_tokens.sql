-- One-time, expiring QR claim credentials for ownerless device registration.

begin;

create table if not exists public.aquasense_device_qr_claim_tokens (
  id uuid primary key default gen_random_uuid(),
  device_id uuid not null unique references public.devices(id) on delete cascade,
  token_hash text not null check (token_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null,
  attempt_count smallint not null default 0 check (attempt_count between 0 and 5),
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists aquasense_qr_claim_tokens_expiration_idx
  on public.aquasense_device_qr_claim_tokens(expires_at);

alter table public.aquasense_device_qr_claim_tokens enable row level security;
revoke all on public.aquasense_device_qr_claim_tokens
  from public, anon, authenticated;
grant select, insert, update, delete
  on public.aquasense_device_qr_claim_tokens to service_role;

create table if not exists public.aquasense_device_provisioning_sessions (
  device_id uuid primary key,
  device_name text not null check (length(btrim(device_name)) between 1 and 80),
  device_key_hash text not null check (device_key_hash ~ '^[0-9a-f]{64}$'),
  claim_token_hash text not null check (claim_token_hash ~ '^[0-9a-f]{64}$'),
  claim_expires_at timestamptz not null,
  enrolled_by uuid not null references auth.users(id) on delete cascade,
  expires_at timestamptz not null,
  confirmed_at timestamptz,
  created_at timestamptz not null default now()
);

alter table public.aquasense_device_provisioning_sessions enable row level security;
revoke all on public.aquasense_device_provisioning_sessions
  from public, anon, authenticated;
grant select, insert, update, delete
  on public.aquasense_device_provisioning_sessions to service_role;

create or replace function public.provision_aquasense_device(
  p_device_id uuid,
  p_device_name text,
  p_device_key_hash text,
  p_claim_token_hash text,
  p_claim_expires_at timestamptz,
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
     or p_claim_token_hash is null
     or p_claim_token_hash !~ '^[0-9a-f]{64}$'
     or p_claim_expires_at is null
     or p_claim_expires_at <= clock_timestamp()
     or p_enrolled_by is null
     or not exists (
       select 1
       from public.aquasense_enrollment_operators o
       where o.user_id = p_enrolled_by
         and o.enabled = true
     ) then
    raise exception 'Device provisioning is not authorized or the details are invalid';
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

  insert into public.aquasense_device_qr_claim_tokens (
    device_id,
    token_hash,
    expires_at
  )
  values (
    p_device_id,
    lower(p_claim_token_hash),
    p_claim_expires_at
  );

  return p_device_id;
end;
$$;

revoke all on function public.provision_aquasense_device(uuid, text, text, text, timestamptz, uuid)
  from public, anon, authenticated;
grant execute on function public.provision_aquasense_device(uuid, text, text, text, timestamptz, uuid)
  to service_role;

create or replace function public.confirm_aquasense_device_provisioning(
  p_device_id uuid,
  p_enrolled_by uuid
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  session_row public.aquasense_device_provisioning_sessions%rowtype;
begin
  if p_device_id is null
     or p_enrolled_by is null
     or not exists (
       select 1
       from public.aquasense_enrollment_operators o
       where o.user_id = p_enrolled_by
         and o.enabled = true
     ) then
    raise exception 'Device provisioning confirmation is not authorized';
  end if;

  select * into session_row
  from public.aquasense_device_provisioning_sessions s
  where s.device_id = p_device_id
    and s.enrolled_by = p_enrolled_by
  for update;

  if not found
     or session_row.confirmed_at is not null
     or session_row.expires_at <= clock_timestamp() then
    raise exception 'Device provisioning session is missing, expired, or already confirmed';
  end if;

  insert into public.devices (
    id,
    device_name,
    device_key_hash,
    is_active
  )
  values (
    p_device_id,
    session_row.device_name,
    session_row.device_key_hash,
    true
  );

  insert into public.aquasense_device_qr_claim_tokens (
    device_id,
    token_hash,
    expires_at
  )
  values (
    p_device_id,
    session_row.claim_token_hash,
    session_row.claim_expires_at
  );

  update public.aquasense_device_provisioning_sessions
  set confirmed_at = clock_timestamp()
  where device_id = p_device_id;

  return p_device_id;
end;
$$;

revoke all on function public.confirm_aquasense_device_provisioning(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.confirm_aquasense_device_provisioning(uuid, uuid)
  to service_role;

create or replace function public.claim_aquasense_device_by_qr(
  p_device_id uuid,
  p_user_id uuid,
  p_device_name text,
  p_claim_token_hash text
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
declare
  device_row public.devices%rowtype;
  claim_row public.aquasense_device_qr_claim_tokens%rowtype;
begin
  if p_device_id is null
     or p_user_id is null
     or p_device_name is null
     or length(btrim(p_device_name)) not between 1 and 80
     or p_claim_token_hash is null
     or p_claim_token_hash !~ '^[0-9a-f]{64}$'
     or not exists (
       select 1
       from auth.users u
       where u.id = p_user_id
         and u.email_confirmed_at is not null
     ) then
    raise exception using message = 'qr_claim_not_verified', errcode = 'P0001';
  end if;

  select * into device_row
  from public.devices d
  where d.id = p_device_id
  for update;

  if not found
     or device_row.is_active is distinct from true
     or device_row.device_key_hash is null then
    raise exception using message = 'qr_device_unavailable', errcode = 'P0001';
  end if;

  if exists (
    select 1
    from public.aquasense_device_owners
    where device_id = p_device_id
  ) then
    raise exception using message = 'device_already_claimed', errcode = 'P0001';
  end if;

  if exists (
    select 1
    from public.aquasense_device_owners
    where user_id = p_user_id
  ) then
    raise exception using message = 'account_already_has_device', errcode = 'P0001';
  end if;

  select * into claim_row
  from public.aquasense_device_qr_claim_tokens t
  where t.device_id = p_device_id
  for update;

  if not found
     or claim_row.consumed_at is not null
     or claim_row.expires_at <= clock_timestamp()
     or claim_row.attempt_count >= 5 then
    raise exception using message = 'qr_claim_expired', errcode = 'P0001';
  end if;

  if claim_row.token_hash <> lower(p_claim_token_hash) then
    update public.aquasense_device_qr_claim_tokens
    set attempt_count = attempt_count + 1,
        consumed_at = case
          when attempt_count + 1 >= 5 then clock_timestamp()
          else consumed_at
        end
    where id = claim_row.id;
    raise exception using message = 'qr_claim_invalid', errcode = 'P0001';
  end if;

  insert into public.aquasense_device_owners(device_id, user_id)
  values (p_device_id, p_user_id);

  insert into public.aquasense_device_access(device_id, user_id, role)
  values (p_device_id, p_user_id, 'owner')
  on conflict (device_id, user_id)
  do update set role = 'owner';

  update public.devices
  set device_name = btrim(p_device_name)
  where id = p_device_id
    and is_active = true;

  update public.aquasense_device_qr_claim_tokens
  set consumed_at = clock_timestamp()
  where id = claim_row.id;

  return p_device_id;
end;
$$;

revoke all on function public.claim_aquasense_device_by_qr(uuid, uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.claim_aquasense_device_by_qr(uuid, uuid, text, text)
  to service_role;

commit;
