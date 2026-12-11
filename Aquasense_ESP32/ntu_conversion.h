#pragma once

#include <math.h>
#include "config.h"

constexpr float AQUASENSE_NTU_REFERENCE_CLEAR_VOLTS = TURBIDITY_NTU_REFERENCE_CLEAR_VOLTS;
// Quadratic vertex is at ~2.563V (~3004.7 NTU); clamping here prevents a slight downward dip below 2.56V
constexpr float AQUASENSE_NTU_MIN_CALIBRATED_VOLTS = TURBIDITY_NTU_MIN_CALIBRATED_VOLTS;
constexpr float AQUASENSE_NTU_MIN_CLEAN_WATER_CALIBRATION_VOLTS = 3.5f;
constexpr float AQUASENSE_NTU_MAX_VALUE = TURBIDITY_NTU_MAX_VALUE;
constexpr float AQUASENSE_SENSOR_MAX_OUTPUT_VOLTS = 5.00f;
constexpr float AQUASENSE_NTU_COEFFICIENT_A = TURBIDITY_NTU_COEFFICIENT_A;
constexpr float AQUASENSE_NTU_COEFFICIENT_B = TURBIDITY_NTU_COEFFICIENT_B;
constexpr float AQUASENSE_NTU_COEFFICIENT_C = TURBIDITY_NTU_COEFFICIENT_C;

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

  float ntu = AQUASENSE_NTU_COEFFICIENT_A * calibratedVolt * calibratedVolt
    + AQUASENSE_NTU_COEFFICIENT_B * calibratedVolt
    + AQUASENSE_NTU_COEFFICIENT_C;

  if (ntu > AQUASENSE_NTU_MAX_VALUE) return AQUASENSE_NTU_MAX_VALUE;
  return ntu;
}
