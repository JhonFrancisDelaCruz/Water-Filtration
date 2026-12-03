
import 'react-native-url-polyfill/auto';
import { createClient } from '@supabase/supabase-js';

const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const anonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
const deviceId = process.env.EXPO_PUBLIC_AQUASENSE_DEVICE_ID;

export const isBackendConfigured = Boolean(url && anonKey && deviceId);
export const aquasenseDeviceId = deviceId || '';
const MANILA_OFFSET_MS = 8 * 60 * 60 * 1000;

export const supabase = isBackendConfigured
  ? createClient(url, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    })
  : null;

export async function getDeviceSnapshot() {
  if (!supabase) throw new Error('Set the Expo public Supabase URL, anon key, and device ID.');

  const [deviceResult, readingResult] = await Promise.all([
    supabase.from('devices')
      .select('id, device_name, is_online, last_seen, created_at')
      .eq('id', deviceId)
      .maybeSingle(),
    supabase.from('sensor_readings')
      .select('id, device_id, turbidity_value, water_status, created_at, data_source')
      .eq('device_id', deviceId)
      .eq('data_source', 'physical_sensor')
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(100),
  ]);

  if (readingResult.error) throw readingResult.error;

  const device = deviceResult.error ? null : deviceResult.data;
  if (device?.last_seen) {
    device.is_online = Date.now() - Date.parse(device.last_seen) < 180000;
  }

  return { device, readings: readingResult.data || [] };
}

export async function getReadings({ from, to, maxRows = 5000 } = {}) {
  if (!supabase) throw new Error('Set the Expo public Supabase URL, anon key, and device ID.');

  const pageSize = 1000;
  const readings = [];

  for (let offset = 0; ; offset += pageSize) {
    let query = supabase.from('sensor_readings')
      .select('id, device_id, turbidity_value, water_status, created_at, data_source')
      .eq('device_id', deviceId)
      .eq('data_source', 'physical_sensor')
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(offset, Math.min(offset + pageSize, maxRows) - 1);

    if (from) query = query.gte('created_at', from);
    if (to) query = query.lte('created_at', to);

    const { data, error } = await query;
    if (error) throw error;

    readings.push(...(data || []));
    if (!data || data.length < pageSize || readings.length >= maxRows) return readings;
  }
}

export async function getReadingsPage({ from, to, page = 0, pageSize = 20 } = {}) {
  if (!supabase) throw new Error('Set the Expo public Supabase URL, anon key, and device ID.');
  if (!Number.isInteger(page) || page < 0) throw new Error('Reading page must be a non-negative integer.');
  if (!Number.isInteger(pageSize) || pageSize < 1) throw new Error('Reading page size must be a positive integer.');

  const start = page * pageSize;
  let query = supabase.from('sensor_readings')
    .select('id, device_id, turbidity_value, water_status, created_at, data_source', { count: 'exact' })
    .eq('device_id', deviceId)
    .eq('data_source', 'physical_sensor')
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .range(start, start + pageSize - 1);

  if (from) query = query.gte('created_at', from);
  if (to) query = query.lte('created_at', to);

  const { data, count, error } = await query;
  if (error) throw error;

  return { readings: data || [], totalCount: count || 0 };
}

export async function getRepresentativeReadings({ from, to, maxPoints = 30 } = {}) {
  if (!supabase) throw new Error('Set the Expo public Supabase URL, anon key, and device ID.');
  if (!Number.isInteger(maxPoints) || maxPoints < 3) throw new Error('Graph point limit must be at least three.');

  const columns = 'id, turbidity_value, water_status, created_at';
  const buildQuery = (ascending, includeCount = false) => {
    let query = includeCount
      ? supabase.from('sensor_readings').select(columns, { count: 'exact' })
      : supabase.from('sensor_readings').select(columns);
    query = query
      .eq('device_id', deviceId)
      .eq('data_source', 'physical_sensor')
      .gte('turbidity_value', 0)
      .lte('turbidity_value', 4095)
      .order('created_at', { ascending })
      .order('id', { ascending });
    if (from) query = query.gte('created_at', from);
    if (to) query = query.lte('created_at', to);
    return query;
  };

  const pageSize = 1000;
  const { data: firstPage, count, error: firstError } = await buildQuery(true, true).range(0, pageSize - 1);
  if (firstError) throw firstError;
  if (!firstPage?.length || !count) return [];
  if (count <= maxPoints) return firstPage;

  const { data: latestRows, error: latestError } = await buildQuery(false).range(0, 0);
  if (latestError) throw latestError;
  const first = firstPage[0];
  const latest = latestRows?.[0];
  if (!latest) return [first];

  const startTime = Date.parse(first.created_at);
  const endTime = Date.parse(latest.created_at);
  const bucketCount = Math.floor((maxPoints - 2) / 2);
  const buckets = Array.from({ length: bucketCount }, () => ({ minimum: null, maximum: null }));
  const selected = new Map([
    [String(first.id), first],
    [String(latest.id), latest],
  ]);

  const consider = (reading, index) => {
    const time = Date.parse(reading.created_at);
    const value = Number(reading.turbidity_value);
    if (!Number.isFinite(time) || !Number.isFinite(value) || value < 0 || value > 4095) return;
    if (String(reading.id) === String(first.id) || String(reading.id) === String(latest.id)) return;

    const bucketIndex = endTime > startTime
      ? Math.min(bucketCount - 1, Math.floor(((time - startTime) / (endTime - startTime)) * bucketCount))
      : Math.min(bucketCount - 1, Math.floor((index / count) * bucketCount));
    const bucket = buckets[bucketIndex];

    if (!bucket.minimum
      || value < Number(bucket.minimum.turbidity_value)
      || (value === Number(bucket.minimum.turbidity_value) && time < Date.parse(bucket.minimum.created_at))) {
      bucket.minimum = reading;
    }

    if (!bucket.maximum
      || value > Number(bucket.maximum.turbidity_value)
      || (value === Number(bucket.maximum.turbidity_value) && time > Date.parse(bucket.maximum.created_at))) {
      bucket.maximum = reading;
    }
  };

  firstPage.forEach(consider);

  for (let offset = pageSize; ; offset += pageSize) {
    const { data, error } = await buildQuery(true).range(offset, offset + pageSize - 1);
    if (error) throw error;
    (data || []).forEach((reading, index) => consider(reading, offset + index));
    if (!data || data.length < pageSize) break;
  }

  buckets.forEach(({ minimum, maximum }) => {
    if (minimum) selected.set(String(minimum.id), minimum);
    if (maximum) selected.set(String(maximum.id), maximum);
  });

  return [...selected.values()]
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at) || String(a.id).localeCompare(String(b.id)))
    .slice(0, maxPoints);
}

