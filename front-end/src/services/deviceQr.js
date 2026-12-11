import { normalizeDeviceId } from './deviceScope.js';

const DEVICE_QR_PREFIX = 'aquasense://device/v1/';
const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function createDeviceQrPayload(deviceId) {
  const normalizedDeviceId = normalizeDeviceId(deviceId);
  if (!normalizedDeviceId || !UUID_V4_RE.test(normalizedDeviceId)) {
    throw new Error('A valid AquaSense public Device ID is required to create a QR code.');
  }
  return normalizedDeviceId;
}

export function createDeviceQrClaimPayload(deviceId, claimToken) {
  const normalizedDeviceId = normalizeDeviceId(deviceId);
  if (!normalizedDeviceId || !UUID_V4_RE.test(normalizedDeviceId)) {
    throw new Error('A valid AquaSense public Device ID is required to create a QR code.');
  }
  if (!/^[0-9a-f]{64}$/i.test(claimToken || '')) {
    throw new Error('A valid one-time AquaSense claim credential is required.');
  }
  return `${DEVICE_QR_PREFIX}${normalizedDeviceId}?claim=${claimToken.toLowerCase()}`;
}

export function parseDeviceQrPayload(payload) {
  if (typeof payload !== 'string' || payload.length > 128) {
    throw new Error('This is not a valid AquaSense device QR code.');
  }
  const value = payload.trim();
  const rawDeviceId = value.startsWith(DEVICE_QR_PREFIX)
    ? value.slice(DEVICE_QR_PREFIX.length)
    : value;
  if (!rawDeviceId) {
    throw new Error('This QR code is not an AquaSense device label.');
  }
  const deviceId = normalizeDeviceId(rawDeviceId);
  if (!deviceId || !UUID_V4_RE.test(deviceId)) {
    throw new Error('This AquaSense QR code has an invalid device identifier.');
  }
  return deviceId;
}

export function parseDeviceQrClaimPayload(payload) {
  if (typeof payload !== 'string' || payload.length > 512) {
    throw new Error('This is not a valid AquaSense device QR code.');
  }
  const value = payload.trim();

  if (value.startsWith('{')) {
    let parsed;
    try {
      parsed = JSON.parse(value);
    } catch {
      throw new Error('This AquaSense QR code is invalid.');
    }
    if (parsed?.type !== 'AQUASENSE_DEVICE' ||
        parsed?.version !== 1 ||
        typeof parsed?.device_id !== 'string' ||
        typeof parsed?.claim_token !== 'string') {
      throw new Error('This AquaSense QR code is missing required claim data.');
    }
    const deviceId = normalizeDeviceId(parsed.device_id);
    if (!deviceId || !UUID_V4_RE.test(deviceId)) {
      throw new Error('This AquaSense QR code has an invalid device identifier.');
    }
    if (!/^[0-9a-f]{64}$/i.test(parsed.claim_token)) {
      throw new Error('This AquaSense QR code has an invalid claim credential.');
    }
    return { deviceId, claimToken: parsed.claim_token.toLowerCase() };
  }

  if (!value.startsWith(DEVICE_QR_PREFIX)) {
    throw new Error('This QR code is missing a secure AquaSense claim credential.');
  }
  const suffix = value.slice(DEVICE_QR_PREFIX.length);
  const separator = suffix.indexOf('?claim=');
  if (separator < 0) {
    throw new Error('This QR code is missing a secure AquaSense claim credential.');
  }
  const deviceId = normalizeDeviceId(suffix.slice(0, separator));
  const claimToken = suffix.slice(separator + '?claim='.length);
  if (!deviceId || !UUID_V4_RE.test(deviceId)) {
    throw new Error('This AquaSense QR code has an invalid device identifier.');
  }
  if (!/^[0-9a-f]{64}$/i.test(claimToken)) {
    throw new Error('This AquaSense QR code has an invalid claim credential.');
  }
  return { deviceId, claimToken: claimToken.toLowerCase() };
}
