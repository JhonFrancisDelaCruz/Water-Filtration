// AquaSense ESP32-S3 — standalone local Wi-Fi Access Point firmware.
// Sensor readings are converted to NTU on the ESP32. No router, internet,
// Supabase, MQTT, Bluetooth, provisioning, or cloud authorization is used.

#include <WiFi.h>
#include <WebServer.h>
#include <Wire.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>
#include <Preferences.h>
#include <math.h>
#include <ctype.h>
#include <stdio.h>
#include <algorithm>
#include <stdint.h>

#include "config.h"
#include "sensor_voltage.h"
#include "ntu_conversion.h"

static constexpr uint8_t SAMPLE_COUNT = TURBIDITY_SAMPLE_COUNT;
static constexpr uint8_t TRIM_COUNT = TURBIDITY_TRIM_COUNT;
static constexpr uint32_t SENSOR_SAMPLE_INTERVAL_MS = 5;
static constexpr uint32_t OLED_REFRESH_MS = 500;

WebServer server(80);
Preferences preferences;
Adafruit_SSD1306 display(128, 64, &Wire, -1);

String deviceId;
String waterStatus = "Uncalibrated";
String cycleState = "idle";
String lastStartOperationId;
String lastEndOperationId;
bool cycleActive = false;
bool sensorValid = false;
bool oledReady = false;
float latestNtu = NAN;
float latestClarityPercentage = NAN;
float filteredSensorVoltage = NAN;
float cleanWaterReferenceVolts = TURBIDITY_V_CLEAR_VOLTS;
float clearNtuThreshold = TURBIDITY_GOOD_MAX_NTU;
float muddyNtuThreshold = TURBIDITY_WARNING_MAX_NTU;
float cycleInitialNtu = NAN;
float cycleFinalNtu = NAN;
uint32_t cycleNumber = 0;
uint32_t cycleStartedEpoch = 0;
uint32_t cycleEndedEpoch = 0;
uint32_t lastOledRefreshMs = 0;

String makeDeviceId() {
  const uint64_t mac = ESP.getEfuseMac();
  char value[37];
  snprintf(value, sizeof(value), "00000000-0000-4000-8000-%012llX",
           static_cast<unsigned long long>(mac & 0xFFFFFFFFFFFFULL));
  return String(value);
}

String classifyNtu(float ntu) {
  if (!isfinite(ntu) || ntu < 0.0f) return "Uncalibrated";
  if (ntu <= clearNtuThreshold) return "Good";
  if (ntu <= muddyNtuThreshold) return "Warning";
  return "Poor";
}

void setRgb(uint8_t red, uint8_t green, uint8_t blue) {
  if (AQUASENSE_RGB_COMMON_ANODE) {
    red = 255 - red;
    green = 255 - green;
    blue = 255 - blue;
  }
  analogWrite(RGB_RED_PIN, red);
  analogWrite(RGB_GREEN_PIN, green);
  analogWrite(RGB_BLUE_PIN, blue);
}

void updateRgb() {
  if (!sensorValid) {
    setRgb(0, 0, 255);
  } else if (waterStatus == "Good") {
    setRgb(0, 255, 0);
  } else if (waterStatus == "Warning") {
    setRgb(255, 160, 0);
  } else {
    setRgb(255, 0, 0);
  }
}

void sampleSensor() {
  int samples[SAMPLE_COUNT];
  for (uint8_t i = 0; i < SAMPLE_COUNT; ++i) {
    samples[i] = analogReadMilliVolts(TURBIDITY_ADC_PIN);
    delay(SENSOR_SAMPLE_INTERVAL_MS);
  }
  std::sort(samples, samples + SAMPLE_COUNT);
  uint32_t total = 0;
  for (uint8_t i = TRIM_COUNT; i < SAMPLE_COUNT - TRIM_COUNT; ++i) {
    total += static_cast<uint32_t>(samples[i]);
  }
  const float averageMillivolts =
    static_cast<float>(total) / static_cast<float>(SAMPLE_COUNT - (TRIM_COUNT * 2));
  const float sensorVoltage = sensorOutputVoltageFromAdcMillivolts(
    averageMillivolts, TURBIDITY_DIVIDER_MULTIPLIER
  );
  filteredSensorVoltage = updateSensorVoltageEma(
    filteredSensorVoltage, sensorVoltage, TURBIDITY_EMA_ALPHA
  );
  latestNtu = calculateNTU(filteredSensorVoltage, cleanWaterReferenceVolts);
  sensorValid = isfinite(latestNtu) && latestNtu >= 0.0f
    && latestNtu <= AQUASENSE_NTU_MAX_VALUE;
  waterStatus = sensorValid ? classifyNtu(latestNtu) : "Uncalibrated";
  latestClarityPercentage = sensorValid
    ? 100.0f * (1.0f - latestNtu / AQUASENSE_NTU_MAX_VALUE)
    : NAN;
  updateRgb();
}

