-- Add per-device total cycle target for filtration cycle tracking.
-- This is additive: preserves all existing device data and history.
begin;

alter table public.devices
  add column if not exists total_cycles integer
    check (total_cycles is null or total_cycles >= 0);

grant select (total_cycles) on public.devices to authenticated;

comment on column public.devices.total_cycles is
  'Target number of manual filtration cycles for this device. Null means not configured.';

commit;