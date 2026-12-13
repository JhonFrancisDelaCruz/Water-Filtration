#pragma once

// Standalone ESP32-S3 local Wi-Fi Access Point.
#define AQUASENSE_AP_SSID "AquaSense-ESP32"
#ifndef AQUASENSE_AP_PASSWORD
  #define AQUASENSE_AP_PASSWORD "AquaSense#Offline26"
#endif

// ESP32-S3 wiring
#define TURBIDITY_ADC_PIN 4
#define OLED_SDA_PIN 8
#define OLED_SCL_PIN 9
#define OLED_I2C_ADDRESS 0x3C

#define RGB_RED_PIN 5
#define RGB_GREEN_PIN 6
#define RGB_BLUE_PIN 7
#define AQUASENSE_RGB_COMMON_ANODE 0

// SEN0189 analog output divider: approximately 15.1 kOhm series and 20 kOhm to GND.
#define TURBIDITY_DIVIDER_MULTIPLIER 1.755f
#define TURBIDITY_V_CLEAR_VOLTS 3.91f

// Provisional project NTU classifications; validate with known reference solutions.
#define TURBIDITY_GOOD_MAX_NTU 100.0f
#define TURBIDITY_WARNING_MAX_NTU 500.0f

// SEN0189 voltage-to-NTU conversion curve. These are estimates until calibrated
// against known NTU reference standards.
#ifndef TURBIDITY_NTU_REFERENCE_CLEAR_VOLTS
  #define TURBIDITY_NTU_REFERENCE_CLEAR_VOLTS 4.20f
#endif
#ifndef TURBIDITY_NTU_MIN_CALIBRATED_VOLTS
  #define TURBIDITY_NTU_MIN_CALIBRATED_VOLTS 2.563f
#endif
#ifndef TURBIDITY_NTU_MAX_VALUE
  #define TURBIDITY_NTU_MAX_VALUE 3000.0f
#endif
#ifndef TURBIDITY_NTU_COEFFICIENT_A
  #define TURBIDITY_NTU_COEFFICIENT_A -1120.4f
#endif
#ifndef TURBIDITY_NTU_COEFFICIENT_B
  #define TURBIDITY_NTU_COEFFICIENT_B 5742.3f
#endif
#ifndef TURBIDITY_NTU_COEFFICIENT_C
  #define TURBIDITY_NTU_COEFFICIENT_C -4352.9f
#endif

#define TURBIDITY_SAMPLE_COUNT 50
#define TURBIDITY_TRIM_COUNT 10
#define TURBIDITY_SAMPLE_INTERVAL_MS 5UL
#define TURBIDITY_MEDIAN_WINDOW_SIZE 3U
#define TURBIDITY_MAX_SPREAD_MV 180
#define TURBIDITY_MAX_STEP_VOLTS 0.18f
#define TURBIDITY_EMA_ALPHA 0.65f
#define TURBIDITY_STABILITY_WINDOWS 2U
#define TURBIDITY_RAIL_LOW_MV 50
#define TURBIDITY_RAIL_HIGH_MV 3200

// Numeric NTU estimates are reported, but the conversion curve is not certified.
#ifndef TURBIDITY_NTU_CALIBRATED
  #define TURBIDITY_NTU_CALIBRATED 0
#endif
#if TURBIDITY_NTU_CALIBRATED != 0 && TURBIDITY_NTU_CALIBRATED != 1
  #error "TURBIDITY_NTU_CALIBRATED must be 0 or 1."
#endif

#if TURBIDITY_SAMPLE_COUNT < 3 || TURBIDITY_SAMPLE_COUNT > 255 || \
    TURBIDITY_TRIM_COUNT * 2 >= TURBIDITY_SAMPLE_COUNT
#error "Turbidity sample/trim configuration is invalid."
#endif

#if TURBIDITY_MEDIAN_WINDOW_SIZE != 3
#error "The turbidity median filter currently requires a three-sample window."
#endif