void sendJson(int statusCode, const String& body) {
  server.sendHeader("Access-Control-Allow-Origin", "*");
  server.sendHeader("Cache-Control", "no-store");
  server.send(statusCode, "application/json", body);
}

void saveCycleState() {
  preferences.putBool("cycle_active", cycleActive);
  preferences.putUInt("cycle_number", cycleNumber);
  preferences.putString("cycle_status", cycleState);
  preferences.putFloat("cycle_initial", cycleInitialNtu);
  preferences.putFloat("cycle_final", cycleFinalNtu);
  preferences.putUInt("cycle_started", cycleStartedEpoch);
  preferences.putUInt("cycle_ended", cycleEndedEpoch);
  preferences.putString("cycle_start_op", lastStartOperationId);
  preferences.putString("cycle_end_op", lastEndOperationId);
}

void loadCycleState() {
  cycleActive = preferences.getBool("cycle_active", false);
  cycleNumber = preferences.getUInt("cycle_number", 0);
  cycleState = preferences.getString("cycle_status", "idle");
  cycleInitialNtu = preferences.getFloat("cycle_initial", NAN);
  cycleFinalNtu = preferences.getFloat("cycle_final", NAN);
  cycleStartedEpoch = preferences.getUInt("cycle_started", 0);
  cycleEndedEpoch = preferences.getUInt("cycle_ended", 0);
  lastStartOperationId = preferences.getString("cycle_start_op", "");
  lastEndOperationId = preferences.getString("cycle_end_op", "");
}

bool validOperationId(const String& value) {
  if (value.length() != 36) return false;
  for (uint8_t i = 0; i < value.length(); ++i) {
    const char c = value[i];
    if (i == 8 || i == 13 || i == 18 || i == 23) {
      if (c != '-') return false;
    } else if (!isxdigit(static_cast<unsigned char>(c))) {
      return false;
    }
  }
  return true;
}

