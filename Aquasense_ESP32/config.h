#pragma once

// ESP32-S3 offline Wi-Fi Access Point. Change the password before deployment.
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

// This board has one analog turbidity output connected to GPIO4.
// Local-only firmware uses the ESP32 Wi-Fi Access Point and HTTP API.
// No Bluetooth or MQTT configuration is required.

#if TURBIDITY_SAMPLE_COUNT < 3 || TURBIDITY_SAMPLE_COUNT > 255 || \
    TURBIDITY_TRIM_COUNT * 2 >= TURBIDITY_SAMPLE_COUNT
#error "Turbidity sample/trim configuration is invalid."
#endif

#if TURBIDITY_MEDIAN_WINDOW_SIZE != 3
#error "The turbidity median filter currently requires a three-sample window."
#endif
