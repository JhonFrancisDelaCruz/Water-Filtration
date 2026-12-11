-- Enforce device-scoped cycle references and block cycle writes for inactive
-- devices without rewriting existing readings or cycle history.
begin;

alter table public.devices
  add column if not exists is_active boolean not null default true;

do $$
declare
  device_id_attnum smallint;
  cycle_device_id_attnum smallint;
  cycle_id_attnum smallint;
  has_matching_unique_index boolean;
  has_matching_foreign_key boolean;
  constraint_row record;
begin
  select attnum into device_id_attnum
  from pg_attribute
  where attrelid = 'public.sensor_readings'::regclass
    and attname = 'device_id'
    and not attisdropped;
  select attnum into cycle_id_attnum
  from pg_attribute
  where attrelid = 'public.sensor_readings'::regclass
    and attname = 'cycle_id'
    and not attisdropped;
  select attnum into cycle_device_id_attnum
  from pg_attribute
  where attrelid = 'public.filtration_cycles'::regclass
    and attname = 'device_id'
    and not attisdropped;

  if device_id_attnum is null or cycle_id_attnum is null
     or cycle_device_id_attnum is null
     or not exists (
       select 1 from pg_attribute
       where attrelid = 'public.filtration_cycles'::regclass
         and attname = 'id'
         and not attisdropped
     ) then
    raise exception 'Cycle integrity migration requires device_id and cycle_id columns on sensor_readings and device_id and id on filtration_cycles';
  end if;

  if exists (
    select 1
    from public.sensor_readings r
    left join public.filtration_cycles c
      on c.device_id = r.device_id and c.id = r.cycle_id
    where r.cycle_id is not null and c.id is null
  ) then
    raise exception 'Cross-device or orphaned sensor_readings.cycle_id values exist; repair them before applying this migration';
  end if;

  select exists (
    select 1
    from pg_index i
    where i.indrelid = 'public.filtration_cycles'::regclass
      and i.indisunique
      and i.indisvalid
      and i.indpred is null
      and i.indnkeyatts = 2
      and i.indkey[0] = cycle_device_id_attnum
      and i.indkey[1] = (
        select attnum from pg_attribute
        where attrelid = 'public.filtration_cycles'::regclass
          and attname = 'id'
          and not attisdropped
      )
  ) into has_matching_unique_index;

  if not has_matching_unique_index then
    if to_regclass('public.filtration_cycles_device_id_id_uidx') is not null then
      raise exception 'filtration_cycles_device_id_id_uidx exists with an unexpected definition; inspect it before applying this migration';
    end if;
    create unique index filtration_cycles_device_id_id_uidx
      on public.filtration_cycles (device_id, id);
  end if;

  select exists (
    select 1
    from pg_constraint c
    where c.conrelid = 'public.sensor_readings'::regclass
      and c.confrelid = 'public.filtration_cycles'::regclass
      and c.contype = 'f'
      and c.conkey = array[device_id_attnum, cycle_id_attnum]::smallint[]
      and c.confkey = array[
        cycle_device_id_attnum,
        (
          select attnum from pg_attribute
          where attrelid = 'public.filtration_cycles'::regclass
            and attname = 'id'
            and not attisdropped
        )
      ]::smallint[]
      and c.confdeltype = 'n'
      and c.confdelsetcols = array[cycle_id_attnum]::smallint[]
  ) into has_matching_foreign_key;

  for constraint_row in
    select conname
    from pg_constraint
    where conrelid = 'public.sensor_readings'::regclass
      and confrelid = 'public.filtration_cycles'::regclass
      and contype = 'f'
      and conkey = array[cycle_id_attnum]::smallint[]
  loop
    execute format(
      'alter table public.sensor_readings drop constraint %I',
      constraint_row.conname
    );
  end loop;

  if not has_matching_foreign_key then
    for constraint_row in
      select conname
      from pg_constraint
      where conrelid = 'public.sensor_readings'::regclass
        and confrelid = 'public.filtration_cycles'::regclass
        and contype = 'f'
        and conkey = array[device_id_attnum, cycle_id_attnum]::smallint[]
    loop
      execute format(
        'alter table public.sensor_readings drop constraint %I',
        constraint_row.conname
      );
    end loop;

    for constraint_row in
      select conname
      from pg_constraint
      where conrelid = 'public.sensor_readings'::regclass
        and confrelid = 'public.filtration_cycles'::regclass
        and contype = 'f'
        and conkey = array[cycle_id_attnum]::smallint[]
    loop
      execute format(
        'alter table public.sensor_readings drop constraint %I',
        constraint_row.conname
      );
    end loop;

    alter table public.sensor_readings
      add constraint sensor_readings_device_cycle_fkey
      foreign key (device_id, cycle_id)
      references public.filtration_cycles (device_id, id)
      on delete set null (cycle_id);
  end if;
