import {
  calculateClarityResult,
  calculateClarityPercentage,
  getClarityProgressWidth,
} from './clarityProgress.js';

declare const Deno: {
  test(name: string, fn: () => void): void;
};

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

Deno.test('clarity progress uses the same ratio at responsive container widths', () => {
  for (const width of [160, 320, 480]) {
    for (const percentage of [0, 25, 50, 75, 100]) {
      const actual = getClarityProgressWidth(width, percentage);
      assert(actual === width * percentage / 100, `${percentage}% must occupy the same ratio of ${width}px`);
      assert(actual >= 0 && actual <= width, 'the fill must stay within its measured track');
    }
  }
});

Deno.test('clarity percentage uses the fixed firmware-matched endpoints regardless of saved references', () => {
  const higherIsClearer = {
    clear_reference_adc: 900,
    cloudy_reference_adc: 100,
  };
  assert(calculateClarityPercentage(1242, higherIsClearer) === 100, 'clear endpoint must be 100%');
  assert(calculateClarityPercentage(1000, higherIsClearer) === 45.25, 'ADC 1000 must map to 45.25%');
  assert(calculateClarityPercentage(900, higherIsClearer) === 22.62, 'ADC 900 must map to 22.62%');
  assert(calculateClarityPercentage(800, higherIsClearer) === 0, 'cloudy endpoint must be 0%');
  assert(calculateClarityPercentage(1300, higherIsClearer) === 100, 'readings above the clear reference must clamp to 100%');
  assert(calculateClarityPercentage(0, higherIsClearer) === 0, 'readings below the cloudy reference must clamp to 0%');
  assert(calculateClarityPercentage(1000, {
    clear_reference_adc: 100,
    cloudy_reference_adc: 900,
  }) === 45.25, 'saved reversed endpoints must not reverse the firmware calibration');
});

Deno.test('clarity follows real zero and changing ADC readings without dropping zero', () => {
  const calibration = {
    clear_reference_adc: 1000,
    cloudy_reference_adc: 0,
  };
  const sequence = [
    { adc: 975, expected: 39.59 },
    { adc: 980, expected: 40.72 },
    { adc: 0, expected: 0 },
    { adc: 0, expected: 0 },
    { adc: 5, expected: 0 },
    { adc: 500, expected: 0 },
    { adc: 975, expected: 39.59 },
  ];

  sequence.forEach(({ adc, expected }) => {
    const percentage = calculateClarityPercentage(adc, calibration);
    assert(percentage === expected, `ADC ${adc} should calculate as ${expected}%`);
    assert(
      getClarityProgressWidth(320, percentage) === 320 * expected / 100,
      `ADC ${adc} progress fill should match its displayed percentage`,
    );
  });
});

Deno.test('fixed endpoints follow the linear 1242-to-800 calibration', () => {
  const expected = [
    { adc: 1242, percentage: 100, status: 'calibrated' },
    { adc: 1000, percentage: 45.25, status: 'calibrated' },
    { adc: 800, percentage: 0, status: 'calibrated' },
    { adc: 900, percentage: 22.62, status: 'calibrated' },
    { adc: 1100, percentage: 67.87, status: 'calibrated' },
    { adc: 700, percentage: 0, status: 'below_range' },
    { adc: 1300, percentage: 100, status: 'above_range' },
    { adc: 0, percentage: 0, status: 'below_range' },
  ];

  expected.forEach(({ adc, percentage, status }) => {
    const result = calculateClarityResult(adc, {});
    assert(result.percentage === percentage, `ADC ${adc} should produce ${percentage ?? '--'}%`);
    assert(result.status === status, `ADC ${adc} should have status ${status}`);
  });

  assert(
    calculateClarityResult(1000, {
      clear_reference_adc: 1242,
      cloudy_reference_adc: 800,
      clarity_sensitivity_exponent: 5,
    }).percentage === 45.25,
    'legacy exponent settings must not change the required linear calculation',
  );
});

Deno.test('clarity percentage uses fixed endpoints but rejects missing or invalid ADC readings', () => {
  assert(calculateClarityPercentage(null, null) === null, 'a missing reading must not produce a percentage');
  assert(calculateClarityPercentage(500, {
    clear_reference_adc: 500,
    cloudy_reference_adc: 500,
  }) === 0, 'saved calibration endpoints do not invalidate or override the fixed calibration');
  assert(calculateClarityPercentage(1000, {
    clear_reference_adc: 5000,
    cloudy_reference_adc: 100,
  }) === 45.25, 'out-of-range saved references must not override fixed endpoints');
  assert(calculateClarityPercentage(null, {
    clear_reference_adc: 900,
    cloudy_reference_adc: 100,
  }) === null, 'a missing sensor reading must not produce a percentage');
  assert(calculateClarityPercentage(4096, {
    clear_reference_adc: 900,
    cloudy_reference_adc: 100,
  }) === null, 'out-of-range ADC readings are invalid');
  assert(
    calculateClarityResult(1000, { clear_reference_adc: 5000, cloudy_reference_adc: 100 }).percentage === 45.25,
    'invalid saved calibration must not override the firmware-matched calculation',
  );
});

Deno.test('clarity progress is empty for unavailable calibration and clamps invalid ranges', () => {
  assert(getClarityProgressWidth(300, null) === 0, 'unavailable clarity must produce an empty bar');
  assert(getClarityProgressWidth(300, -20) === 0, 'negative percentages must clamp to zero');
  assert(getClarityProgressWidth(300, 150) === 300, 'percentages above 100 must clamp to the track width');
});
