import {
  mergeCachedCycles,
  mergeCachedReadings,
} from './offlineCache.js';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const deviceId = '11111111-1111-4111-8111-111111111111';

Deno.test('cloud reading cache deduplicates records and preserves pending local uploads', () => {
  const pending = {
    id: 'ble:reading-pending',
    device_id: deviceId,
    device_reading_id: 'reading-pending',
    data_source: 'physical_sensor',
    turbidity_value: 1200,
    created_at: '2026-01-01T00:02:00Z',
    synced: false,
  };
  const cached = {
    id: 8,
    device_id: deviceId,
    device_reading_id: 'reading-cached',
    data_source: 'physical_sensor',
    turbidity_value: 1800,
    created_at: '2026-01-01T00:01:00Z',
    synced: true,
  };
  const merged = mergeCachedReadings([pending, cached], [
    { ...pending, id: 9, synced: true },
    { ...cached, turbidity_value: 1900 },
    { ...cached, id: 10, device_reading_id: 'invalid', turbidity_value: 5000 },
  ], deviceId);

  assert(merged.length === 2, 'existing cache rows should be updated without duplication');
  assert(merged.find((row) => row.device_reading_id === 'reading-pending')?.synced === false, 'a pending local upload must not be overwritten by a cloud cache write');
  assert(merged.find((row) => row.device_reading_id === 'reading-cached')?.turbidity_value === 1900, 'a synced cloud row should refresh in the cache');
  assert(merged.every((row) => row.turbidity_value <= 4095), 'invalid sensor values must not enter the cache');
});

Deno.test('cloud cycle cache preserves pending cycle updates and merges by operation ID', () => {
  const pending = {
    id: 'offline-cycle-op-1',
    device_id: deviceId,
    start_operation_id: 'op-1',
    started_at: '2026-01-01T00:00:00Z',
    status: 'completed',
    synced: false,
  };
  const merged = mergeCachedCycles([pending], [{
    ...pending,
    id: 'cloud-cycle-1',
    status: 'in_progress',
    synced: true,
  }], deviceId);

  assert(merged.length === 1, 'matching cycle operation IDs must not create duplicates');
  assert(merged[0].status === 'completed' && merged[0].synced === false, 'pending local cycle changes must remain queued');
});