void registerHttpRoutes() {
  server.on("/api/v1/device", HTTP_GET, []() {
    String body = "{\"device_id\":\"" + deviceId + "\"";
    body += ",\"name\":\"AquaSense-ESP32\",\"firmware\":\"esp32-s3-local\"";
    body += ",\"ap_ssid\":\"" + String(AQUASENSE_AP_SSID) + "\"";
    body += ",\"ap_ip\":\"" + WiFi.softAPIP().toString() + "\"}";
    sendJson(200, body);
  });

  server.on("/api/v1/status", HTTP_GET, []() {
    String body = "{\"connected\":true,\"sensor_connected\":";
    body += sensorValid ? "true" : "false";
    body += ",\"wifi_ap\":true,\"internet\":false}";
    sendJson(200, body);
  });

  server.on("/api/v1/readings/current", HTTP_GET, []() {
    String body = "{\"device_id\":\"" + deviceId + "\"";
    body += ",\"valid\":" + String(sensorValid ? "true" : "false");
    body += ",\"ntu_value\":";
    body += sensorValid ? String(latestNtu, 2) : "null";
    body += ",\"water_status\":\"" + waterStatus + "\"";
    body += ",\"data_source\":\"physical_sensor\",\"created_at_epoch\":0}";
    sendJson(200, body);
  });

  server.on("/api/v1/sensor/settings", HTTP_GET, []() {
    String body = "{\"device_id\":\"" + deviceId + "\"";
    body += ",\"muddy_ntu\":" + String(muddyNtuThreshold, 2);
    body += ",\"clear_ntu\":" + String(clearNtuThreshold, 2);
    body += ",\"ntu_lower_is_clearer\":true}";
    sendJson(200, body);
  });

  server.on("/api/v1/sensor/settings", HTTP_POST, []() {
    if (!server.hasArg("muddy_ntu") || !server.hasArg("clear_ntu")) {
      sendJson(400, "{\"error\":\"missing_thresholds\"}");
      return;
    }
    const float muddy = server.arg("muddy_ntu").toFloat();
    const float clear = server.arg("clear_ntu").toFloat();
    if (!isfinite(muddy) || !isfinite(clear) || clear < 0.0f
        || muddy > AQUASENSE_NTU_MAX_VALUE || muddy <= clear) {
      sendJson(400, "{\"error\":\"invalid_thresholds\"}");
      return;
    }
    muddyNtuThreshold = muddy;
    clearNtuThreshold = clear;
    preferences.putFloat("muddy_ntu", muddyNtuThreshold);
    preferences.putFloat("clear_ntu", clearNtuThreshold);
    sendJson(200, "{\"success\":true}");
  });

  server.on("/api/v1/cycles", HTTP_GET, []() {
    String body = "{\"device_id\":\"" + deviceId + "\"";
    body += ",\"active\":" + String(cycleActive ? "true" : "false");
    body += ",\"cycle_number\":" + String(cycleNumber);
    body += ",\"status\":\"" + cycleState + "\"";
    body += ",\"initial_ntu\":" + (isfinite(cycleInitialNtu) ? String(cycleInitialNtu, 2) : "null");
    body += ",\"final_ntu\":" + (isfinite(cycleFinalNtu) ? String(cycleFinalNtu, 2) : "null");
    body += ",\"started_at_epoch\":" + String(cycleStartedEpoch);
    body += ",\"completed_at_epoch\":" + String(cycleEndedEpoch);
    body += ",\"start_operation_id\":\"" + lastStartOperationId + "\"";
    body += ",\"end_operation_id\":\"" + lastEndOperationId + "\"}";
    sendJson(200, body);
  });

  server.on("/api/v1/cycles/action", HTTP_POST, []() {
    String action = server.arg("action");
    String operationId = server.arg("operation_id");
    action.trim();
    operationId.trim();
    if (!validOperationId(operationId)
        || (action != "start" && action != "complete" && action != "cancel")) {
      sendJson(400, "{\"error\":\"invalid_cycle_command\"}");
      return;
    }

    if (action == "start") {
      if (operationId == lastStartOperationId) {
        sendJson(200, "{\"success\":true,\"device_id\":\"" + deviceId
          + "\",\"operation_id\":\"" + operationId + "\",\"status\":\"" + cycleState + "\"}");
        return;
      }
      if (cycleActive) {
        sendJson(409, "{\"error\":\"cycle_already_active\"}");
        return;
      }
      ++cycleNumber;
      cycleActive = true;
      cycleState = "in_progress";
      cycleInitialNtu = sensorValid ? latestNtu : NAN;
      cycleFinalNtu = NAN;
      cycleStartedEpoch = 0;
      cycleEndedEpoch = 0;
      lastStartOperationId = operationId;
      lastEndOperationId = "";
    } else {
      const String expected = action == "complete" ? "completed" : "cancelled";
      if (operationId == lastEndOperationId && cycleState == expected) {
        sendJson(200, "{\"success\":true,\"device_id\":\"" + deviceId
          + "\",\"operation_id\":\"" + operationId + "\",\"status\":\"" + cycleState + "\"}");
        return;
      }
      if (!cycleActive) {
        sendJson(409, "{\"error\":\"no_active_cycle\"}");
        return;
      }
      cycleActive = false;
      cycleState = expected;
      cycleFinalNtu = sensorValid ? latestNtu : NAN;
      cycleEndedEpoch = 0;
      lastEndOperationId = operationId;
    }
    saveCycleState();
    String body = "{\"success\":true,\"device_id\":\"" + deviceId + "\"";
    body += ",\"operation_id\":\"" + operationId + "\"";
    body += ",\"active\":" + String(cycleActive ? "true" : "false");
    body += ",\"cycle_number\":" + String(cycleNumber);
    body += ",\"status\":\"" + cycleState + "\"}";
    sendJson(200, body);
  });

  server.onNotFound([]() { sendJson(404, "{\"error\":\"not_found\"}"); });
}