end;
$$;

-- A transaction-scoped, table-backed marker lets only the SECURITY DEFINER
-- cycle RPCs authorize closure on inactive devices. Client-settable GUCs are
-- deliberately not used for authorization.
create table if not exists public.aquasense_cycle_close_authorizations (
  transaction_id bigint not null,
  backend_pid integer not null,
  device_id uuid not null,
  cycle_id uuid not null,
  action text not null check (action in ('complete', 'cancel')),
  operation_id uuid not null,
  primary key (transaction_id, backend_pid, device_id, cycle_id)
);
alter table public.aquasense_cycle_close_authorizations enable row level security;
revoke all on public.aquasense_cycle_close_authorizations
  from public, anon, authenticated, service_role;
alter table public.aquasense_cycle_close_authorizations owner to postgres;

create or replace function public.complete_filtration_cycle(
  p_device_id uuid,
  p_admin_user_id uuid,
  p_admin_public_key_hex text,
  p_cycle_id uuid,
  p_operation_id uuid
)
returns public.filtration_cycles
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  device_active boolean;
  final_value numeric;
  result public.filtration_cycles;
begin
  if p_device_id is null or p_admin_user_id is null or p_cycle_id is null or p_operation_id is null
     or p_admin_public_key_hex !~ '^[0-9a-f]{128}$' then
    raise exception 'Device, Admin identity, key, cycle, and operation ID are required';
  end if;
  select d.is_active into device_active
  from public.devices d where d.id = p_device_id for update;
  if not found then raise exception 'Device was not found'; end if;
  if not exists (
    select 1 from public.aquasense_device_access a
    where a.device_id = p_device_id and a.user_id = p_admin_user_id
      and a.role in ('owner', 'admin')
  ) then
    raise exception 'An active device Admin assignment is required';
  end if;
  if not exists (
    select 1 from public.aquasense_admin_signing_keys k
    where k.device_id = p_device_id and k.user_id = p_admin_user_id
      and k.public_key_hex = p_admin_public_key_hex and k.revoked_at is null
  ) then
    raise exception 'An active Admin signing key is required';
  end if;

  select * into result from public.filtration_cycles
  where id = p_cycle_id and device_id = p_device_id for update;
  if not found then raise exception 'Cycle was not found for this device'; end if;
  if result.status = 'completed' and result.completion_operation_id = p_operation_id then
    return result;
  end if;
  if exists (
    select 1 from public.filtration_cycles c
    where c.device_id = p_device_id
      and (c.start_operation_id = p_operation_id
        or c.completion_operation_id = p_operation_id
        or c.cancellation_operation_id = p_operation_id)
  ) then
    raise exception 'Operation ID was already used for a different cycle operation';
  end if;
  if result.status <> 'in_progress' then raise exception 'No active cycle found to complete'; end if;

  select turbidity_value into final_value
  from public.sensor_readings
  where device_id = p_device_id and cycle_id = p_cycle_id
    and data_source = 'physical_sensor'
  order by created_at desc, id desc limit 1;

  if device_active is distinct from true then
    insert into public.aquasense_cycle_close_authorizations (
      transaction_id, backend_pid, device_id, cycle_id, action, operation_id
    )
    values (
      pg_catalog.txid_current(), pg_catalog.pg_backend_pid(),
      p_device_id, p_cycle_id, 'complete', p_operation_id
    );
  end if;

  update public.filtration_cycles
  set status = 'completed', completed_at = now(), final_turbidity = final_value,
      completion_operation_id = p_operation_id
  where id = p_cycle_id and device_id = p_device_id and status = 'in_progress'
  returning * into result;
  if not found then raise exception 'No active cycle found to complete'; end if;
  return result;
