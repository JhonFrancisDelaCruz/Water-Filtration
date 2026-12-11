import { filterDeviceRecords, requireDeviceId } from './deviceScope.js';
import {
  normalizeNtuValue,
  normalizeSensorVoltage,
} from './ntuMeasurements.js';

const MAX_CACHED_READINGS = 2000;
const MAX_CACHED_CYCLES = 200;
const VALID_CYCLE_STATES = new Set(['in_progress', 'completed', 'cancelled']);

function readingIdentity(row) {
  return String(row.device_reading_id || row.id || '');
}

function cycleIdentity(row) {
  return String(row.start_operation_id || row.id || '');
}

export function mergeCachedReadings(existingRows, incomingRows, deviceId) {
  const scopedDeviceId = requireDeviceId(deviceId);
  const rows = new Map(
    filterDeviceRecords(existingRows, scopedDeviceId)
      .map((row) => [readingIdentity(row), row]),
  );

  for (const reading of filterDeviceRecords(incomingRows, scopedDeviceId)) {
    const value = Number(reading.turbidity_value);
    const sensorVoltage = reading.sensor_voltage === null || reading.sensor_voltage === undefined
      ? null
      : normalizeSensorVoltage(reading.sensor_voltage);
    const ntuValue = reading.ntu_value === null || reading.ntu_value === undefined
      ? null
      : normalizeNtuValue(reading.ntu_value);
    if (reading.data_source !== 'physical_sensor'
        || !Number.isInteger(value)
        || value < 0
        || value > 4095
        || (reading.sensor_voltage !== null && reading.sensor_voltage !== undefined && sensorVoltage === null)
        || (reading.ntu_value !== null && reading.ntu_value !== undefined && ntuValue === null)
        || (ntuValue !== null && sensorVoltage === null)
        || !Number.isFinite(Date.parse(reading.created_at))) {
      continue;
    }

    const identity = readingIdentity(reading);
    if (!identity) continue;
    const existing = rows.get(identity);
    if (existing && !existing.synced) continue;

    rows.set(identity, {
      ...reading,
      id: String(reading.id || identity),
      device_id: scopedDeviceId,
      turbidity_value: value,
      sensor_voltage: sensorVoltage,
      ntu_value: ntuValue,
      source_mode: 'cloud_cache',
      synced: true,
      synced_at: reading.created_at,
    });
  }

  return [...rows.values()]
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
    .slice(0, MAX_CACHED_READINGS);
}

export function mergeCachedCycles(existingRows, incomingRows, deviceId) {
  const scopedDeviceId = requireDeviceId(deviceId);
  const rows = new Map(
    filterDeviceRecords(existingRows, scopedDeviceId)
      .map((row) => [cycleIdentity(row), row]),
  );

  for (const cycle of filterDeviceRecords(incomingRows, scopedDeviceId)) {
    if (!cycleIdentity(cycle)
        || !VALID_CYCLE_STATES.has(cycle.status)
        || !Number.isFinite(Date.parse(cycle.started_at))) {
      continue;
    }

    const identity = cycleIdentity(cycle);
    const existing = rows.get(identity);
    if (existing && !existing.synced) continue;

    rows.set(identity, {
      ...cycle,
      device_id: scopedDeviceId,
      source_mode: 'cloud_cache',
      synced: true,
    });
  }

  return [...rows.values()]
    .sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at))
    .slice(0, MAX_CACHED_CYCLES);
}
