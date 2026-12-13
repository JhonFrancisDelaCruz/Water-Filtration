const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function normalizeDeviceId(deviceId) {
  if (typeof deviceId !== 'string' || !UUID_RE.test(deviceId)) return '';
  return deviceId.toLowerCase();
}

export function requireDeviceId(deviceId) {
  const normalized = normalizeDeviceId(deviceId);
  if (!normalized) throw new Error('Connect to your AquaSense ESP32 first.');
  return normalized;
}

export function matchesDevice(record, deviceId) {
  const normalized = normalizeDeviceId(deviceId);
  return Boolean(normalized && normalizeDeviceId(record?.device_id) === normalized);
}

export function filterDeviceRecords(records, deviceId) {
  if (!Array.isArray(records)) return [];
  return records.filter((record) => matchesDevice(record, deviceId));
}

export function deviceStorageKey(key, deviceId) {
  return `${key}.${requireDeviceId(deviceId)}`;
}

export function createRequestEpoch() {
  let epoch = 0;
  return {
    begin: () => { epoch += 1; return epoch; },
    isCurrent: (candidate) => candidate === epoch,
    invalidate: () => { epoch += 1; },
  };
}
