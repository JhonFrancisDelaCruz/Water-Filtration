const ADC_MAX = 4095;

export function createInitialAdcRange(center, rangeWidth = 500) {
  if (center === null || center === undefined || center === '') {
    return { min: 0, max: ADC_MAX };
  }
  const numericCenter = Number(center);
  const numericWidth = Number(rangeWidth);
  if (!Number.isFinite(numericCenter) || numericCenter < 0 || numericCenter > ADC_MAX
      || !Number.isFinite(numericWidth) || numericWidth <= 0) {
    return { min: 0, max: ADC_MAX };
  }

  const halfWidth = numericWidth / 2;
  let minimum = numericCenter - halfWidth;
  let maximum = numericCenter + halfWidth;
  if (minimum < 0) {
    maximum = Math.min(ADC_MAX, maximum - minimum);
    minimum = 0;
  }
  if (maximum > ADC_MAX) {
    minimum = Math.max(0, minimum - (maximum - ADC_MAX));
    maximum = ADC_MAX;
  }
  return { min: Math.floor(minimum), max: Math.ceil(maximum) };
}

export function expandAdcChartRange(range, values) {
  let minimum = Number(range?.min);
  let maximum = Number(range?.max);
  if (!Number.isFinite(minimum) || !Number.isFinite(maximum) || maximum <= minimum) {
    minimum = 0;
    maximum = ADC_MAX;
  }

  const validValues = values
    .map((value) => (
      value === null
      || value === undefined
      || (typeof value === 'string' && value.trim() === '')
        ? NaN
        : Number(value)
    ))
    .filter((value) => Number.isInteger(value) && value >= 0 && value <= ADC_MAX);
  if (!validValues.length) return { min: minimum, max: maximum };

  const padding = Math.max(2, Math.ceil((maximum - minimum) * 0.05));
  const lowest = Math.min(...validValues);
  const highest = Math.max(...validValues);
  if (lowest < minimum) minimum = Math.max(0, lowest - padding);
  if (highest > maximum) maximum = Math.min(ADC_MAX, highest + padding);
  if (maximum <= minimum) {
    minimum = Math.max(0, minimum - 1);
    maximum = Math.min(ADC_MAX, maximum + 1);
  }
  return { min: minimum, max: maximum };
}