end;
$$;

create or replace function public.cancel_filtration_cycle(
  p_device_id uuid,
  p_admin_user_id uuid,
  p_admin_public_key_hex text,
  p_cycle_id uuid,
  p_operation_id uuid
)
returns public.filtration_cycles
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  device_active boolean;
  result public.filtration_cycles;
begin
  if p_device_id is null or p_admin_user_id is null or p_cycle_id is null or p_operation_id is null
     or p_admin_public_key_hex !~ '^[0-9a-f]{128}$' then
    raise exception 'Device, Admin identity, key, cycle, and operation ID are required';
  end if;
  select d.is_active into device_active
  from public.devices d where d.id = p_device_id for update;
  if not found then raise exception 'Device was not found'; end if;
  if not exists (
    select 1 from public.aquasense_device_access a
    where a.device_id = p_device_id and a.user_id = p_admin_user_id
      and a.role in ('owner', 'admin')
  ) then
    raise exception 'An active device Admin assignment is required';
  end if;
  if not exists (
    select 1 from public.aquasense_admin_signing_keys k
    where k.device_id = p_device_id and k.user_id = p_admin_user_id
      and k.public_key_hex = p_admin_public_key_hex and k.revoked_at is null
  ) then
    raise exception 'An active Admin signing key is required';
  end if;

  select * into result from public.filtration_cycles
  where id = p_cycle_id and device_id = p_device_id for update;
  if not found then raise exception 'Cycle was not found for this device'; end if;
  if result.status = 'cancelled' and result.cancellation_operation_id = p_operation_id then
    return result;
  end if;
  if exists (
    select 1 from public.filtration_cycles c
    where c.device_id = p_device_id
      and (c.start_operation_id = p_operation_id
        or c.completion_operation_id = p_operation_id
        or c.cancellation_operation_id = p_operation_id)
  ) then
    raise exception 'Operation ID was already used for a different cycle operation';
  end if;
  if result.status <> 'in_progress' then raise exception 'No active cycle found to cancel'; end if;

  if device_active is distinct from true then
    insert into public.aquasense_cycle_close_authorizations (
      transaction_id, backend_pid, device_id, cycle_id, action, operation_id
    )
    values (
      pg_catalog.txid_current(), pg_catalog.pg_backend_pid(),
      p_device_id, p_cycle_id, 'cancel', p_operation_id
    );
  end if;

  update public.filtration_cycles
  set status = 'cancelled', cancelled_at = now(), cancellation_operation_id = p_operation_id
  where id = p_cycle_id and device_id = p_device_id and status = 'in_progress'
  returning * into result;
  if not found then raise exception 'No active cycle found to cancel'; end if;
  return result;
end;
$$;

alter function public.complete_filtration_cycle(uuid, uuid, text, uuid, uuid) owner to postgres;
alter function public.cancel_filtration_cycle(uuid, uuid, text, uuid, uuid) owner to postgres;
revoke all on function public.complete_filtration_cycle(uuid, uuid, text, uuid, uuid)
  from public, anon, authenticated, service_role;
