
import { calculateClarityResult } from './sensorCalibrationMath.js';

export { calculateClarityResult };

export function calculateClarityPercentage(currentAdc, calibration) {
  return calculateClarityResult(currentAdc, calibration).percentage;
}

export function getClarityProgressWidth(containerWidth, percentage) {
  const width = Number(containerWidth);

  if (
    !Number.isFinite(width) ||
    width <= 0 ||
    percentage === null ||
    percentage === undefined ||
    percentage === ''
  ) {
    return 0;
  }

  const value = Number(percentage);

  if (!Number.isFinite(value)) return 0;

  return width * Math.max(0, Math.min(100, value)) / 100;
}
