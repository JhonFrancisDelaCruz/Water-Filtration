#pragma once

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
// The legacy BLE mode characteristic is retained and reports analog mode.

// Assumes 10 kOhm from sensor AO to GPIO4 and 20 kOhm from GPIO4 to GND.
// This 1.5 ratio yields 3.0 V at 4.5 V AO, but 3.33 V at 5.0 V AO.
// Verify the module's maximum AO and actual resistor values before connecting; attenuation is not protection.
#define TURBIDITY_DIVIDER_RATIO 1.5f
#define TURBIDITY_SAMPLE_COUNT 50
#define TURBIDITY_TRIM_COUNT 10
#define TURBIDITY_SAMPLE_INTERVAL_MS 5UL
#define TURBIDITY_MAX_SPREAD_ADC 200
#define TURBIDITY_RAIL_LOW_MV 50
#define TURBIDITY_RAIL_HIGH_MV 3200
#define TURBIDITY_ADC_RAIL_HIGH_COUNTS 4090

// Keep disabled until thresholds have been measured on the assembled device.
// Raw ADC counts are never treated as NTU. Statuses are indicators, not safety claims.
#define TURBIDITY_CALIBRATED 0
#define TURBIDITY_ADC_HIGHER_IS_CLEARER 1
#define TURBIDITY_GOOD_LIMIT_ADC 0
#define TURBIDITY_POOR_LIMIT_ADC 0

// BLE GATT protocol
#define AQUASENSE_BLE_NAME "Aquasense-ESP32"
#define AQUASENSE_BLE_SERVICE "7a8e0001-4d3b-4c2a-9f61-425541515345"
#define AQUASENSE_BLE_SSID_CHAR "7a8e0002-4d3b-4c2a-9f61-425541515345"
#define AQUASENSE_BLE_PASSWORD_CHAR "7a8e0003-4d3b-4c2a-9f61-425541515345"
#define AQUASENSE_BLE_COMMAND_CHAR "7a8e0004-4d3b-4c2a-9f61-425541515345"
#define AQUASENSE_BLE_STATUS_CHAR "7a8e0005-4d3b-4c2a-9f61-425541515345"
#define AQUASENSE_BLE_TURBIDITY_CHAR "7a8e0006-4d3b-4c2a-9f61-425541515345"
#define AQUASENSE_BLE_CYCLE_CHAR "7a8e0007-4d3b-4c2a-9f61-425541515345"
#define AQUASENSE_BLE_MODE_CHAR "7a8e0008-4d3b-4c2a-9f61-425541515345"
#define AQUASENSE_BLE_ADMIN_CHALLENGE_CHAR "7a8e0009-4d3b-4c2a-9f61-425541515345"
#define AQUASENSE_BLE_ADMIN_AUTH_CHAR "7a8e000a-4d3b-4c2a-9f61-425541515345"

#define BLE_TURBIDITY_NOTIFY_INTERVAL_MS 2000UL

// EMQX
#define AQUASENSE_MQTT_HOST "xcc10f2a.ala.asia-southeast1.emqxsl.com"
#define AQUASENSE_MQTT_PORT 8883
#define AQUASENSE_MQTT_TOPIC "aquasense/turbidity"
#define AQUASENSE_MQTT_PUBLISH_INTERVAL_MS 5000UL
#define AQUASENSE_MQTT_RECONNECT_INTERVAL_MS 10000UL
#define AQUASENSE_MQTT_QUEUE_CAPACITY 2000U

#if TURBIDITY_SAMPLE_COUNT < 3 || TURBIDITY_SAMPLE_COUNT > 255 || \
    TURBIDITY_TRIM_COUNT * 2 >= TURBIDITY_SAMPLE_COUNT
#error "Turbidity sample/trim configuration is invalid."
#endif

#if TURBIDITY_ADC_RAIL_HIGH_COUNTS < 1 || TURBIDITY_ADC_RAIL_HIGH_COUNTS > 4095
#error "ADC rail threshold must be a 12-bit ADC count."
#endif

#if TURBIDITY_CALIBRATED
  #if TURBIDITY_GOOD_LIMIT_ADC < 0 || TURBIDITY_GOOD_LIMIT_ADC > 4095 || \
      TURBIDITY_POOR_LIMIT_ADC < 0 || TURBIDITY_POOR_LIMIT_ADC > 4095
    #error "Calibrated turbidity limits must be 12-bit ADC counts."
  #endif
  #if TURBIDITY_ADC_HIGHER_IS_CLEARER && TURBIDITY_GOOD_LIMIT_ADC <= TURBIDITY_POOR_LIMIT_ADC
    #error "With higher-is-clearer calibration, GOOD limit must exceed POOR limit."
  #endif
  #if !TURBIDITY_ADC_HIGHER_IS_CLEARER && TURBIDITY_GOOD_LIMIT_ADC >= TURBIDITY_POOR_LIMIT_ADC
    #error "With lower-is-clearer calibration, GOOD limit must be below POOR limit."
  #endif
#endif