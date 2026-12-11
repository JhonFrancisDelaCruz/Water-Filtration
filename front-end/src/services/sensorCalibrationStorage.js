import AsyncStorage from '@react-native-async-storage/async-storage';
import { deviceStorageKey, requireDeviceId } from './deviceScope';
import {
  createEmptySensorCalibration,
  migrateSensorCalibration,
  normalizeSensorCalibration,
  validateSensorCalibration,
} from './sensorCalibrationMath';

function calibrationKey(deviceId) {
  return deviceStorageKey('sensor-clarity-calibration', deviceId);
}

export async function loadSensorCalibration(deviceId) {
  const key = calibrationKey(requireDeviceId(deviceId));
  const stored = await AsyncStorage.getItem(key);
  if (!stored) return createEmptySensorCalibration();

  let parsed;
  try {
    parsed = JSON.parse(stored);
  } catch {
    throw new Error('Saved sensor calibration is unreadable. Reset it and capture the reference samples again.');
  }
  const migration = migrateSensorCalibration(parsed);
  const normalized = normalizeSensorCalibration(migration.calibration);
  if (migration.migrated) {
    await AsyncStorage.setItem(key, JSON.stringify(normalized));
  }
  return normalized;
}

export async function saveSensorCalibration(deviceId, calibration) {
  const scopedDeviceId = requireDeviceId(deviceId);
  const normalized = normalizeSensorCalibration({
    ...calibration,
    updated_at: new Date().toISOString(),
  });
  const validation = validateSensorCalibration(normalized);
  if (!validation.valid) throw new Error(validation.error);
  await AsyncStorage.setItem(calibrationKey(scopedDeviceId), JSON.stringify(normalized));
  return normalized;
}

export async function saveSensorCalibrationDraft(deviceId, calibration) {
  const scopedDeviceId = requireDeviceId(deviceId);
  const normalized = normalizeSensorCalibration(calibration);
  await AsyncStorage.setItem(calibrationKey(scopedDeviceId), JSON.stringify(normalized));
  return normalized;
}

export async function resetSensorCalibration(deviceId) {
  const scopedDeviceId = requireDeviceId(deviceId);
  await AsyncStorage.removeItem(calibrationKey(scopedDeviceId));
  return createEmptySensorCalibration();
}