export async function getReadingAverages({ from, to, interval = 'day' } = {}) {
  if (!supabase) throw new Error('Set the Expo public Supabase URL, anon key, and device ID.');
  if (interval !== 'hour' && interval !== 'day') throw new Error('Reading average interval must be hour or day.');

  const pageSize = 1000;
  const buckets = new Map();

  for (let offset = 0; ; offset += pageSize) {
    let query = supabase.from('sensor_readings')
      .select('turbidity_value, water_status, created_at')
      .eq('device_id', deviceId)
      .eq('data_source', 'physical_sensor')
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })
      .range(offset, offset + pageSize - 1);

    if (from) query = query.gte('created_at', from);
    if (to) query = query.lte('created_at', to);

    const { data, error } = await query;
    if (error) throw error;

    for (const reading of data || []) {
      const timestamp = Date.parse(reading.created_at);
      const value = Number(reading.turbidity_value);
      if (!Number.isFinite(timestamp) || !Number.isFinite(value) || value < 0 || value > 4095) continue;

      const manilaDate = new Date(timestamp + MANILA_OFFSET_MS);
      if (interval === 'hour') manilaDate.setUTCMinutes(0, 0, 0);
      else manilaDate.setUTCHours(0, 0, 0, 0);

      const bucketTime = manilaDate.getTime() - MANILA_OFFSET_MS;
      const bucket = buckets.get(bucketTime) || { sum: 0, count: 0, sampleTimestamp: null, waterStatus: null };
      bucket.sum += value;
      bucket.count += 1;
      bucket.sampleTimestamp = reading.created_at;
      bucket.waterStatus = reading.water_status;
      buckets.set(bucketTime, bucket);
    }

    if (!data || data.length < pageSize) break;
  }

  return [...buckets.entries()]
    .sort(([timeA], [timeB]) => timeA - timeB)
    .map(([time, bucket]) => ({
      timestamp: new Date(time).toISOString(),
      value: bucket.sum / bucket.count,
      count: bucket.count,
      sampleTimestamp: bucket.sampleTimestamp,
      water_status: bucket.waterStatus,
      aggregation: interval,
    }));
}

export async function getAlerts() {
  if (!supabase) throw new Error('Set the Expo public Supabase URL, anon key, and device ID.');

  const { data, error } = await supabase.from('alerts')
    .select('id, device_id, message, severity, is_read, created_at')
    .eq('device_id', deviceId)
    .eq('data_source', 'physical_sensor')
    .order('created_at', { ascending: false })
    .limit(100);

  if (error) throw error;
  return data || [];
}

export async function markAlertRead(alertId) {
  if (!supabase) throw new Error('Supabase is not configured.');

  const { error } = await supabase.from('alerts')
    .update({ is_read: true })
    .eq('id', alertId)
    .eq('device_id', deviceId)
    .eq('data_source', 'physical_sensor');

  if (error) throw error;
}

export function formatReading(value) {
  return `${Number(value).toLocaleString(undefined, { maximumFractionDigits: 1 })} ADC`;
}

export function getDeviceActivity(_device, latestReading, nowMs = Date.now()) {
  // Sensor freshness follows the measurement timestamp, not the app's cloud connection.
  const timestamp = latestReading?.created_at;
  const lastSeenMs = timestamp ? Date.parse(timestamp) : NaN;
  const valid = Number.isFinite(lastSeenMs);
  const ageMs = Number.isFinite(nowMs) ? nowMs - lastSeenMs : Infinity;

  return {
    lastSeen: valid ? new Date(lastSeenMs) : null,
    isOnline: valid && ageMs >= 0 && ageMs < 90000,
  };
}
