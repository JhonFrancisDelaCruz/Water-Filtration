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

inline float clarityPercentageFromAdc(
  int adc,
  int clearReferenceAdc,
  int cloudyReferenceAdc
) {
  if (adc < 0 || adc > 4095 || clearReferenceAdc == cloudyReferenceAdc) {
    return NAN;
  }
  const float normalized = static_cast<float>(adc - cloudyReferenceAdc)
    / static_cast<float>(clearReferenceAdc - cloudyReferenceAdc);
  if (normalized <= 0.0f) return 0.0f;
  if (normalized >= 1.0f) return 100.0f;
  return normalized * 100.0f;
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
