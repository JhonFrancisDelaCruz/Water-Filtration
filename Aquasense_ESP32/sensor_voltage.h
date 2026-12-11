#pragma once

#include <math.h>
#include <stdint.h>

inline float sensorOutputVoltageFromAdcMillivolts(
  float adcMillivolts,
  float dividerMultiplier
) {
  return adcMillivolts * dividerMultiplier / 1000.0f;
}

inline float updateSensorVoltageEma(
  float previousVoltage,
  float sampleVoltage,
  float alpha
) {
  return isfinite(previousVoltage)
    ? previousVoltage + alpha * (sampleVoltage - previousVoltage)
    : sampleVoltage;
}

inline int medianOfThree(int first, int second, int third) {
  if (first > second) {
    const int temporary = first;
    first = second;
    second = temporary;
  }
  if (second > third) {
    const int temporary = second;
    second = third;
    third = temporary;
  }
  if (first > second) second = first;
  return second;
}

inline uint8_t advanceStableWindowCount(
  uint8_t stableWindowCount,
  int previousAdc,
  int currentAdc,
  int maxStepAdc,
  uint8_t requiredWindows
) {
  if (previousAdc < 0) return 1;
  const int step = currentAdc >= previousAdc
    ? currentAdc - previousAdc
    : previousAdc - currentAdc;
  if (step > maxStepAdc) return 1;
  return stableWindowCount < requiredWindows
    ? stableWindowCount + 1
    : requiredWindows;
}
