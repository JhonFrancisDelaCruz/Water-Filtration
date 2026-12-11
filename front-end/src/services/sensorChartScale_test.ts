import {
  createInitialAdcRange,
  expandAdcChartRange,
} from './sensorChartScale.js';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

Deno.test('ADC chart stays focused on the configured initial viewing range', () => {
  const initial = createInitialAdcRange(975);
  assert(initial.min === 725 && initial.max === 1225, 'the initial range should be 500 ADC units centered on the current reading');
  const next = expandAdcChartRange(initial, [970, 975, 980]);
  assert(next.min === 725 && next.max === 1225, '970-980 readings should remain readable on the initial scale');
});

Deno.test('ADC chart centers real 500 and zero readings without treating them as missing', () => {
  const at500 = createInitialAdcRange(500);
  assert(at500.min === 250 && at500.max === 750, 'a real 500 ADC reading should center the initial range');
  const atZero = createInitialAdcRange(0);
  assert(atZero.min === 0 && atZero.max === 500, 'zero ADC should remain a real value at the sensor boundary');
});

Deno.test('ADC chart expands to real readings outside the initial range without shrinking', () => {
  const initial = { min: 968, max: 982 };
  const expanded = expandAdcChartRange(initial, [960, 1000]);
  assert(expanded.min < 960 && expanded.max > 1000, 'out-of-range readings must expand both bounds with padding');
  const stable = expandAdcChartRange(expanded, [975, 980]);
  assert(stable.min === expanded.min && stable.max === expanded.max, 'small fluctuations must not cause scale jumps');
  const suddenChange = expandAdcChartRange(expanded, [500]);
  assert(suddenChange.min < 500 && suddenChange.max === expanded.max, 'a sudden real ADC change should expand the chart range');
});

Deno.test('ADC chart ignores invalid values and clamps expansion to the sensor ADC range', () => {
  const expanded = expandAdcChartRange({ min: 968, max: 982 }, [-1, 5000, null, '', 0, 4095]);
  assert(expanded.min === 0 && expanded.max === 4095, 'valid ADC extremes must remain within the 12-bit range');
  const unchanged = expandAdcChartRange({ min: 725, max: 1225 }, [null, undefined, '']);
  assert(unchanged.min === 725 && unchanged.max === 1225, 'missing ADC values must not be coerced into zero');
});
