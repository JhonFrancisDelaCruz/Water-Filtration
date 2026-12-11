import { classifyDataError, isNetworkFetchError } from './networkErrors.js';

declare const Deno: {
  test(name: string, fn: () => void): void;
};

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

Deno.test('classifies missing database columns without exposing raw database errors', () => {
  const result = classifyDataError({
    code: '42703',
    message: 'column sensor_readings.sensor_voltage does not exist',
  });
  assert(result.kind === 'schema', 'missing columns should be classified as schema errors');
  assert(!result.message.includes('sensor_voltage'), 'database details should not be shown in the UI');
});

Deno.test('distinguishes permission and network failures from unknown errors', () => {
  assert(classifyDataError({ code: '42501' }).kind === 'permission', 'permission errors should remain distinguishable');
  assert(isNetworkFetchError({ message: 'Network request failed' }), 'network fetch failures should be recognized');
  assert(classifyDataError({ message: 'Network request failed' }).kind === 'network', 'network errors should be retryable');
  assert(classifyDataError({ message: 'unexpected response' }).kind === 'unknown', 'unclassified errors should not be misreported');
});
