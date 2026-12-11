import {
  formatNtuValue,
  getTurbidityProgressWidth,
  normalizeNtuValue,
  normalizeSensorVoltage,
} from './ntuMeasurements.js';

declare const Deno: {
  test(name: string, fn: () => void): void;
};

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

Deno.test('accepts actual bounded NTU and voltage values without recalculation', () => {
  assert(normalizeNtuValue(0) === 0, 'zero NTU is a real measurement');
  assert(normalizeNtuValue('125.4') === 125.4, 'numeric database values remain unchanged');
  assert(normalizeNtuValue(3000) === 3000, 'maximum NTU is accepted');
  assert(normalizeSensorVoltage('4.18') === 4.18, 'numeric voltage values remain unchanged');
  assert(formatNtuValue(125.4) === '125.4 NTU', 'display should format the received NTU');
});

Deno.test('missing, malformed, and out-of-range values are unavailable', () => {
  for (const value of [null, undefined, '', 'not-a-number', -0.1, 3000.1, Infinity]) {
    assert(normalizeNtuValue(value) === null, `${String(value)} must not become an NTU reading`);
  }
  assert(normalizeSensorVoltage(null) === null, 'missing voltage remains unavailable');
  assert(normalizeSensorVoltage(5.01) === null, 'voltage above hardware range is invalid');
  assert(formatNtuValue(null) === '-- NTU', 'missing NTU should be shown honestly');
});

Deno.test('measurement bar uses the received NTU value and measured responsive width', () => {
  for (const width of [160, 320, 480]) {
    for (const ntu of [0, 750, 1500, 2250, 3000]) {
      assert(
        getTurbidityProgressWidth(width, ntu) === width * ntu / 3000,
        `${ntu} NTU must occupy the same fraction of a ${width}px track`,
      );
    }
  }
  assert(getTurbidityProgressWidth(320, null) === 0, 'missing NTU must not fill the bar');
});
