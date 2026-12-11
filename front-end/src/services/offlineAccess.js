import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { normalizeDeviceId } from './deviceScope';

const OFFLINE_IDENTITY_KEY = 'aquasense.offline.identity.v1';
const VERIFIED_DEVICE_KEY = 'aquasense.offline.verified-device.v1';
const USER_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isValidUserId(userId) {
  return typeof userId === 'string' && USER_ID_RE.test(userId);
}

function getStoredValue(key) {
  if (Platform.OS === 'web') {
    return Promise.resolve(globalThis.sessionStorage?.getItem(key) ?? null);
  }
  return SecureStore.getItemAsync(key);
}

function setStoredValue(key, value) {
  if (Platform.OS === 'web') {
    if (!globalThis.sessionStorage) throw new Error('Browser session storage is unavailable.');
    globalThis.sessionStorage.setItem(key, value);
    return Promise.resolve();
  }
  return SecureStore.setItemAsync(key, value);
}

function removeStoredValue(key) {
  if (Platform.OS === 'web') {
    globalThis.sessionStorage?.removeItem(key);
    return Promise.resolve();
  }
  return SecureStore.deleteItemAsync(key);
}

function parseStoredJson(raw, label) {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch (error) {
    throw new Error(`Saved offline ${label} is unreadable: ${error.message}`);
  }
}

export function normalizeOfflineIdentity(user) {
  if (!user || !isValidUserId(user.id)) return null;
  const confirmedAt = user.email_confirmed_at || user.confirmed_at || null;
  const fullName = user.user_metadata?.full_name || user.user_metadata?.display_name || '';
  return {
    version: 1,
    id: user.id.toLowerCase(),
    email: typeof user.email === 'string' ? user.email : '',
    email_confirmed_at: typeof confirmedAt === 'string' ? confirmedAt : null,
    user_metadata: { full_name: typeof fullName === 'string' ? fullName : '' },
  };
}

export async function saveOfflineIdentity(user) {
  const identity = normalizeOfflineIdentity(user);
  if (!identity) throw new Error('A valid authenticated account is required for offline access.');
  await setStoredValue(OFFLINE_IDENTITY_KEY, JSON.stringify(identity));
  return identity;
}

export async function getOfflineIdentity() {
  const record = parseStoredJson(await getStoredValue(OFFLINE_IDENTITY_KEY), 'account');
  if (!record) return null;
  const identity = normalizeOfflineIdentity(record);
  if (record.version !== 1 || !identity) {
    throw new Error('Saved offline account is invalid. Sign in online to restore access.');
  }
  return identity;
}

export async function saveVerifiedOfflineDevice(userId, device) {
  if (!isValidUserId(userId)) throw new Error('A valid Owner account is required to cache a device.');
  const deviceId = normalizeDeviceId(device?.id);
  if (!deviceId || device?.is_active === false) {
    throw new Error('Only a server-verified active device can be saved for offline access.');
  }
  const record = {
    version: 1,
    user_id: userId.toLowerCase(),
    device_id: deviceId,
    device_name: typeof device.device_name === 'string' && device.device_name.trim()
      ? device.device_name.trim()
      : 'AquaSense Device',
    verified_at: new Date().toISOString(),
  };
  await setStoredValue(VERIFIED_DEVICE_KEY, JSON.stringify(record));
}

export async function getVerifiedOfflineDevice(userId) {
  if (!isValidUserId(userId)) return null;
  const record = parseStoredJson(await getStoredValue(VERIFIED_DEVICE_KEY), 'device');
  if (!record) return null;
  if (record.version !== 1 ||
      typeof record.user_id !== 'string' ||
      record.user_id.toLowerCase() !== userId.toLowerCase()) {
    return null;
  }
  const deviceId = normalizeDeviceId(record.device_id);
  if (!deviceId || !Number.isFinite(Date.parse(record.verified_at))) {
    throw new Error('Saved offline device association is invalid. Connect to verify ownership.');
  }
  return {
    id: deviceId,
    device_name: typeof record.device_name === 'string' ? record.device_name : 'AquaSense Device',
    is_active: true,
    is_online: false,
    offline_cached: true,
  };
}

export async function clearVerifiedOfflineDevice(userId) {
  if (!isValidUserId(userId)) return;
  const record = parseStoredJson(await getStoredValue(VERIFIED_DEVICE_KEY), 'device');
  if (record?.user_id?.toLowerCase() === userId.toLowerCase()) {
    await removeStoredValue(VERIFIED_DEVICE_KEY);
  }
}

export async function clearOfflineAccess() {
  await Promise.all([
    removeStoredValue(OFFLINE_IDENTITY_KEY),
    removeStoredValue(VERIFIED_DEVICE_KEY),
  ]);
}
