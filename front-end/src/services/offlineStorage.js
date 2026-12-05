import AsyncStorage from '@react-native-async-storage/async-storage';

const READINGS_KEY = 'aquasense.offline.readings.v1';
const CYCLES_KEY = 'aquasense.offline.cycles.v1';
const ALERTS_KEY = 'aquasense.offline.alerts.v1';
const DEVICE_ONLINE_KEY = 'aquasense.device.online.v1';
const MAX_LOCAL_READINGS = 2000;
const MAX_LOCAL_CYCLES = 200;
const MAX_LOCAL_ALERTS = 100;
const MANILA_OFFSET_MS = 8 * 60 * 60 * 1000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const WATER_STATUSES = new Set(['Good', 'Warning', 'Poor', 'Uncalibrated']);

let writeQueue = Promise.resolve();

function serialize(task) {
  const next = writeQueue.then(task, task);
  writeQueue = next.catch(() => {});
  return next;
}

async function readJson(key, fallback) {
  const raw = await AsyncStorage.getItem(key);
  if (!raw) return fallback;
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error(`Could not read local queue "${key}": ${error.message}`);
  }
  if (!Array.isArray(parsed)) throw new Error(`Local queue "${key}" is not an array.`);
  return parsed;
}

async function writeJson(key, value) {
  await AsyncStorage.setItem(key, JSON.stringify(value));
}

function pruneReadings(rows) {
  const sorted = [...rows].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  if (sorted.length <= MAX_LOCAL_READINGS) return sorted;
  const unsynced = sorted.filter((row) => !row.synced);
  const synced = sorted.filter((row) => row.synced);
  const remainingSynced = Math.max(0, MAX_LOCAL_READINGS - unsynced.length);
  return [...unsynced, ...synced.slice(0, remainingSynced)]
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
}

function pruneCycles(rows) {
  const sorted = [...rows].sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at));
  if (sorted.length <= MAX_LOCAL_CYCLES) return sorted;
  const unsynced = sorted.filter((row) => !row.synced);
  const synced = sorted.filter((row) => row.synced);
  const remainingSynced = Math.max(0, MAX_LOCAL_CYCLES - unsynced.length);
  return [...unsynced, ...synced.slice(0, remainingSynced)]
    .sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at));
}

function pruneAlerts(rows) {
  const sorted = [...rows].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  if (sorted.length <= MAX_LOCAL_ALERTS) return sorted;
  const unsynced = sorted.filter((row) => row.event_type && !row.is_synced);
  const synced = sorted.filter((row) => !row.event_type || row.is_synced);
  const remainingSynced = Math.max(0, MAX_LOCAL_ALERTS - unsynced.length);
  return [...unsynced, ...synced.slice(0, remainingSynced)]
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
}

export async function getOfflineReadings() {
  const rows = await readJson(READINGS_KEY, []);
  return rows.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
}

export async function saveOfflineReading(reading) {
  if (!reading || typeof reading.device_reading_id !== 'string' || !UUID_RE.test(reading.device_reading_id)) {
    throw new Error('Offline reading must have a valid device_reading_id UUID.');
  }
  const turbidity = Number(reading.turbidity_value);
  const waterStatus = reading.water_status || 'Uncalibrated';
  if (!Number.isInteger(turbidity) || turbidity < 0 || turbidity > 4095
      || !WATER_STATUSES.has(waterStatus)
      || typeof reading.created_at !== 'string'
      || !Number.isFinite(Date.parse(reading.created_at))) {
    throw new Error('Offline reading contains invalid sensor data.');
  }
  return serialize(async () => {
    const current = await readJson(READINGS_KEY, []);
    const exists = current.some((item) => item.device_reading_id === reading.device_reading_id);
    if (exists) return current;

    const record = {
      id: reading.id || `ble:${reading.device_reading_id}`,
      device_reading_id: reading.device_reading_id,
      device_id: reading.device_id,
      turbidity_value: turbidity,
      water_status: waterStatus,
      created_at: reading.created_at,
      data_source: 'physical_sensor',
      source_mode: 'ble_offline',
      synced: false,
      synced_at: null,
    };
    const next = pruneReadings([record, ...current]);
    await writeJson(READINGS_KEY, next);
    return next;
  });
}

export async function getUnsyncedOfflineReadings() {
  const rows = await getOfflineReadings();
  return rows
    .filter((row) => !row.synced)
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
}

