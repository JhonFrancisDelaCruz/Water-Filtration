import { isAquaSenseWifiConnected, sendAquaSenseCycleAction } from './esp32Wifi';
import { getOfflineCycles, upsertOfflineCycle } from './offlineStorage';
import { recordAlertEvent } from './alertEvents';
import { requireDeviceId } from './deviceScope';

function createOperationId() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (character) => {
    const random = Math.floor(Math.random() * 16);
    return (character === 'x' ? random : (random & 0x3) | 0x8).toString(16);
  });
}

function requireLocalConnection() {
  return isAquaSenseWifiConnected().then((connected) => {
    if (!connected) throw new Error('Connect your phone to the AquaSense-ESP32 Wi-Fi network first.');
  });
}

export async function getFiltrationCycles({ deviceId } = {}) {
  return getOfflineCycles(requireDeviceId(deviceId));
}

export async function startFiltrationCycle({ deviceId, latestTurbidity = null } = {}) {
  const id = requireDeviceId(deviceId);
  await requireLocalConnection();
  const operationId = createOperationId();
  await sendAquaSenseCycleAction('start', operationId, { deviceId: id });
  const existing = await getOfflineCycles(id);
  const cycleNumber = existing.reduce((max, cycle) => Math.max(max, Number(cycle.cycle_number) || 0), 0) + 1;
  await recordAlertEvent(id, 'filtration_cycle_started', `filtration-start:${operationId}`).catch(() => {});
  await upsertOfflineCycle({
    id: `offline-cycle-${operationId}`,
    device_id: id,
    cycle_number: cycleNumber,
    start_operation_id: operationId,
    completion_operation_id: null,
    cancellation_operation_id: null,
    started_at: new Date().toISOString(),
    completed_at: null,
    cancelled_at: null,
    initial_turbidity: latestTurbidity == null ? null : Number(latestTurbidity),
    final_turbidity: null,
    measurement_unit: 'ntu',
    status: 'in_progress',
    source_mode: 'wifi_ap_local',
    synced: false,
  });
  return getOfflineCycles(id);
}

export async function completeFiltrationCycle(cycleId, { deviceId, latestTurbidity = null } = {}) {
  const id = requireDeviceId(deviceId);
  await requireLocalConnection();
  const operationId = createOperationId();
  await sendAquaSenseCycleAction('complete', operationId, { deviceId: id });
  const cycles = await getOfflineCycles(id);
  const current = cycles.find((cycle) => cycle.id === cycleId) || cycles.find((cycle) => cycle.status === 'in_progress');
  if (!current) throw new Error('No active local filtration cycle was found.');
  await recordAlertEvent(id, 'filtration_cycle_completed', `filtration-complete:${cycleId}:${operationId}`).catch(() => {});
  await upsertOfflineCycle({
    ...current,
    status: 'completed',
    completed_at: new Date().toISOString(),
    final_turbidity: latestTurbidity == null ? current.final_turbidity ?? null : Number(latestTurbidity),
    completion_operation_id: operationId,
    synced: false,
  });
  return getOfflineCycles(id);
}

export async function cancelFiltrationCycle(cycleId, { deviceId } = {}) {
  const id = requireDeviceId(deviceId);
  await requireLocalConnection();
  const operationId = createOperationId();
  await sendAquaSenseCycleAction('cancel', operationId, { deviceId: id });
  const cycles = await getOfflineCycles(id);
  const current = cycles.find((cycle) => cycle.id === cycleId) || cycles.find((cycle) => cycle.status === 'in_progress');
  if (!current) throw new Error('No active local filtration cycle was found.');
  await upsertOfflineCycle({
    ...current,
    status: 'cancelled',
    cancelled_at: new Date().toISOString(),
    cancellation_operation_id: operationId,
    synced: false,
  });
  return getOfflineCycles(id);
}

export function cycleChange(cycle) {
  if (cycle.measurement_unit !== 'ntu'
      || cycle.initial_turbidity == null || cycle.final_turbidity == null) return null;
  const initial = Number(cycle.initial_turbidity);
  const final = Number(cycle.final_turbidity);
  if (!Number.isFinite(initial) || !Number.isFinite(final)
      || initial < 0 || final < 0 || initial > 3000 || final > 3000) return null;
  return initial - final;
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
