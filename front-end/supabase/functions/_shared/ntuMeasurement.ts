export type NtuMeasurement = {
  sensorVoltage: number | null;
  ntuValue: number | null;
  ntuCalibrated: boolean;
};

export type ClarityMeasurement = {
  clarityPercentage: number | null;
};

function isValidNumber(value: unknown, min: number, max: number): value is number {
  return typeof value === "number"
    && Number.isFinite(value)
    && value >= min
    && value <= max;
}

export function parseNtuMeasurement(
  ntu: unknown,
  sensorVoltage: unknown,
  ntuCalibrated: unknown,
): NtuMeasurement | null {
  const voltageValue = sensorVoltage === undefined || sensorVoltage === null
    ? null
    : sensorVoltage;

  if (
    (ntuCalibrated !== undefined && typeof ntuCalibrated !== "boolean")
    || !(voltageValue === null || isValidNumber(voltageValue, 0, 5))
  ) {
    return null;
  }

  if (ntuCalibrated !== true) {
    return {
      sensorVoltage: voltageValue,
      ntuValue: null,
      ntuCalibrated: false,
    };
  }

  if (!isValidNumber(ntu, 0, 3000) || voltageValue === null) return null;
  return {
    sensorVoltage: voltageValue,
    ntuValue: ntu,
    ntuCalibrated: true,
  };
}

export function parseClarityMeasurement(
  value: unknown,
): ClarityMeasurement | null {
  if (value === undefined || value === null) {
    return { clarityPercentage: null };
  }
  if (!isValidNumber(value, 0, 100)) return null;
  return { clarityPercentage: value };
}
