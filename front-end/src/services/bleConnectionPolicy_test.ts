import {
  getBleReconnectDelay,
  getBleReconnectStatus,
} from './bleConnectionPolicy.js';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

Deno.test('BLE reconnect status respects manual disconnect and adapter state', () => {
  const connected = {
    autoReconnect: true,
    manualDisconnect: false,
    adapterPoweredOn: true,
    attempts: 0,
  };
  assert(getBleReconnectStatus(connected) === 'reconnecting', 'unexpected disconnect should enter reconnecting state');
  assert(
    getBleReconnectStatus({ ...connected, manualDisconnect: true }) === 'disconnected',
    'manual disconnect must not trigger reconnecting',
  );
  assert(
    getBleReconnectStatus({ ...connected, adapterPoweredOn: false }) === 'disconnected',
    'disabled Bluetooth must not trigger reconnecting',
  );
  assert(getBleReconnectStatus({ ...connected, attempts: 5 }) === 'reconnecting', 'temporary failures must not disable retries');
  assert(getBleReconnectStatus({ ...connected, attempts: 100 }) === 'reconnecting', 'retries must continue after long outages');
  assert(getBleReconnectStatus({ ...connected, attempts: -1 }) === 'error', 'invalid retry state must fail closed');
});

Deno.test('BLE reconnect delay uses capped exponential backoff without exhausting retries', () => {
  const delays = [0, 1, 2, 3, 4, 100].map(getBleReconnectDelay);
  assert(delays.join(',') === '2000,4000,8000,15000,15000,15000', 'retry delay must cap at 15 seconds');
  assert(getBleReconnectDelay(-1) === null, 'invalid retry attempts must not schedule');
  assert(getBleReconnectDelay(1.5) === null, 'non-integer retry attempts must not schedule');
});
