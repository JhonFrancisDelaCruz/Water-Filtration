export type NtuMeasurement = {
  sensorVoltage: number | null;
  ntuValue: number | null;
};

function isValidNumber(value: unknown, min: number, max: number): value is number {
  return typeof value === "number"
    && Number.isFinite(value)
    && value >= min
    && value <= max;
}

function isNullableValidNumber(
  value: unknown,
  min: number,
  max: number,
): value is number | null {
  return value === null || isValidNumber(value, min, max);
}

export function parseNtuMeasurement(
  ntu: unknown,
  sensorVoltage: unknown,
): NtuMeasurement | null {
  const ntuValue = ntu === undefined || ntu === null ? null : ntu;
  const voltageValue = sensorVoltage === undefined || sensorVoltage === null
    ? null
    : sensorVoltage;

  if (
    !isNullableValidNumber(ntuValue, 0, 3000)
    || !isNullableValidNumber(voltageValue, 0, 5)
    || (ntuValue !== null && voltageValue === null)
  ) {
    return null;
  }

  return { sensorVoltage: voltageValue, ntuValue };
}