void updateOled() {
  if (!oledReady || millis() - lastOledRefreshMs < OLED_REFRESH_MS) return;
  lastOledRefreshMs = millis();
  display.clearDisplay();
  display.setTextColor(SSD1306_WHITE);
  display.setTextSize(1);
  display.setCursor(0, 0);
  display.println("AquaSense");
  display.setCursor(91, 0);
  display.print("AP ON");
  display.setTextSize(2);
  display.setCursor(0, 17);
  if (sensorValid) {
    display.print(latestNtu, 1);
    display.println(" NTU");
  } else {
    display.println("-- NTU");
  }
  display.setTextSize(1);
  display.setCursor(83, 26);
  display.print("Clarity");
  display.setCursor(83, 39);
  if (isfinite(latestClarityPercentage)) {
    display.printf("%.0f%%", latestClarityPercentage);
  } else {
    display.print("--%");
  }
  display.setCursor(0, 43);
  display.println(waterStatus);
  display.setCursor(0, 55);
  display.print("Cycle: ");
  display.print(cycleActive ? "ACTIVE" : cycleState == "completed" ? "DONE" : cycleState == "cancelled" ? "CANCEL" : "IDLE");
  display.display();
}

void setup() {
  Serial.begin(115200);
  delay(300);
  pinMode(RGB_RED_PIN, OUTPUT);
  pinMode(RGB_GREEN_PIN, OUTPUT);
  pinMode(RGB_BLUE_PIN, OUTPUT);
  setRgb(0, 0, 255);

  preferences.begin("aquasense", false);
  deviceId = preferences.getString("device_id", "");
  if (deviceId.length() != 36) {
    deviceId = makeDeviceId();
    preferences.putString("device_id", deviceId);
  }
  cleanWaterReferenceVolts = preferences.getFloat("clear_water_v", TURBIDITY_V_CLEAR_VOLTS);
  if (!isValidCleanWaterVoltage(cleanWaterReferenceVolts)) {
    cleanWaterReferenceVolts = TURBIDITY_V_CLEAR_VOLTS;
  }
  clearNtuThreshold = preferences.getFloat("clear_ntu", TURBIDITY_GOOD_MAX_NTU);
  muddyNtuThreshold = preferences.getFloat("muddy_ntu", TURBIDITY_WARNING_MAX_NTU);
  if (!isfinite(clearNtuThreshold) || !isfinite(muddyNtuThreshold)
      || clearNtuThreshold < 0.0f || muddyNtuThreshold <= clearNtuThreshold
      || muddyNtuThreshold > AQUASENSE_NTU_MAX_VALUE) {
    clearNtuThreshold = TURBIDITY_GOOD_MAX_NTU;
    muddyNtuThreshold = TURBIDITY_WARNING_MAX_NTU;
  }
  loadCycleState();

  analogReadResolution(12);
  analogSetPinAttenuation(TURBIDITY_ADC_PIN, ADC_11db);
  Wire.begin(OLED_SDA_PIN, OLED_SCL_PIN);
  oledReady = display.begin(SSD1306_SWITCHCAPVCC, OLED_I2C_ADDRESS);
  if (oledReady) {
    display.clearDisplay();
    display.setTextColor(SSD1306_WHITE);
    display.setTextSize(2);
    display.setCursor(0, 20);
    display.println("AquaSense");
    display.display();
  }

  WiFi.mode(WIFI_AP);
  if (!WiFi.softAP(AQUASENSE_AP_SSID, AQUASENSE_AP_PASSWORD)) {
    Serial.println("[AP] Failed to start AquaSense access point.");
  } else {
    Serial.printf("[AP] %s ready at %s\n", AQUASENSE_AP_SSID, WiFi.softAPIP().toString().c_str());
  }
  registerHttpRoutes();
  server.begin();
  Serial.println("[SYSTEM] Local-only mode. No router or internet connection is used.");
}

void loop() {
  sampleSensor();
  server.handleClient();
  updateOled();
  delay(1);
}
