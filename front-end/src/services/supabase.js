// AquaSense runs locally through the ESP32 Wi-Fi Access Point.
// This compatibility module intentionally exposes no cloud client or network calls.

export const supabase = null;
export const isSupabaseConfigured = false;
export const isBackendConfigured = false;

export async function checkInternetReachable() {
  return false;
}

export async function getDeviceSnapshot() {
  return { device: null, readings: [] };
}

export function getDeviceActivity(device, latestReading, nowMs = Date.now()) {
  const lastSeenValue = latestReading?.created_at || device?.last_seen || null;
  const lastSeenMs = lastSeenValue ? Date.parse(lastSeenValue) : NaN;
  const isOnline = Number.isFinite(lastSeenMs) && nowMs - lastSeenMs < 10000;
  return {
    lastSeen: Number.isFinite(lastSeenMs) ? new Date(lastSeenMs) : null,
    isOnline,
  };
}

export async function syncOfflineBatch() {
  throw new Error('Cloud synchronization is disabled. AquaSense stores data locally.');
}
