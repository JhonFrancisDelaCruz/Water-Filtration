import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  deviceStorageKey,
  filterDeviceRecords,
  matchesDevice,
  requireDeviceId,
} from './deviceScope';
import { normalizeNtuValue } from './ntuMeasurements';

const READINGS_KEY = 'aquasense.offline.readings.v1';
const CYCLES_KEY = 'aquasense.offline.cycles.v1';
const ALERTS_KEY = 'aquasense.offline.alerts.v1';
const MAX_LOCAL_READINGS = 2000;
const MAX_LOCAL_CYCLES = 200;
const MAX_LOCAL_ALERTS = 100;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const WATER_STATUSES = new Set(['Good', 'Warning', 'Poor', 'Uncalibrated']);

let writeQueue = Promise.resolve();

function serialize(task) {
  const next = writeQueue.then(task, task);
  writeQueue = next.catch(() => {});
  return next;
}

async function readJson(key) {
  const raw = await AsyncStorage.getItem(key);
  if (!raw) return [];
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error(`Could not read local AquaSense data: ${error.message}`);
  }
  if (!Array.isArray(parsed)) throw new Error('Saved AquaSense data has an invalid format.');
  return parsed;
}

async function writeJson(key, rows) {
  await AsyncStorage.setItem(key, JSON.stringify(rows));
}

async function readDeviceRows(baseKey, deviceId) {
  const id = requireDeviceId(deviceId);
  const key = deviceStorageKey(baseKey, id);
  const scopedRows = await readJson(key);
  if (scopedRows.some((row) => !matchesDevice(row, id))) {
    throw new Error('Local AquaSense data contains a record for another device.');
  }

  // Migrate records from the earlier shared local-storage key once.
  const legacyRows = await readJson(baseKey);
  const legacyForDevice = filterDeviceRecords(legacyRows, id);
  if (!legacyForDevice.length) return scopedRows;

  const identity = (row) => String(row.device_reading_id || row.start_operation_id || row.event_key || row.id);
  const merged = new Map(legacyForDevice.map((row) => [identity(row), row]));
  scopedRows.forEach((row) => merged.set(identity(row), row));
  const next = [...merged.values()];
  await writeJson(key, next);
  await writeJson(baseKey, legacyRows.filter((row) => !matchesDevice(row, id)));
  return next;
}

async function writeDeviceRows(baseKey, deviceId, rows) {
  const id = requireDeviceId(deviceId);
  if (rows.some((row) => !matchesDevice(row, id))) {
    throw new Error('A local AquaSense record cannot be saved under another device.');
  }
  await writeJson(deviceStorageKey(baseKey, id), rows);
}

export async function getOfflineReadings(deviceId) {
  const id = requireDeviceId(deviceId);
  return serialize(async () => {
    const rows = await readDeviceRows(READINGS_KEY, id);
    const clean = rows.flatMap((row) => {
      const ntu = normalizeNtuValue(row.ntu_value);
      if (ntu === null) return [];
      const item = { ...row, ntu_value: ntu };
      delete item.raw_adc;
      delete item.turbidity_value;
      delete item.sensor_voltage;
      delete item.ntu_calibrated;
      delete item.ntu_estimate;
      delete item.ntu_estimated;
      delete item.clarity_percentage;
      delete item.synced;
      delete item.synced_at;
      return [item];
    }).sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
    if (JSON.stringify(clean) !== JSON.stringify(rows)) await writeDeviceRows(READINGS_KEY, id, clean);
    return clean;
  });
}

export async function saveOfflineReading(reading) {
  const deviceId = requireDeviceId(reading?.device_id);
  const ntu = normalizeNtuValue(reading?.ntu_value);
  if (!UUID_RE.test(reading?.device_reading_id || '')
      || ntu === null
      || !WATER_STATUSES.has(reading?.water_status)
      || !Number.isFinite(Date.parse(reading?.created_at || ''))) {
    throw new Error('A local sensor reading must contain a valid NTU value, ID, status, and timestamp.');
  }

  return serialize(async () => {
    const current = await readDeviceRows(READINGS_KEY, deviceId);
    const existing = current.findIndex((row) => row.device_reading_id === reading.device_reading_id);
    const record = {
      id: reading.id || `local-reading:${reading.device_reading_id}`,
      device_reading_id: reading.device_reading_id,
      device_id: deviceId,
      ntu_value: ntu,
      water_status: reading.water_status,
      created_at: reading.created_at,
      data_source: 'physical_sensor',
      source_mode: 'wifi_ap_local',
    };
    const next = existing >= 0
      ? current.map((row, index) => index === existing ? { ...row, ...record } : row)
      : [record, ...current];
    next.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
    await writeDeviceRows(READINGS_KEY, deviceId, next.slice(0, MAX_LOCAL_READINGS));
    return next.slice(0, MAX_LOCAL_READINGS);
  });
}

