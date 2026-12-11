export const MAX_SENSOR_NTU = 3000;
export const MAX_SENSOR_VOLTAGE = 5;
export const NTU_REFERENCE_CALIBRATION_APPROVED = true;

function parseFiniteValue(value) {
  if (
    value === null
    || value === undefined
    || (typeof value === 'string' && value.trim() === '')
  ) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function normalizeNtuValue(value) {
  const ntu = parseFiniteValue(value);
  return ntu !== null && ntu >= 0 && ntu <= MAX_SENSOR_NTU ? ntu : null;
}

// NTU is calculated by firmware and is the only sensor measurement used by the app.
export function normalizeCalibratedNtuValue(reading) {
  return normalizeNtuValue(reading?.ntu_value);
}

export function normalizeSensorVoltage(value) {
  const voltage = parseFiniteValue(value);
  return voltage !== null && voltage >= 0 && voltage <= MAX_SENSOR_VOLTAGE
    ? voltage
    : null;
}

export function normalizeClarityPercentage(value) {
  const percentage = parseFiniteValue(value);
  return percentage !== null && percentage >= 0 && percentage <= 100
    ? percentage
    : null;
}

export function formatNtuValue(value) {
  const ntu = normalizeNtuValue(value);
  return ntu === null ? '-- NTU' : `${ntu.toFixed(1)} NTU`;
}

export function getTurbidityProgressWidth(containerWidth, ntuValue) {
  const width = Number(containerWidth);
  const ntu = normalizeNtuValue(ntuValue);
  if (!Number.isFinite(width) || width <= 0 || ntu === null) return 0;
  return width * ntu / MAX_SENSOR_NTU;
}