revoke all on function public.cancel_filtration_cycle(uuid, uuid, text, uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.complete_filtration_cycle(uuid, uuid, text, uuid, uuid)
  to service_role;
grant execute on function public.cancel_filtration_cycle(uuid, uuid, text, uuid, uuid)
  to service_role;

create or replace function public.aquasense_reject_inactive_cycle_device()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  device_active boolean;
  previous_device_active boolean;
  expected_final_value numeric;
  allow_terminal_close boolean := false;
begin
  select d.is_active into device_active
  from public.devices d
  where d.id = new.device_id
  for key share;

  if tg_op = 'UPDATE' then
    select d.is_active into previous_device_active
    from public.devices d
    where d.id = old.device_id
    for key share;
  end if;

  if (device_active is distinct from true or previous_device_active is distinct from true)
     and tg_op = 'UPDATE' then
    if old.status = 'in_progress'
       and new.status in ('completed', 'cancelled')
       and new.id is not distinct from old.id
       and new.device_id is not distinct from old.device_id
       and new.cycle_number is not distinct from old.cycle_number
       and new.start_operation_id is not distinct from old.start_operation_id
       and new.started_at is not distinct from old.started_at
       and new.initial_turbidity is not distinct from old.initial_turbidity
       and new.created_at is not distinct from old.created_at then
      if new.status = 'completed' then
        select r.turbidity_value into expected_final_value
        from public.sensor_readings r
        where r.device_id = old.device_id
          and r.cycle_id = old.id
          and r.data_source = 'physical_sensor'
        order by r.created_at desc, r.id desc
        limit 1;

        if new.completed_at is not null
           and new.final_turbidity is not distinct from expected_final_value
           and new.cancelled_at is not distinct from old.cancelled_at
           and new.completion_operation_id is not null
           and new.cancellation_operation_id is not distinct from old.cancellation_operation_id then
          delete from public.aquasense_cycle_close_authorizations a
          where a.transaction_id = pg_catalog.txid_current()
            and a.backend_pid = pg_catalog.pg_backend_pid()
            and a.device_id = old.device_id
            and a.cycle_id = old.id
            and a.action = 'complete'
            and a.operation_id = new.completion_operation_id;
          allow_terminal_close := found;
        end if;
      elsif new.status = 'cancelled' then
        if new.completed_at is not distinct from old.completed_at
           and new.cancelled_at is not null
           and new.final_turbidity is not distinct from old.final_turbidity
           and new.completion_operation_id is not distinct from old.completion_operation_id
           and new.cancellation_operation_id is not null then
          delete from public.aquasense_cycle_close_authorizations a
          where a.transaction_id = pg_catalog.txid_current()
            and a.backend_pid = pg_catalog.pg_backend_pid()
            and a.device_id = old.device_id
            and a.cycle_id = old.id
            and a.action = 'cancel'
            and a.operation_id = new.cancellation_operation_id;
          allow_terminal_close := found;
        end if;
      end if;
    end if;
  end if;

  if tg_op = 'INSERT' and device_active is distinct from true then
    raise exception 'Filtration cycle writes require an active device';
  end if;
  if tg_op = 'UPDATE'
     and (device_active is distinct from true or previous_device_active is distinct from true)
     and not allow_terminal_close then
    raise exception 'Filtration cycle writes require an active device';
  end if;
  return new;
end;
$$;

revoke all on function public.aquasense_reject_inactive_cycle_device()
  from public, anon, authenticated, service_role;
alter function public.aquasense_reject_inactive_cycle_device() owner to postgres;

drop trigger if exists aquasense_reject_inactive_cycle_device
  on public.filtration_cycles;
create trigger aquasense_reject_inactive_cycle_device
before insert or update on public.filtration_cycles
for each row execute function public.aquasense_reject_inactive_cycle_device();

create or replace function public.aquasense_reject_inactive_device_reading()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  device_active boolean;
begin
  select d.is_active into device_active
  from public.devices d
  where d.id = new.device_id
  for key share;

  if device_active is distinct from true then
    raise exception 'Sensor readings require an active device';
  end if;
  return new;
end;
$$;

revoke all on function public.aquasense_reject_inactive_device_reading()
  from public, anon, authenticated;

drop trigger if exists aquasense_reject_inactive_device_reading
  on public.sensor_readings;
create trigger aquasense_reject_inactive_device_reading
before insert on public.sensor_readings
for each row execute function public.aquasense_reject_inactive_device_reading();

commit;
