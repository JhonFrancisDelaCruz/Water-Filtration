import { aquasenseDeviceId, supabase } from './supabase';
import { sendFiltrationCycleAction } from './provisioning';
import { getOfflineCycles, upsertOfflineCycle } from './offlineStorage';
import { recordAlertEvent } from './alertEvents';

function mergeCycles(cloudCycles, localCycles) {
  const byStartOp = new Map();
  for (const cycle of cloudCycles) {
    const key = cycle.start_operation_id || cycle.id;
    byStartOp.set(key, { ...cycle, source_mode: 'cloud', synced: true });
  }
  for (const local of localCycles) {
    const key = local.start_operation_id || local.id;
    const existing = byStartOp.get(key);
    if (!existing) {
      byStartOp.set(key, local);
    } else if (existing.status === 'in_progress' && local.status !== 'in_progress') {
      byStartOp.set(key, { ...existing, ...local, id: existing.id, cycle_number: existing.cycle_number });
    }
  }
  return [...byStartOp.values()].sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at));
}

export async function getFiltrationCycles({ preferOffline = false } = {}) {
  const localCycles = await getOfflineCycles();
  if (preferOffline || !supabase || !aquasenseDeviceId) {
    return localCycles;
  }
  try {
    const { data, error } = await supabase.from('filtration_cycles')
      .select('id, device_id, cycle_number, start_operation_id, started_at, completed_at, cancelled_at, initial_turbidity, final_turbidity, status, created_at')
      .eq('device_id', aquasenseDeviceId)
      .order('started_at', { ascending: false })
      .limit(1000);
    if (error) throw error;
    return mergeCycles(data || [], localCycles);
  } catch (error) {
    if (localCycles.length) return localCycles;
    throw error;
  }
}

export async function startFiltrationCycle({ isAdmin = false, offlineMode = false, latestTurbidity = null, keepConnected = false } = {}) {
  if (!isAdmin) throw new Error('Verified Admin access is required to start a filtration cycle.');
  const { operationId } = await sendFiltrationCycleAction('start', '', { isAdmin, keepConnected: offlineMode || keepConnected });
  try {
    await recordAlertEvent('filtration_cycle_started', `filtration-start:${operationId}`);
  } catch (alertError) {
    console.warn('[Alerts] Could not save filtration-cycle alert:', alertError);
  }
  if (!offlineMode && supabase && aquasenseDeviceId) {
    try {
      return await getFiltrationCycles();
    } catch {
      // Fall back to saving local cycle record if Supabase became unreachable mid-action.
    }
  }
  const existing = await getOfflineCycles();
  const nextNum = existing.reduce((max, item) => Math.max(max, Number(item.cycle_number) || 0), 0) + 1;
  await upsertOfflineCycle({
    id: `offline-cycle-${operationId}`,
    device_id: aquasenseDeviceId || 'local-esp32',
    cycle_number: nextNum,
    start_operation_id: operationId,
    completion_operation_id: null,
    cancellation_operation_id: null,
    started_at: new Date().toISOString(),
    completed_at: null,
    cancelled_at: null,
    initial_turbidity: latestTurbidity ?? null,
    final_turbidity: null,
    status: 'in_progress',
    source_mode: 'ble_offline',
    synced: false,
  });
  return getFiltrationCycles({ preferOffline: offlineMode });
}

export async function completeFiltrationCycle(cycleId, { isAdmin = false, offlineMode = false, latestTurbidity = null, keepConnected = false } = {}) {
  if (!isAdmin) throw new Error('Verified Admin access is required to complete a filtration cycle.');
  const isLocal = String(cycleId || '').startsWith('offline-cycle-');
  const commandCycleId = isLocal ? 'offline' : cycleId;
  const { operationId } = await sendFiltrationCycleAction('complete', commandCycleId, { isAdmin, keepConnected: offlineMode || keepConnected });
  try {
    await recordAlertEvent('filtration_cycle_completed', `filtration-complete:${cycleId}:${operationId}`);
  } catch (alertError) {
    console.warn('[Alerts] Could not save filtration-cycle alert:', alertError);
  }

  const localCycles = await getOfflineCycles();
  const matched = localCycles.find((item) => item.id === cycleId);
  if (matched && (offlineMode || isLocal)) {
    await upsertOfflineCycle({
      ...matched,
      status: 'completed',
      completed_at: new Date().toISOString(),
      final_turbidity: latestTurbidity ?? matched.final_turbidity ?? null,
      completion_operation_id: operationId,
      synced: false,
    });
  }

  if (!offlineMode && !isLocal && supabase && aquasenseDeviceId) {
    try {
      return await getFiltrationCycles();
    } catch {
      // Fall back to local state.
    }
  }
  return getFiltrationCycles({ preferOffline: offlineMode });
}

export async function cancelFiltrationCycle(cycleId, { isAdmin = false, offlineMode = false, keepConnected = false } = {}) {
  if (!isAdmin) throw new Error('Verified Admin access is required to cancel a filtration cycle.');
  const isLocal = String(cycleId || '').startsWith('offline-cycle-');
  const commandCycleId = isLocal ? 'offline' : cycleId;
  const { operationId } = await sendFiltrationCycleAction('cancel', commandCycleId, { isAdmin, keepConnected: offlineMode || keepConnected });

  const localCycles = await getOfflineCycles();
  const matched = localCycles.find((item) => item.id === cycleId);
  if (matched && (offlineMode || isLocal)) {
    await upsertOfflineCycle({
      ...matched,
      status: 'cancelled',
      cancelled_at: new Date().toISOString(),
      cancellation_operation_id: operationId,
      synced: false,
    });
  }

  if (!offlineMode && !isLocal && supabase && aquasenseDeviceId) {
    try {
      return await getFiltrationCycles();
    } catch {
      // Fall back to local state.
    }
  }
  return getFiltrationCycles({ preferOffline: offlineMode });
}

export function cycleChange(cycle) {
  if (cycle.initial_turbidity == null || cycle.final_turbidity == null) return null;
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
