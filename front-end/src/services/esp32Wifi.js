import { PermissionsAndroid, Platform } from 'react-native';
import { requireNativeModule } from 'expo-modules-core';
import { normalizeDeviceId, requireDeviceId } from './deviceScope';

const AP_SSID = process.env.EXPO_PUBLIC_AQUASENSE_AP_SSID || 'AquaSense-ESP32';
const AP_PASSWORD = process.env.EXPO_PUBLIC_AQUASENSE_AP_PASSWORD || 'AquaSense#Offline26';
const AP_BASE_URL = 'http://192.168.4.1';
const DEVICE_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

let nativeWifiModule;

function getNativeWifiModule() {
  if (Platform.OS !== 'android') {
    throw new Error('Direct AquaSense Wi-Fi is currently supported on Android only.');
  }
  if (!nativeWifiModule) nativeWifiModule = requireNativeModule('AquasenseAdminCrypto');
  return nativeWifiModule;
}

async function requestNearbyWifiPermission() {
  if (Platform.OS !== 'android' || Number(Platform.Version) < 33) return;
  const permission = 'android.permission.NEARBY_WIFI_DEVICES';
  const result = await PermissionsAndroid.request(permission, {
    title: 'Connect to AquaSense',
    message: 'AquaSense needs permission to connect directly to your ESP32 Wi-Fi network.',
    buttonPositive: 'Allow',
    buttonNegative: 'Cancel',
  });
  if (result !== PermissionsAndroid.RESULTS.GRANTED) {
    throw new Error('Nearby Wi-Fi permission is required to connect directly to the AquaSense ESP32.');
  }
}

async function requestJson(path, timeoutMs = 5000) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${AP_BASE_URL}${path}`, {
      method: 'GET',
      headers: { Accept: 'application/json', 'Cache-Control': 'no-cache' },
      signal: controller.signal,
    });
    const payload = await response.json();
    if (!response.ok) {
      throw new Error(payload?.error || `ESP32 returned HTTP ${response.status}.`);
    }
    return payload;
  } catch (error) {
    if (error?.name === 'AbortError') {
      throw new Error('The ESP32 did not respond in time. Check that AquaSense-ESP32 is connected.');
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

export async function connectToAquaSenseWifi({ ssid = AP_SSID, password = AP_PASSWORD } = {}) {
  await requestNearbyWifiPermission();
  const native = getNativeWifiModule();
  await native.connectToWifi(ssid, password);
  try {
    const device = await requestJson('/api/v1/device', 7000);
    const deviceId = normalizeDeviceId(device?.device_id);
    if (!DEVICE_ID_RE.test(deviceId || '')) {
      throw new Error('The connected Wi-Fi network did not identify itself as a valid AquaSense ESP32.');
    }
    return { ...device, device_id: deviceId, ap_ssid: device.ap_ssid || ssid };
  } catch (error) {
    await native.disconnectWifi().catch(() => {});
    throw error;
  }
}

export async function disconnectAquaSenseWifi() {
  if (Platform.OS !== 'android') return false;
  try {
    return await getNativeWifiModule().disconnectWifi();
  } catch {
    return false;
  }
}

export async function isAquaSenseWifiConnected() {
  if (Platform.OS !== 'android') return false;
  try {
    return Boolean(await getNativeWifiModule().isWifiConnected());
  } catch {
    return false;
  }
}

export async function getAquaSenseWifiJson(path, { deviceId, timeoutMs = 5000 } = {}) {
  if (typeof path !== 'string' || !path.startsWith('/api/v1/')) {
    throw new Error('Invalid AquaSense local API path.');
  }
  const payload = await requestJson(path, timeoutMs);
  if (deviceId && payload?.device_id) {
    const expected = requireDeviceId(deviceId);
    if (normalizeDeviceId(payload.device_id) !== expected) {
      throw new Error('The ESP32 response belongs to a different registered device.');
    }
  }
  return payload;
}

export const AQUASENSE_AP_SSID = AP_SSID;
export const AQUASENSE_AP_BASE_URL = AP_BASE_URL;
