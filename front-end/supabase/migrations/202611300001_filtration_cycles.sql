-- Manual filtration cycle tracking for the configured no-login mobile device.
-- Apply only after reviewing the target project and current schema.
begin;

create table if not exists public.filtration_cycles (
  id uuid primary key default gen_random_uuid(),
  device_id uuid not null references public.devices(id) on delete cascade,
  cycle_number integer not null check (cycle_number > 0),
  start_operation_id uuid not null,
  completion_operation_id uuid,
  cancellation_operation_id uuid,
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  cancelled_at timestamptz,
  initial_turbidity numeric,
  final_turbidity numeric,
  status text not null default 'in_progress'
    check (status in ('in_progress', 'completed', 'cancelled')),
  created_at timestamptz not null default now(),
  unique (device_id, cycle_number),
  unique (device_id, start_operation_id),
  unique (device_id, completion_operation_id),
  unique (device_id, cancellation_operation_id)
);

create unique index if not exists filtration_cycles_one_active_per_device
  on public.filtration_cycles (device_id)
  where status = 'in_progress';
create index if not exists filtration_cycles_device_started_idx
  on public.filtration_cycles (device_id, started_at desc);

alter table public.sensor_readings
  add column if not exists cycle_id uuid references public.filtration_cycles(id) on delete set null;
create index if not exists sensor_readings_cycle_idx
  on public.sensor_readings (cycle_id, created_at);
grant select (cycle_id) on public.sensor_readings to anon;

alter table public.filtration_cycles enable row level security;
drop policy if exists aquasense_app_cycles_read on public.filtration_cycles;
create policy aquasense_app_cycles_read on public.filtration_cycles
  for select to anon
  using (device_id = '4427891b-7a76-4512-b797-d158d8c4e619'::uuid);
revoke all on public.filtration_cycles from anon, authenticated, public;
grant select on public.filtration_cycles to anon;

create or replace function public.aquasense_attach_cycle_to_reading()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if new.cycle_id is null then
    select c.id into new.cycle_id
    from public.filtration_cycles c
    where c.device_id = new.device_id
      and c.status = 'in_progress'
      and new.data_source = 'physical_sensor'
      and new.created_at >= c.started_at
    order by c.started_at desc
    limit 1;
  end if;
  return new;
end;
$$;

drop trigger if exists sensor_readings_attach_cycle on public.sensor_readings;
create trigger sensor_readings_attach_cycle
before insert on public.sensor_readings
for each row execute function public.aquasense_attach_cycle_to_reading();

create or replace function public.start_filtration_cycle(p_device_id uuid, p_operation_id uuid)
returns public.filtration_cycles
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  next_number integer;
  initial_value numeric;
  result public.filtration_cycles;
begin
  if p_device_id <> '4427891b-7a76-4512-b797-d158d8c4e619'::uuid then
    raise exception 'Device is not configured for cycle tracking';
  end if;

  perform 1 from public.devices where id = p_device_id for update;
  if not found then raise exception 'Configured device was not found'; end if;

  select * into result from public.filtration_cycles
  where device_id = p_device_id and start_operation_id = p_operation_id;
  if found then return result; end if;

  if exists (
    select 1 from public.filtration_cycles
    where device_id = p_device_id and status = 'in_progress'
  ) then
    raise exception 'A filtration cycle is already in progress';
  end if;

  select coalesce(max(cycle_number), 0) + 1 into next_number
  from public.filtration_cycles where device_id = p_device_id;
  select turbidity_value into initial_value
  from public.sensor_readings where device_id = p_device_id and data_source = 'physical_sensor'
  order by created_at desc, id desc limit 1;

  insert into public.filtration_cycles(device_id, cycle_number, initial_turbidity, start_operation_id)
  values (p_device_id, next_number, initial_value, p_operation_id)
  returning * into result;
  return result;
end;
$$;

create or replace function public.complete_filtration_cycle(p_device_id uuid, p_cycle_id uuid, p_operation_id uuid)
returns public.filtration_cycles
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  final_value numeric;
  result public.filtration_cycles;
begin
  if p_device_id <> '4427891b-7a76-4512-b797-d158d8c4e619'::uuid then
    raise exception 'Device is not configured for cycle tracking';
  end if;
  perform 1 from public.devices where id = p_device_id for update;
  if not found then raise exception 'Configured device was not found'; end if;

  select * into result from public.filtration_cycles where id = p_cycle_id and device_id = p_device_id for update;
  if not found then raise exception 'Cycle was not found'; end if;
  if result.status = 'completed' and result.completion_operation_id = p_operation_id then return result; end if;
  if result.status <> 'in_progress' then raise exception 'No active cycle found to complete'; end if;

  select turbidity_value into final_value
  from public.sensor_readings
  where device_id = p_device_id and cycle_id = p_cycle_id
    and data_source = 'physical_sensor'
  order by created_at desc, id desc limit 1;

  update public.filtration_cycles
  set status = 'completed', completed_at = now(), final_turbidity = final_value,
      completion_operation_id = p_operation_id
  where id = p_cycle_id and device_id = p_device_id and status = 'in_progress'
  returning * into result;
  if not found then raise exception 'No active cycle found to complete'; end if;
  return result;
end;
$$;

create or replace function public.cancel_filtration_cycle(p_device_id uuid, p_cycle_id uuid, p_operation_id uuid)
returns public.filtration_cycles
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  result public.filtration_cycles;
begin
  if p_device_id <> '4427891b-7a76-4512-b797-d158d8c4e619'::uuid then
    raise exception 'Device is not configured for cycle tracking';
  end if;
  perform 1 from public.devices where id = p_device_id for update;
  if not found then raise exception 'Configured device was not found'; end if;

  select * into result from public.filtration_cycles where id = p_cycle_id and device_id = p_device_id for update;
  if not found then raise exception 'Cycle was not found'; end if;
  if result.status = 'cancelled' and result.cancellation_operation_id = p_operation_id then return result; end if;
  if result.status <> 'in_progress' then raise exception 'No active cycle found to cancel'; end if;

  update public.filtration_cycles
  set status = 'cancelled', cancelled_at = now(), cancellation_operation_id = p_operation_id
  where id = p_cycle_id and device_id = p_device_id and status = 'in_progress'
  returning * into result;
  if not found then raise exception 'No active cycle found to cancel'; end if;
  return result;
end;
$$;

revoke all on function public.start_filtration_cycle(uuid, uuid) from public, anon, authenticated;
revoke all on function public.complete_filtration_cycle(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public.cancel_filtration_cycle(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public.aquasense_attach_cycle_to_reading() from public, anon, authenticated;

-- The mobile app may read its device's cycles, but writes are callable only by
-- the server-side Edge Function using the server-held service-role key.
grant execute on function public.start_filtration_cycle(uuid, uuid) to service_role;
grant execute on function public.complete_filtration_cycle(uuid, uuid, uuid) to service_role;
grant execute on function public.cancel_filtration_cycle(uuid, uuid, uuid) to service_role;

commit;

