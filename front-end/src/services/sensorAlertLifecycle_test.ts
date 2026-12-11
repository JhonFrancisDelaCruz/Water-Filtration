import { getSensorAlertTransition } from './sensorAlertLifecycle.js';

declare const Deno: {
  test(name: string, fn: () => void): void;
};

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

Deno.test('records one uncalibrated alert per episode and resolves it on valid recovery', () => {
  const first = getSensorAlertTransition(null, 'uncalibrated');
  assert(first.recordUncalibrated, 'entering uncalibrated state should record an alert');
  const repeated = getSensorAlertTransition('uncalibrated', 'uncalibrated');
  assert(!repeated.recordUncalibrated, 'repeated readings in one episode should not create more alerts');
  assert(getSensorAlertTransition(repeated.nextState, 'valid').resolveUncalibrated, 'a valid reading should resolve the uncalibrated alert');
  assert(getSensorAlertTransition('valid', 'uncalibrated').recordUncalibrated, 'a later uncalibrated episode should be reported');
  const disconnected = getSensorAlertTransition('uncalibrated', 'invalid');
  assert(disconnected.nextState === 'uncalibrated-invalid', 'disconnects must not discard the active uncalibrated episode');
  assert(!getSensorAlertTransition(disconnected.nextState, 'uncalibrated').recordUncalibrated, 'reconnecting into the same uncalibrated episode should not duplicate its alert');
});

Deno.test('sensor disconnect transitions do not resolve calibration alerts', () => {
  assert(getSensorAlertTransition(null, 'invalid').recordDisconnected, 'first invalid state should be reported');
  const disconnected = getSensorAlertTransition('uncalibrated', 'invalid');
  assert(disconnected.recordDisconnected, 'disconnect should be reported after an uncalibrated state');
  assert(!disconnected.resolveUncalibrated, 'disconnect does not mean calibration recovered');
});
