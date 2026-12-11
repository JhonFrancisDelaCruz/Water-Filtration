export type NtuMeasurement = {
  ntuValue: number;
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

// Accept the numeric value calculated by firmware. Never recalculate NTU here.
export function parseNtuMeasurement(ntu: unknown): NtuMeasurement | null {
  if (!isValidNumber(ntu, 0, 3000)) return null;
  return { ntuValue: ntu };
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
