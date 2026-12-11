const DEFAULT_MIN_SIGNAL = 0;
const DEFAULT_MAX_SIGNAL = 3000;
const MIN_SIGNAL_SPAN = 400;

export function calculateSignalScale(
  values,
  minBound = DEFAULT_MIN_SIGNAL,
  maxBound = DEFAULT_MAX_SIGNAL,
) {
  if (
    !Number.isFinite(minBound)
    || !Number.isFinite(maxBound)
    || maxBound <= minBound
  ) {
    return { min: DEFAULT_MIN_SIGNAL, max: DEFAULT_MAX_SIGNAL };
  }

  const validValues = (Array.isArray(values) ? values : []).filter((value) => (
    typeof value === 'number'
    && Number.isFinite(value)
    && value >= minBound
    && value <= maxBound
  ));
  if (!validValues.length) return { min: minBound, max: maxBound };

  const dataMin = Math.min(...validValues);
  const dataMax = Math.max(...validValues);
  const availableSpan = maxBound - minBound;
  const desiredSpan = Math.min(
    availableSpan,
    Math.max(MIN_SIGNAL_SPAN, (dataMax - dataMin) * 1.25),
  );
  const center = (dataMin + dataMax) / 2;
  let min = center - desiredSpan / 2;
  let max = center + desiredSpan / 2;

  if (min < minBound) {
    max += minBound - min;
    min = minBound;
  }
  if (max > maxBound) {
    min -= max - maxBound;
    max = maxBound;
  }

  min = Math.max(minBound, Math.min(min, dataMin));
  max = Math.min(maxBound, Math.max(max, dataMax));
  return { min, max };
}