export async function clearOfflineReadings(deviceId) {
  const id = requireDeviceId(deviceId);
  return serialize(async () => {
    const current = await readDeviceRows(READINGS_KEY, id);
    await writeDeviceRows(READINGS_KEY, id, []);
    return current.length;
  });
}

export async function deleteOfflineReading(deviceId, readingId) {
  const id = requireDeviceId(deviceId);
  const target = String(readingId || '');
  if (!target) throw new Error('Choose a saved reading to delete.');
  return serialize(async () => {
    const current = await readDeviceRows(READINGS_KEY, id);
    const readings = current.filter((row) => String(row.device_reading_id || row.id) !== target);
    await writeDeviceRows(READINGS_KEY, id, readings);
    return { readings, deleted: current.length - readings.length };
  });
}

export async function getOfflineCycles(deviceId) {
  const id = requireDeviceId(deviceId);
  return serialize(async () => {
    const rows = await readDeviceRows(CYCLES_KEY, id);
    const clean = rows.map((cycle) => {
      const item = cycle.measurement_unit === 'ntu'
        ? { ...cycle }
        : { ...cycle, initial_turbidity: null, final_turbidity: null, measurement_unit: 'ntu' };
      delete item.synced;
      return item;
    }).sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at));
    if (JSON.stringify(clean) !== JSON.stringify(rows)) await writeDeviceRows(CYCLES_KEY, id, clean);
    return clean;
  });
}

export async function upsertOfflineCycle(cycle) {
  const deviceId = requireDeviceId(cycle?.device_id);
  if (!cycle || typeof cycle.id !== 'string' || !cycle.id
      || !UUID_RE.test(cycle.start_operation_id || '')
      || !['in_progress', 'completed', 'cancelled'].includes(cycle.status)
      || cycle.measurement_unit !== 'ntu') {
    throw new Error('A local filtration cycle is missing its ID, operation ID, or status.');
  }
  return serialize(async () => {
    const current = await readDeviceRows(CYCLES_KEY, deviceId);
    const index = current.findIndex((row) => row.id === cycle.id || row.start_operation_id === cycle.start_operation_id);
    const localCycle = { ...cycle };
    delete localCycle.synced;
    const next = index >= 0
      ? current.map((row, i) => i === index ? { ...row, ...localCycle } : row)
      : [localCycle, ...current];
    next.sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at));
    await writeDeviceRows(CYCLES_KEY, deviceId, next.slice(0, MAX_LOCAL_CYCLES));
    return next.slice(0, MAX_LOCAL_CYCLES);
  });
}

export async function getOfflineAlerts(deviceId) {
  const id = requireDeviceId(deviceId);
  return serialize(async () => {
    const rows = await readDeviceRows(ALERTS_KEY, id);
    const clean = rows.map((row) => {
      const alert = { ...row };
      delete alert.is_synced;
      return alert;
    }).sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
    if (JSON.stringify(clean) !== JSON.stringify(rows)) await writeDeviceRows(ALERTS_KEY, id, clean);
    return clean;
  });
}

export async function saveOfflineAlert(alert) {
  const deviceId = requireDeviceId(alert?.device_id);
  if (!alert || typeof alert.id !== 'string' || !alert.id) {
    throw new Error('A local alert must have an ID.');
  }
  return serialize(async () => {
    const current = (await readDeviceRows(ALERTS_KEY, deviceId)).map((row) => {
      const localAlert = { ...row };
      delete localAlert.is_synced;
      return localAlert;
    });
    const index = current.findIndex((row) => row.id === alert.id
      || (alert.event_key && row.event_key === alert.event_key));
    const next = index >= 0
      ? current.map((row, i) => i === index
        ? { ...alert, ...row, is_read: Boolean(row.is_read || alert.is_read) }
        : row)
      : [alert, ...current];
    next.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
    await writeDeviceRows(ALERTS_KEY, deviceId, next.slice(0, MAX_LOCAL_ALERTS));
    return next.slice(0, MAX_LOCAL_ALERTS);
  });
}

export async function markOfflineAlertRead(deviceId, alertId) {
  const id = requireDeviceId(deviceId);
  return serialize(async () => {
    const current = await readDeviceRows(ALERTS_KEY, id);
    const next = current.map((row) => row.id === alertId ? { ...row, is_read: true } : row);
    await writeDeviceRows(ALERTS_KEY, id, next);
    return next;
  });
}

export async function markAllOfflineAlertsRead(deviceId) {
  const id = requireDeviceId(deviceId);
  return serialize(async () => {
    const current = await readDeviceRows(ALERTS_KEY, id);
    const next = current.map((row) => ({ ...row, is_read: true }));
    await writeDeviceRows(ALERTS_KEY, id, next);
    return next;
  });
}

export async function clearOfflineAlert(deviceId, alertId) {
  const id = requireDeviceId(deviceId);
  return serialize(async () => {
    const current = await readDeviceRows(ALERTS_KEY, id);
    const next = current.filter((row) => row.id !== alertId);
    await writeDeviceRows(ALERTS_KEY, id, next);
    return next;
  });
}
