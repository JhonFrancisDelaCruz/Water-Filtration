import { aquasenseDeviceId, supabase } from './supabase';
import { sendFiltrationCycleAction } from './provisioning';

function requireBackend() {
  if (!supabase || !aquasenseDeviceId) throw new Error('Configure Supabase and the device ID before tracking cycles.');
}
export async function getFiltrationCycles() {
  requireBackend();
  const { data, error } = await supabase.from('filtration_cycles')
    .select('id, device_id, cycle_number, started_at, completed_at, cancelled_at, initial_turbidity, final_turbidity, status, created_at')
    .eq('device_id', aquasenseDeviceId)
    .order('started_at', { ascending: false })
    .limit(1000);
  if (error) throw error;
  return data || [];
}
export async function startFiltrationCycle() {
  requireBackend();
  await sendFiltrationCycleAction('start');
  return getFiltrationCycles();
}
export async function completeFiltrationCycle(cycleId) {
  requireBackend();
  await sendFiltrationCycleAction('complete', cycleId);
  return getFiltrationCycles();
}
export async function cancelFiltrationCycle(cycleId) {
  requireBackend();
  await sendFiltrationCycleAction('cancel', cycleId);
  return getFiltrationCycles();
}

export function cycleChange(cycle) {
  const initial = Number(cycle.initial_turbidity);
  const final = Number(cycle.final_turbidity);
  return Number.isFinite(initial) && Number.isFinite(final) ? final - initial : null;
}
export function cycleDurationMs(cycle) {
  const start = Date.parse(cycle.started_at);
  const end = Date.parse(cycle.completed_at);
  return Number.isFinite(start) && Number.isFinite(end) ? Math.max(0, end - start) : null;
}
export function formatDuration(milliseconds) {
  if (milliseconds == null) return '--';
  const minutes = Math.floor(milliseconds / 60000);
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return hours ? `${hours}h ${remainder}m` : `${minutes}m`;
}