export async function markOfflineReadingsSynced(readingIds) {
  const idSet = new Set(readingIds);
  if (!idSet.size) return;
  return serialize(async () => {
    const current = await readJson(READINGS_KEY, []);
    const nowIso = new Date().toISOString();
    const next = current.map((row) => (
      idSet.has(row.device_reading_id)
        ? { ...row, synced: true, synced_at: nowIso }
        : row
    ));
    await writeJson(READINGS_KEY, pruneReadings(next));
  });
}

export async function queryOfflineReadingsPage({ from, to, page = 0, pageSize = 20 } = {}) {
  const rows = await getOfflineReadings();
  const fromMs = from ? Date.parse(from) : -Infinity;
  const toMs = to ? Date.parse(to) : Infinity;
  const filtered = rows.filter((row) => {
    const time = Date.parse(row.created_at);
    return Number.isFinite(time) && time >= fromMs && time <= toMs;
  });
  const start = page * pageSize;
  return {
    readings: filtered.slice(start, start + pageSize),
    totalCount: filtered.length,
  };
}

export async function queryOfflineReadingAverages({ from, to, interval = 'day' } = {}) {
  const rows = await getOfflineReadings();
  const fromMs = from ? Date.parse(from) : -Infinity;
  const toMs = to ? Date.parse(to) : Infinity;
  const buckets = new Map();

  for (const reading of rows) {
    const timestamp = Date.parse(reading.created_at);
    const value = Number(reading.turbidity_value);
    if (!Number.isFinite(timestamp) || timestamp < fromMs || timestamp > toMs) continue;
    if (!Number.isFinite(value) || value < 0 || value > 4095) continue;

    const manilaDate = new Date(timestamp + MANILA_OFFSET_MS);
    if (interval === 'hour') manilaDate.setUTCMinutes(0, 0, 0);
    else manilaDate.setUTCHours(0, 0, 0, 0);

    const bucketTime = manilaDate.getTime() - MANILA_OFFSET_MS;
    const bucket = buckets.get(bucketTime) || { sum: 0, count: 0, sampleTimestamp: null, waterStatus: null };
    bucket.sum += value;
    bucket.count += 1;
    if (!bucket.sampleTimestamp || timestamp > Date.parse(bucket.sampleTimestamp)) {
      bucket.sampleTimestamp = reading.created_at;
      bucket.waterStatus = reading.water_status;
    }
    buckets.set(bucketTime, bucket);
  }

  return [...buckets.entries()]
    .sort(([a], [b]) => a - b)
    .map(([time, bucket]) => ({
      timestamp: new Date(time).toISOString(),
      value: bucket.sum / bucket.count,
      count: bucket.count,
      sampleTimestamp: bucket.sampleTimestamp,
      water_status: bucket.waterStatus,
      aggregation: interval,
    }));
}

export async function queryOfflineRepresentativeReadings({ from, to, maxPoints = 30 } = {}) {
  const rows = await getOfflineReadings();
  const fromMs = from ? Date.parse(from) : -Infinity;
  const toMs = to ? Date.parse(to) : Infinity;
  const filtered = rows
    .filter((reading) => {
      const time = Date.parse(reading.created_at);
      const value = Number(reading.turbidity_value);
      return Number.isFinite(time) && time >= fromMs && time <= toMs && Number.isFinite(value) && value >= 0 && value <= 4095;
    })
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));

  if (filtered.length <= maxPoints) return filtered;
  const step = (filtered.length - 1) / (maxPoints - 1);
  const picked = [];
  for (let i = 0; i < maxPoints; i++) {
    picked.push(filtered[Math.round(i * step)]);
  }
  return picked;
}

// ---- Offline Filtration Cycles ----

export async function getOfflineCycles() {
  const rows = await readJson(CYCLES_KEY, []);
  return rows.sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at));
}

export async function upsertOfflineCycle(cycle) {
  if (!cycle || typeof cycle.id !== 'string'
      || typeof cycle.start_operation_id !== 'string' || !UUID_RE.test(cycle.start_operation_id)
      || !['in_progress', 'completed', 'cancelled'].includes(cycle.status)) {
    throw new Error('Offline cycle is missing a valid ID, start operation, or status.');
  }
  return serialize(async () => {
    const current = await readJson(CYCLES_KEY, []);
    const index = current.findIndex((item) => item.id === cycle.id || (cycle.start_operation_id && item.start_operation_id === cycle.start_operation_id));
    let next;
    if (index >= 0) {
      next = [...current];
      next[index] = { ...current[index], ...cycle };
    } else {
      next = [cycle, ...current];
    }
    next = pruneCycles(next);
    await writeJson(CYCLES_KEY, next);
    return next;
  });
}

