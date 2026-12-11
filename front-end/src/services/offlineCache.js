import { filterDeviceRecords, requireDeviceId } from './deviceScope.js';
import {
  NTU_REFERENCE_CALIBRATION_APPROVED,
  normalizeClarityPercentage,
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
    const adc = reading.turbidity_value === null || reading.turbidity_value === undefined
      ? null
      : Number(reading.turbidity_value);
    const sensorVoltage = reading.sensor_voltage === null || reading.sensor_voltage === undefined
      ? null
      : normalizeSensorVoltage(reading.sensor_voltage);
    const reportedNtu = reading.ntu_value === null || reading.ntu_value === undefined
      ? null
      : normalizeNtuValue(reading.ntu_value);
    const ntuCalibrated = NTU_REFERENCE_CALIBRATION_APPROVED
      && reading.ntu_calibrated === true
      && reportedNtu !== null
      && sensorVoltage !== null;
    const clarityPercentage = reading.clarity_percentage === null || reading.clarity_percentage === undefined
      ? null
      : normalizeClarityPercentage(reading.clarity_percentage);
    if (reading.data_source !== 'physical_sensor'
        || (adc !== null && (!Number.isInteger(adc) || adc < 0 || adc > 4095))
        || (reading.sensor_voltage !== null && reading.sensor_voltage !== undefined && sensorVoltage === null)
        || (reading.ntu_value !== null && reading.ntu_value !== undefined && reportedNtu === null)
        || (reading.clarity_percentage !== null && reading.clarity_percentage !== undefined && clarityPercentage === null)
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
      turbidity_value: adc,
      sensor_voltage: sensorVoltage,
      ntu_value: ntuCalibrated ? reportedNtu : null,
      ntu_calibrated: ntuCalibrated,
      clarity_percentage: clarityPercentage,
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
