#pragma once

#include <math.h>

constexpr float AQUASENSE_NTU_REFERENCE_CLEAR_VOLTS = 4.20f;
// Quadratic vertex is at ~2.563V (~3004.7 NTU); clamping here prevents a slight downward dip below 2.56V
constexpr float AQUASENSE_NTU_MIN_CALIBRATED_VOLTS = 2.563f;
constexpr float AQUASENSE_NTU_MIN_CLEAN_WATER_CALIBRATION_VOLTS = 3.5f;
constexpr float AQUASENSE_NTU_MAX_VALUE = 3000.0f;
constexpr float AQUASENSE_SENSOR_MAX_OUTPUT_VOLTS = 5.00f;

inline bool isValidCleanWaterVoltage(float cleanWaterVoltage) {
  return isfinite(cleanWaterVoltage)
    && cleanWaterVoltage >= AQUASENSE_NTU_MIN_CLEAN_WATER_CALIBRATION_VOLTS
    && cleanWaterVoltage <= AQUASENSE_SENSOR_MAX_OUTPUT_VOLTS;
}

inline float calculateNTU(float measuredVolt, float cleanWaterVoltage) {
  if (!isfinite(measuredVolt)
      || measuredVolt < 0.0f
      || measuredVolt > AQUASENSE_SENSOR_MAX_OUTPUT_VOLTS
      || !isValidCleanWaterVoltage(cleanWaterVoltage)) {
    return NAN;
  }

  const float calibratedVolt =
    measuredVolt + (AQUASENSE_NTU_REFERENCE_CLEAR_VOLTS - cleanWaterVoltage);

  if (calibratedVolt <= AQUASENSE_NTU_MIN_CALIBRATED_VOLTS) {
    return AQUASENSE_NTU_MAX_VALUE;
  }
  if (calibratedVolt >= AQUASENSE_NTU_REFERENCE_CLEAR_VOLTS) {
    return 0.0f;
  }

  float ntu = -1120.4f * calibratedVolt * calibratedVolt
    + 5742.3f * calibratedVolt
    - 4352.9f;

  if (ntu > AQUASENSE_NTU_MAX_VALUE) return AQUASENSE_NTU_MAX_VALUE;
  return ntu;
}
