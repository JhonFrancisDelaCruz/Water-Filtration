import {
  formatNtuValue,
  getTurbidityProgressWidth,
  normalizeClarityPercentage,
  normalizeCalibratedNtuValue,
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

Deno.test('calibrated NTU requires approved reference calibration as well as firmware status', () => {
  assert(
    normalizeCalibratedNtuValue({
      ntu_value: 0,
      ntu_calibrated: true,
      sensor_voltage: 3.72,
    }) === null,
    'a device calibration claim alone must not enable zero NTU',
  );
  assert(
    normalizeCalibratedNtuValue({
      ntu_value: 125.4,
      ntu_calibrated: true,
      sensor_voltage: 3.72,
    }) === null,
    'a device calibration claim alone must not enable an NTU value',
  );
  for (const reading of [
    { ntu_value: 125.4, ntu_calibrated: false, sensor_voltage: 3.72 },
    { ntu_value: 125.4 },
    { ntu_value: null, ntu_calibrated: true, sensor_voltage: 3.72 },
    { ntu_value: 3001, ntu_calibrated: true, sensor_voltage: 3.72 },
    { ntu_value: 125.4, ntu_calibrated: true, sensor_voltage: null },
  ]) {
    assert(
      normalizeCalibratedNtuValue(reading) === null,
      'missing, uncalibrated, and invalid NTU values remain unavailable',
    );
  }
});

Deno.test('clarity percentages are validated independently from NTU', () => {
  assert(normalizeClarityPercentage(0) === 0, 'zero percent is valid');
  assert(normalizeClarityPercentage(100) === 100, '100 percent is valid');
  assert(normalizeClarityPercentage(null) === null, 'missing clarity remains unavailable');
  assert(normalizeClarityPercentage(100.1) === null, 'clarity above 100 is invalid');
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