export async function getUnsyncedOfflineCycles() {
  const rows = await getOfflineCycles();
  return rows
    .filter((row) => !row.synced)
    .sort((a, b) => Date.parse(a.started_at) - Date.parse(b.started_at));
}

function cycleSyncState(cycle) {
  return JSON.stringify([
    cycle.start_operation_id,
    cycle.completion_operation_id,
    cycle.cancellation_operation_id,
    cycle.status,
    cycle.started_at,
    cycle.completed_at,
    cycle.cancelled_at,
    cycle.initial_turbidity,
    cycle.final_turbidity,
  ]);
}

export async function markOfflineCyclesSynced(acknowledgedCycles) {
  if (!acknowledgedCycles.length) return;
  const acknowledged = new Map(acknowledgedCycles.map((cycle) => [cycle.id, cycle]));
  return serialize(async () => {
    const current = await readJson(CYCLES_KEY, []);
    const next = current.map((row) => {
      const submitted = acknowledged.get(row.id);
      return submitted && cycleSyncState(row) === cycleSyncState(submitted)
        ? { ...row, synced: true }
        : row;
    });
    await writeJson(CYCLES_KEY, next);
  });
}

// ---- Offline Local Alerts ----

export async function getOfflineAlerts() {
  const rows = await readJson(ALERTS_KEY, []);
  return rows.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
}

export async function saveOfflineAlert(alert) {
  if (!alert || typeof alert.id !== 'string' || !alert.id) {
    throw new Error('Offline alert must have a local ID.');
  }
  return serialize(async () => {
    const current = await readJson(ALERTS_KEY, []);
    const index = current.findIndex((item) => (
      item.id === alert.id || (alert.event_key && item.event_key === alert.event_key)
    ));
    let next;
    if (index >= 0) {
      next = [...current];
      next[index] = {
        ...alert,
        ...current[index],
        is_read: current[index].is_read || alert.is_read,
        is_synced: current[index].is_synced || alert.is_synced,
      };
    } else {
      next = [alert, ...current];
    }
    next = pruneAlerts(next);
    await writeJson(ALERTS_KEY, next);
    return next;
  });
}

export async function markOfflineAlertRead(alertId) {
  return serialize(async () => {
    const current = await readJson(ALERTS_KEY, []);
    const next = current.map((item) => item.id === alertId ? { ...item, is_read: true } : item);
    await writeJson(ALERTS_KEY, next);
    return next;
  });
}

export async function markAllOfflineAlertsRead() {
  return serialize(async () => {
    const current = await readJson(ALERTS_KEY, []);
    const next = current.map((item) => ({ ...item, is_read: true }));
    await writeJson(ALERTS_KEY, next);
    return next;
  });
}

export async function clearOfflineAlert(alertId) {
  return serialize(async () => {
    const current = await readJson(ALERTS_KEY, []);
    const next = current.filter((item) => item.id !== alertId);
    await writeJson(ALERTS_KEY, next);
    return next;
  });
}

export async function getUnsyncedOfflineAlerts() {
  const rows = await getOfflineAlerts();
  return rows.filter((row) => row.event_type && !row.is_synced);
}

export async function markOfflineAlertsSynced(alertIds) {
  const idSet = new Set(alertIds);
  if (!idSet.size) return;
  return serialize(async () => {
    const current = await readJson(ALERTS_KEY, []);
    const next = current.map((row) => (
      idSet.has(row.id) ? { ...row, is_synced: true } : row
    ));
    await writeJson(ALERTS_KEY, next);
  });
}

export async function getLastKnownDeviceOnline() {
  const value = await AsyncStorage.getItem(DEVICE_ONLINE_KEY);
  if (value === 'true') return true;
  if (value === 'false') return false;
  return null;
}

export async function saveLastKnownDeviceOnline(isOnline) {
  return serialize(() => AsyncStorage.setItem(DEVICE_ONLINE_KEY, String(Boolean(isOnline))));
}
