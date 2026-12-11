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
    {
      id: 11,
      device_id: deviceId,
      device_reading_id: 'reading-no-adc',
      data_source: 'physical_sensor',
      turbidity_value: null,
      sensor_voltage: 3.72,
      ntu_value: null,
      ntu_calibrated: false,
      water_status: 'Uncalibrated',
      created_at: '2026-01-01T00:03:00Z',
    },
    {
      id: 12,
      device_id: deviceId,
      device_reading_id: 'reading-unapproved-ntu',
      data_source: 'physical_sensor',
      turbidity_value: null,
      sensor_voltage: 3.72,
      ntu_value: 125.4,
      ntu_calibrated: true,
      water_status: 'Uncalibrated',
      created_at: '2026-01-01T00:04:00Z',
    },
  ], deviceId);

  assert(merged.length === 4, 'existing cache rows should be updated and historical readings without ADC should be cached');
  assert(merged.find((row) => row.device_reading_id === 'reading-pending')?.synced === false, 'a pending local upload must not be overwritten by a cloud cache write');
  assert(merged.find((row) => row.device_reading_id === 'reading-cached')?.turbidity_value === 1900, 'a synced cloud row should refresh in the cache');
  assert(merged.find((row) => row.device_reading_id === 'reading-no-adc')?.turbidity_value === null, 'the cache must preserve absent ADC as null');
  const unapprovedNtu = merged.find((row) => row.device_reading_id === 'reading-unapproved-ntu');
  assert(unapprovedNtu?.ntu_value === null && unapprovedNtu.ntu_calibrated === false, 'unapproved NTU claims must not be cached as calibrated measurements');
  assert(merged.every((row) => row.turbidity_value === null || row.turbidity_value <= 4095), 'invalid sensor values must not enter the cache');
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
