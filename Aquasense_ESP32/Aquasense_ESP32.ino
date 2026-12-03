// AquaSense - ESP32-S3 turbidity monitor -> EMQX Cloud -> Supabase integration
// Sensor values are RAW ADC counts (0-4095), NOT NTU.

#include <WiFi.h>
#include <HTTPClient.h>
#include <WiFiClientSecure.h>
#include <PubSubClient.h>
#include <Wire.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>
#include <time.h>
#include <Preferences.h>
#include <LittleFS.h>
#include <BLE.h>
#include <esp_system.h>

#include "config.h"
#include "secrets.h"
#include "mqtt_secrets.h"  // Local-only credentials and verified EMQX CA; never commit this file.

// Root CA certificate used to verify the Supabase server.
// IMPORTANT: paste your ORIGINAL, unmodified PEM between the markers below.
// (The one in the pasted message had broken line lengths, so it was not copied.)
static const char SUPABASE_ROOT_CA[] PROGMEM = R"EOF(
-----BEGIN CERTIFICATE-----
MIIFazCCA1OgAwIBAgIRAIIQz7DSQONZRGPgu2OCiwAwDQYJKoZIhvcNAQELBQAw
TzELMAkGA1UEBhMCVVMxKTAnBgNVBAoTIEludGVybmV0IFNlY3VyaXR5IFJlc2Vh
cmNoIEdyb3VwMRUwEwYDVQQDEwxJU1JHIFJvb3QgWDEwHhcNMTUwNjA0MTEwNDM4
WhcNMzUwNjA0MTEwNDM4WjBPMQswCQYDVQQGEwJVUzEpMCcGA1UEChMgSW50ZXJu
ZXQgU2VjdXJpdHkgUmVzZWFyY2ggR3JvdXAxFTATBgNVBAMTDElTUkcgUm9vdCBY
MTCCAiIwDQYJKoZIhvcNAQEBBQADggIPADCCAgoCggIBAK3oJHP0FDfzm54rVygc
h77ct984kIxuPOZXoHj3dcKi/vVqbvYATyjb3miGbESTtrFj/RQSa78f0uoxmyF
+0TM8ukj13Xnfs7j/EvEhmkvBioZxaUpmZmyPfjxwv60pIgbz5MDmgK7iS4+3mX
6UA5/TR5d8mUgjU+g4rk8Kb4Mu0UlXjIB0ttov0DiNewNwIRt18jA8+o+u3dpjq
+sWT8KOEUt+zwvo/7V3LvSye0rgTBIlDHCNAymg4VMk7BPZ7hm/ELNKjD+Jo2FR3
qyHB5T0Y3HsLuJvW5iB4YlcNHlsdu87kGJ55tukmi8mxdAQ4Q7e2RCOFvu396j3
x+UCB5iPNgiV5+I3lg02dZ77DnKxHZu8A/lJBdiB3QW0KtZB6awBdpUKD9jf1b0
SHzUvKBds0pjBqAlkd25HN7rOrFleaJ1/ctaJxQZBKT5ZPt0m9STJEadao0xAH0
ahmbWnOlFuhjuefXKnEgV4We0+UXgVCwOPjdAvBbI+e0ocS3MFEvzG6uBQE3xDk
3SzynTnjh8BCNAw1FtxNrQHusEwMFxIt4I7mKZ9YIqioymCzLq9gwQbooMDQaHWB
fEbwrbwqHyGO0aoSCqI3Haadr8faqU9GY/rOPNk3sgrDQoo//fb4hVC1CLQJ13he
f4Y53CIrU7m2Ys6xt0nUW7/vGT1M0NPAgMBAAGjQjBAMA4GA1UdDwEB/wQEAwIB
BjAPBgNVHRMBAf8EBTADAQH/MB0GA1UdDgQWBBR5tFnme7bl5AFzgAiIyBpY9umb
bjANBgkqhkiG9w0BAQsFAAOCAgEAVR9YqbyyqFDQDLHYGmkgJykIrGF1XIpu+IL
laS/V9lZLubhzEFnTIZd+50xx+7LSYK05qAvqFyFWhfFQDlnrzuBZ6brJFe+GnY
+EgPbk6ZGQ3BebYhtF8GaV0nxvwuo77x/Py9auJ/GpsMiu/X1+mvoiBOv/2X/qk
SsisRcOj/KKNFtY2PwByVS5uCbMiogziUwthDyC3+6WVwW6LLv3xLfHTjuCvjHI
InNzktHCgKQ5ORAzI4JMPJ+GslWYHb4phowim57iaztXOoJwTdwJx4nLCgdNbOhd
jsnvzqvHu7UrTkXWStAmzOVyyghqpZXjFaH3pO3JLF+l+/+sKAIuvtd7u+Nxe5AW
0wdeRlN8NwdCjNPElpzVmbUq4JUagEiuTDkHzsxHpFKVK7q4+63SM1N95R1NbdWh
scdCb+ZAJzVcoyi3B43njTOQ5yOf+1CceWxG1bQVs5ZufpsMljq4Ui0/1lvh+wjC
hP4kqKOJ2qxq4RgqsahDYVvTH9w7jXbyLeiNdd8XM2w9U/t7y0Ff/9yi0GE44Za4
rF2LN9d11TPAmRGunUHBcnWEvgJBQl9nJEiU0Zsnvgc/ubhPgXRR4Xq37Z0j4r7g
1SgEEzwxA57demyPxgcYxn/eR44/KJ4EBs+lVDR3veyJm+kXQ99b21/+jh5Xos1An
X5iItreGCc=
-----END CERTIFICATE-----
)EOF";


// ===================== CONFIGURATION =====================

// ---- Pins ----
const int     SENSOR_PIN = TURBIDITY_ADC_PIN;
const int     SDA_PIN    = OLED_SDA_PIN;
const int     SCL_PIN    = OLED_SCL_PIN;
const uint8_t OLED_ADDR  = OLED_I2C_ADDRESS;
const int     RED_PIN    = RGB_RED_PIN;
const int     GREEN_PIN  = RGB_GREEN_PIN;
const int     BLUE_PIN   = RGB_BLUE_PIN;

// Set true if your RGB LED is common-anode (LOW = on)
const bool RGB_COMMON_ANODE = false;

// ---- Sampling ----
const int           NUM_SAMPLES      = 30;   // samples per averaged reading
const int           TRIM_COUNT       = 3;    // lowest/highest samples discarded
const unsigned long SAMPLE_PERIOD_MS = 20;   // time between samples
const int           MAX_SPREAD       = 150;  // above this = "Unstable"
const int           ADC_RAIL_LOW     = 10;   // at/below = sensor probably disconnected
const int           ADC_RAIL_HIGH    = 4085; // at/above = sensor probably disconnected

// ---- Calibration / classification ----
const bool CALIBRATED            = TURBIDITY_CALIBRATED;
const bool ADC_HIGHER_IS_CLEARER = ADC_DIRECTION_HIGHER_CLEARER;
const int  GOOD_LIMIT            = ADC_GOOD_LIMIT;
const int  POOR_LIMIT            = ADC_POOR_LIMIT;
// Higher-is-clearer: adc >= GOOD_LIMIT -> Good, adc >= POOR_LIMIT -> Warning, else Poor
// Lower-is-clearer : adc <= GOOD_LIMIT -> Good, adc <= POOR_LIMIT -> Warning, else Poor

// ---- Timing ----
const unsigned long SEND_INTERVAL_MS   = 5000;   // queue a fresh reading every five seconds
const unsigned long RETRY_DELAY_MS     = 15000;
const unsigned long WIFI_RETRY_MS      = 10000;
const unsigned long OLED_PERIOD_MS     = 500;
const unsigned long PROVISION_TIMEOUT_MS = 45000;
const unsigned long PROVISION_TLS_RETRY_MS = 2500;
const int           HTTP_TIMEOUT_MS    = 5000;

// ===================== STATE =====================

Adafruit_SSD1306 display(128, 64, &Wire, -1);
Preferences prefs;
WiFiClientSecure mqttTls;
PubSubClient mqttClient(mqttTls);
BLECharacteristic bleStatus;
bool bleStatusReady = false;
String pendingSsid, pendingPassword;
volatile bool wifiConfigRequested = false;
String pendingCycleCommand;
volatile bool cycleCommandRequested = false;
bool provisioningActive = false;
unsigned long provisioningStartedMs = 0;
unsigned long lastProvisionTlsCheckMs = 0;
unsigned long nextQueueAttemptMs = 0;
String savedSsid, savedPassword;
bool oledOk = false;
bool storageOk = false;

int  sampleBuf[NUM_SAMPLES];
int  sampleIdx = 0;
unsigned long lastSampleMs = 0;

int         latestAdc    = -1;
int         latestSpread = 0;
bool        latestValid  = false;
const char* invalidWhy   = "Starting";

bool wasConnected = false;
bool timeSyncStarted = false;
unsigned long lastWifiAttemptMs = 0;
unsigned long lastMqttAttemptMs = 0;

bool firstSendDue = true;
unsigned long lastCycleMs = 0;
unsigned long lastSuccessMs = 0;
bool lastSendOk = false;
String cloudMsg = "Waiting";

unsigned long lastOledMs = 0;

// ===================== FUNCTION DECLARATIONS =====================
void connectWiFi();
void startBleProvisioning();
void serviceBleProvisioning();
void serviceCycleCommand();
void notifyBleStatus(const String& message);
void checkWiFiConnection();
void readTurbiditySensor();
void filterSensorReadings();
const char* classifyWaterQuality(int adc);
void updateOLED();
void setRgbColor(uint8_t r, uint8_t g, uint8_t b);
void updateRgbStatus();
void handleSendSchedule();
bool isTimeSynced();
bool getSupabaseHost(char* host, size_t hostSize);
String makeReadingId();
bool enqueueReading();
void syncReadingQueue();

// ===================== SETUP / LOOP =====================

void setup() {
  Serial.begin(115200);
  delay(1000);
  Serial.println("\n=== Aquasense ESP32-S3 starting ===");

  pinMode(RED_PIN, OUTPUT);
  pinMode(GREEN_PIN, OUTPUT);
  pinMode(BLUE_PIN, OUTPUT);
  setRgbColor(0, 0, 255); // Blue on startup

  prefs.begin("aquasense", false);
  savedSsid = prefs.getString("ssid", "");
  savedPassword = prefs.getString("password", "");

  // TEST: a Wi-Fi hardcoded in config.h overrides the BLE-provisioned one (not saved to flash)
  if (strlen(TEST_WIFI_SSID) > 0) {
    savedSsid = TEST_WIFI_SSID;
    savedPassword = TEST_WIFI_PASSWORD;
    Serial.println("[TEST] Using hardcoded test Wi-Fi from config.h");
  }

  // Mount without formatting so a mount problem cannot erase queued readings.
  storageOk = LittleFS.begin(false);
  if (!storageOk) Serial.println("[QUEUE] LittleFS mount failed");
  else if (!LittleFS.exists("/queue")) LittleFS.mkdir("/queue");

  startBleProvisioning();

  analogReadResolution(12);
  analogSetPinAttenuation(SENSOR_PIN, ADC_11db);

  mqttClient.setServer(AQUASENSE_MQTT_HOST, AQUASENSE_MQTT_PORT);
  mqttClient.setKeepAlive(30);
  mqttClient.setSocketTimeout(3);
  mqttClient.setBufferSize(512);
  if (strlen(AQUASENSE_MQTT_CA_CERT) > 0) {
    mqttTls.setCACert(AQUASENSE_MQTT_CA_CERT);
    mqttTls.setTimeout(3);
  }

  Wire.begin(SDA_PIN, SCL_PIN);
  if (display.begin(SSD1306_SWITCHCAPVCC, OLED_ADDR)) {
    oledOk = true;
    display.clearDisplay();
    display.setTextColor(SSD1306_WHITE);
    display.setTextSize(2);
    display.setCursor(0, 20);
    display.println("Aquasense");
    display.display();
  } else {
    Serial.println("[OLED] init failed - continuing without display");
  }

  if (!CALIBRATED) Serial.println("[INFO] Calibration is unset; raw ADC values will be reported as Uncalibrated.");
  if (savedSsid.length()) connectWiFi();
  else Serial.println("[WIFI] Not configured. Open Settings in the app to provision Wi-Fi over BLE.");
}

void loop() {
  readTurbiditySensor();
  checkWiFiConnection();
  serviceBleProvisioning();
  serviceCycleCommand();
  maintainMqttConnection();
  if (mqttClient.connected()) mqttClient.loop();
  handleSendSchedule();
  syncReadingQueue();
  updateOLED();
  updateRgbStatus();
  delay(1);
}

// ===================== WI-FI & BLE (CORE 4.0) =====================

void connectWiFi() {
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.begin(savedSsid.c_str(), savedPassword.c_str());
  lastWifiAttemptMs = millis();
  Serial.println("[WIFI] Connecting to saved network");
}

void checkWiFiConnection() {
  const unsigned long now = millis();
  const bool connected = (WiFi.status() == WL_CONNECTED);

  if (connected && !wasConnected) {
    wasConnected = true;
    Serial.printf("[WIFI] Connected, IP %s\n", WiFi.localIP().toString().c_str());
    if (!timeSyncStarted) {
      configTime(0, 0, "pool.ntp.org", "time.nist.gov");
      timeSyncStarted = true;
      Serial.println("[TIME] NTP sync started");
    }
  } else if (!connected && wasConnected) {
    wasConnected = false;
    Serial.println("[WIFI] Disconnected");
  }

  // Retry in the background (but never while BLE provisioning is mid-attempt)
  if (!connected && !provisioningActive && savedSsid.length() &&
      now - lastWifiAttemptMs >= WIFI_RETRY_MS) {
    Serial.println("[WIFI] Retrying connection");
    WiFi.disconnect(false, false);
    connectWiFi();
  }
}

bool isTimeSynced() {
  return time(nullptr) > 1700000000;  // after Nov 2023 = NTP has set the clock
}

bool getSupabaseHost(char* host, size_t hostSize) {
  const char* scheme = strstr(SUPABASE_FUNCTION_URL, "://");
  if (!scheme || hostSize == 0) return false;

  const char* start = scheme + 3;
  const char* end = strchr(start, '/');
  const size_t length = end ? static_cast<size_t>(end - start) : strlen(start);
  if (length == 0 || length >= hostSize) return false;

  memcpy(host, start, length);
  host[length] = '\0';
  return true;
}

void notifyBleStatus(const String& message) {
  if (!bleStatusReady) return;
  bleStatus.setValue(message.c_str());
  bleStatus.notify();
}

void startBleProvisioning() {
  BTStatus bleInit = BLE.begin(AQUASENSE_BLE_NAME);
  if (!bleInit) {
    Serial.printf("[BLE] Initialization failed: %s\n", bleInit.toString());
    return;
  }

  BLESecurity security = BLE.getSecurity();
  if (!security) {
    Serial.println("[BLE] Security manager unavailable");
    return;
  }
  security.setAuthenticationMode(true, false, true); // bonded LE Secure Connections

  BLEServer server = BLE.createServer();
  if (!server) {
    Serial.println("[BLE] Could not create GATT server");
    return;
  }

  BLEService service = server.createService(AQUASENSE_BLE_SERVICE);
  if (!service) {
    Serial.println("[BLE] Could not create GATT service");
    return;
  }

  BLECharacteristic ssid = service.createCharacteristic(
    AQUASENSE_BLE_SSID_CHAR,
    BLEProperty::Write,
    BLEPermission::WriteEncrypted
  );
  ssid.onWrite([](BLECharacteristic& chr, const BLEConnInfo& conn) {
    pendingSsid = chr.getStringValue().substring(0, 32);
  });

  BLECharacteristic password = service.createCharacteristic(
    AQUASENSE_BLE_PASSWORD_CHAR,
    BLEProperty::Write,
    BLEPermission::WriteEncrypted
  );
  password.onWrite([](BLECharacteristic& chr, const BLEConnInfo& conn) {
    pendingPassword = chr.getStringValue().substring(0, 63);
  });

  BLECharacteristic command = service.createCharacteristic(
    AQUASENSE_BLE_COMMAND_CHAR,
    BLEProperty::Write,
    BLEPermission::WriteEncrypted
  );
  command.onWrite([](BLECharacteristic& chr, const BLEConnInfo& conn) {
    const String value = chr.getStringValue();
    if (value == "CONNECT") wifiConfigRequested = true;
    else if (value.startsWith("CYCLE|") && !cycleCommandRequested) {
      pendingCycleCommand = value;
      cycleCommandRequested = true;
    }
  });

  bleStatus = service.createCharacteristic(
    AQUASENSE_BLE_STATUS_CHAR,
    BLEProperty::Read | BLEProperty::Notify,
    BLEPermission::ReadOpen
  );
  bleStatus.setValue("READY");
  bleStatusReady = true;

  // Core 4.0 BLE registers all services when the server starts.
  if (!server.start()) {
    bleStatusReady = false;
    Serial.println("[BLE] Could not start GATT server");
    return;
  }

  BLEAdvertising advertising = BLE.getAdvertising();
  advertising.addServiceUUID(AQUASENSE_BLE_SERVICE);
  advertising.setScanResponse(true);
  if (!BLE.startAdvertising()) {
    Serial.println("[BLE] Could not start advertising");
    return;
  }

  Serial.printf("[BLE] Advertising as %s for Wi-Fi setup\n", AQUASENSE_BLE_NAME);
}

void serviceBleProvisioning() {
  const unsigned long now = millis();

  // 1) Start a new provisioning attempt
  if (wifiConfigRequested && !provisioningActive) {
    wifiConfigRequested = false;
    if (!pendingSsid.length() || pendingPassword.length() > 63) {
      notifyBleStatus("FAIL:SSID");
      return;
    }
    WiFi.disconnect(false, false);
    WiFi.mode(WIFI_STA);
    WiFi.begin(pendingSsid.c_str(), pendingPassword.c_str());
    provisioningActive = true;
    provisioningStartedMs = now;
    lastProvisionTlsCheckMs = 0;
    notifyBleStatus("CONNECTING");
    Serial.printf("[BLE] Provisioning Wi-Fi: %s\n", pendingSsid.c_str());
    return;
  }

  // 2) Watch the attempt
  if (!provisioningActive) return;

  if (now - provisioningStartedMs > PROVISION_TIMEOUT_MS) {
    WiFi.disconnect(false, false);
    provisioningActive = false;
    pendingPassword = "";
    notifyBleStatus("FAIL:WIFI_OR_INTERNET");
    Serial.println("[BLE] Provisioning failed (timeout)");
    if (savedSsid.length()) connectWiFi();  // fall back to the old network
    return;
  }

  if (WiFi.status() != WL_CONNECTED || !isTimeSynced() ||
      now - lastProvisionTlsCheckMs < PROVISION_TLS_RETRY_MS) return;

  lastProvisionTlsCheckMs = now;
  char supabaseHost[128];
  if (!getSupabaseHost(supabaseHost, sizeof(supabaseHost))) {
    provisioningActive = false;
    pendingPassword = "";
    notifyBleStatus("FAIL:SERVER_CONFIG");
    Serial.println("[BLE] Supabase function URL is invalid");
    if (savedSsid.length()) connectWiFi();
    return;
  }

  WiFiClientSecure tls;
  tls.setCACert(SUPABASE_ROOT_CA);
  tls.setTimeout(5000);
  const bool tlsOk = tls.connect(supabaseHost, 443);
  tls.stop();
  if (!tlsOk) {
    Serial.println("[BLE] Wi-Fi is up, but verified HTTPS is not reachable yet");
  } else {
    savedSsid = pendingSsid;
    savedPassword = pendingPassword;
    prefs.putString("ssid", savedSsid);
    prefs.putString("password", savedPassword);
    pendingPassword = "";            // don't keep the password around in RAM
    provisioningActive = false;
    wasConnected = false;            // lets checkWiFiConnection() start NTP
    notifyBleStatus("OK");
    Serial.println("[BLE] Wi-Fi and verified HTTPS provisioned and saved");
  }
}

void serviceCycleCommand() {
  if (!cycleCommandRequested) return;
  cycleCommandRequested = false;
  if (WiFi.status() != WL_CONNECTED) {
    notifyBleStatus("CYCLE_FAIL|WIFI");
    return;
  }

  const String command = pendingCycleCommand;
  pendingCycleCommand = "";
  const int first = command.indexOf('|');
  const int second = command.indexOf('|', first + 1);
  const int third = command.indexOf('|', second + 1);
  if (first < 0 || second < 0 || third < 0) {
    notifyBleStatus("CYCLE_FAIL|COMMAND");
    return;
  }
  const String action = command.substring(first + 1, second);
  const String cycleId = command.substring(second + 1, third);
  const String operationId = command.substring(third + 1);
  if ((action != "start" && action != "complete" && action != "cancel") || operationId.length() != 36 ||
      (action != "start" && cycleId.length() != 36)) {
    notifyBleStatus("CYCLE_FAIL|COMMAND");
    return;
  }

  WiFiClientSecure client;
  client.setCACert(SUPABASE_ROOT_CA);
  client.setTimeout(HTTP_TIMEOUT_MS / 1000);
  HTTPClient http;
  http.setConnectTimeout(HTTP_TIMEOUT_MS);
  http.setTimeout(HTTP_TIMEOUT_MS);
  String url = SUPABASE_FUNCTION_URL;
  const int lastSlash = url.lastIndexOf('/');
  if (lastSlash < 0) {
    notifyBleStatus("CYCLE_FAIL|URL");
    return;
  }
  url = url.substring(0, lastSlash + 1) + "manage-filtration-cycle";
  if (!http.begin(client, url)) {
    notifyBleStatus("CYCLE_FAIL|NETWORK");
    return;
  }
  http.addHeader("Content-Type", "application/json");
  http.addHeader("apikey", SUPABASE_PUBLISHABLE_KEY);
  http.addHeader("x-device-id", AQUASENSE_DEVICE_ID);
  http.addHeader("x-device-secret", AQUASENSE_DEVICE_SECRET);
  String body = "{\"action\":\"" + action + "\",\"operation_id\":\"" + operationId + "\"";
  if (action != "start") body += ",\"cycle_id\":\"" + cycleId + "\"";
  body += "}";
  const int code = http.POST((uint8_t*)body.c_str(), body.length());
  http.end();
  if (code == 200) {
    notifyBleStatus("CYCLE_OK|" + action);
    Serial.printf("[CYCLE] %s confirmed by server\n", action.c_str());
  } else {
    notifyBleStatus("CYCLE_FAIL|HTTP" + String(code));
    Serial.printf("[CYCLE] Server rejected %s (HTTP %d)\n", action.c_str(), code);
  }
}

// ===================== RGB LED =====================

void setRgbColor(uint8_t r, uint8_t g, uint8_t b) {
  // r/g/b are treated as on/off (0 = off, anything else = on)
  const bool on = !RGB_COMMON_ANODE;
  digitalWrite(RED_PIN,   r ? on : !on);
  digitalWrite(GREEN_PIN, g ? on : !on);
  digitalWrite(BLUE_PIN,  b ? on : !on);
}

void updateRgbStatus() {
  if (!CALIBRATED)               { setRgbColor(255, 0, 255); return; } // purple: calibrate
  if (!latestValid)              { setRgbColor(0, 0, 255);   return; } // blue: invalid/starting
  const char* s = classifyWaterQuality(latestAdc);
  if (!strcmp(s, "Good"))        setRgbColor(0, 255, 0);               // green
  else if (!strcmp(s, "Warning")) setRgbColor(255, 255, 0);            // yellow
  else                           setRgbColor(255, 0, 0);               // red
}

// ===================== SENSOR =====================

void readTurbiditySensor() {
  unsigned long now = millis();
  if (now - lastSampleMs < SAMPLE_PERIOD_MS) return;
  lastSampleMs = now;

  sampleBuf[sampleIdx++] = analogRead(SENSOR_PIN);
  if (sampleIdx >= NUM_SAMPLES) {
    sampleIdx = 0;
    filterSensorReadings();
  }
}

void filterSensorReadings() {
  int sorted[NUM_SAMPLES];
  memcpy(sorted, sampleBuf, sizeof(sorted));

  // insertion sort
  for (int i = 1; i < NUM_SAMPLES; i++) {
    int key = sorted[i];
    int j = i - 1;
    while (j >= 0 && sorted[j] > key) { sorted[j + 1] = sorted[j]; j--; }
    sorted[j + 1] = key;
  }

  // trimmed mean: drop the lowest and highest samples
  long sum = 0;
  int count = 0;
  for (int i = TRIM_COUNT; i < NUM_SAMPLES - TRIM_COUNT; i++) { sum += sorted[i]; count++; }

  latestAdc = (int)(sum / count);
  latestSpread = sorted[NUM_SAMPLES - 1 - TRIM_COUNT] - sorted[TRIM_COUNT];

  if (latestAdc <= ADC_RAIL_LOW || latestAdc >= ADC_RAIL_HIGH) {
    latestValid = false; invalidWhy = "Check sensor";
  } else if (latestSpread > MAX_SPREAD) {
    latestValid = false; invalidWhy = "Unstable";
  } else {
    latestValid = true;  invalidWhy = "OK";
  }

  Serial.printf("[SENSOR] avgADC=%d spread=%d valid=%s (%s) status=%s\n",
                latestAdc, latestSpread, latestValid ? "yes" : "no", invalidWhy,
                latestValid ? classifyWaterQuality(latestAdc) : "n/a");
}

// ===================== CLASSIFICATION =====================

// Returns a calibrated threshold status or explicitly Uncalibrated.
const char* classifyWaterQuality(int adc) {
  if (!CALIBRATED) return "Uncalibrated";
  if (ADC_HIGHER_IS_CLEARER) {
    if (adc >= GOOD_LIMIT) return "Good";
    if (adc >= POOR_LIMIT) return "Warning";
    return "Poor";
  } else {
    if (adc <= GOOD_LIMIT) return "Good";
    if (adc <= POOR_LIMIT) return "Warning";
    return "Poor";
  }
}

// ===================== OLED =====================

void updateOLED() {
  if (!oledOk) return;
  unsigned long now = millis();
  if (now - lastOledMs < OLED_PERIOD_MS) return;
  lastOledMs = now;

  bool wifiOk = (WiFi.status() == WL_CONNECTED);

  display.clearDisplay();
  display.setTextColor(SSD1306_WHITE);

  display.setTextSize(1);
  display.setCursor(0, 0);
  display.print("AQUASENSE");
  display.setCursor(80, 0);
  display.print(wifiOk ? "WiFi OK" : "WiFi --");
  display.drawLine(0, 9, 127, 9, SSD1306_WHITE);

  display.setCursor(0, 13);
  display.print("Turbidity (raw ADC)");

  display.setTextSize(2);
  display.setCursor(0, 23);
  if (latestAdc < 0) display.print("--");
  else display.print(latestAdc);

  display.setTextSize(1);
  display.setCursor(0, 43);
  display.print("Status: ");
  display.print(latestValid ? classifyWaterQuality(latestAdc) : invalidWhy);

  display.setCursor(0, 55);
  if (lastSendOk && lastSuccessMs > 0) {
    display.printf("Cloud: OK %lus ago", (now - lastSuccessMs) / 1000);
  } else {
    display.print("Cloud: ");
    display.print(cloudMsg);
  }
  display.display();
}

// ===================== SUPABASE =====================

void handleSendSchedule() {
  unsigned long now = millis();
  if (firstSendDue || now - lastCycleMs >= SEND_INTERVAL_MS) {
    lastCycleMs = now;
    firstSendDue = false;
    if (!isTimeSynced()) {
      cloudMsg = "Waiting for time";
      lastSendOk = false;
      Serial.println("[MQTT] Waiting for NTP before timestamping a reading");
    } else if (!latestValid) {
      cloudMsg = "Waiting valid";
      lastSendOk = false;
      Serial.println("[QUEUE] Invalid sensor sample skipped");
    } else if (!storageOk) {
      cloudMsg = "Storage error";
      lastSendOk = false;
    } else if (enqueueReading()) {
      cloudMsg = "Queued";
      lastSendOk = false;
      Serial.printf("[QUEUE] Captured %d ADC (%s) for later synchronization\n", latestAdc, classifyWaterQuality(latestAdc));
    } else {
      cloudMsg = "Queue full/error";
      lastSendOk = false;
    }
  }
}

String makeReadingId() {
  uint8_t bytes[16];
  esp_fill_random(bytes, sizeof(bytes));
  bytes[6] = (bytes[6] & 0x0F) | 0x40;
  bytes[8] = (bytes[8] & 0x3F) | 0x80;
  char id[37];
  snprintf(id, sizeof(id), "%02x%02x%02x%02x-%02x%02x-%02x%02x-%02x%02x-%02x%02x%02x%02x%02x%02x",
    bytes[0],bytes[1],bytes[2],bytes[3],bytes[4],bytes[5],bytes[6],bytes[7],bytes[8],bytes[9],bytes[10],bytes[11],bytes[12],bytes[13],bytes[14],bytes[15]);
  return String(id);
}

bool enqueueReading() {
  if (!storageOk) return false;
  File dir = LittleFS.open("/queue");
  if (!dir || !dir.isDirectory()) return false;
  int count = 0;
  File item = dir.openNextFile();
  while (item) { count++; item = dir.openNextFile(); }
  dir.close();
  if (count >= 500) { Serial.println("[QUEUE] Capacity reached (500 readings)"); return false; }

  String id = makeReadingId();
  time_t epoch = time(nullptr);
  struct tm utc;
  gmtime_r(&epoch, &utc);
  char stamp[25];
  strftime(stamp, sizeof(stamp), "%Y-%m-%dT%H:%M:%SZ", &utc);
  String payload = "{\"device\":\"ESP32-S3\",\"device_id\":\"" + String(AQUASENSE_DEVICE_ID) +
    "\",\"reading_id\":\"" + id + "\",\"timestamp\":\"" + String(stamp) +
    "\",\"recorded_at\":\"" + String(stamp) + "\",\"turbidity\":" + String(latestAdc) +
    ",\"raw_adc\":" + String(latestAdc) + ",\"turbidity_value\":" + String(latestAdc) +
    ",\"water_status\":\"" + classifyWaterQuality(latestAdc) + "\"}";
  const uint32_t sequence = prefs.getUInt("sequence", 0) + 1;
  prefs.putUInt("sequence", sequence);
  char path[48];
  snprintf(path, sizeof(path), "/queue/%010lu.json", (unsigned long)sequence);
  File record = LittleFS.open(path, FILE_WRITE);
  if (!record) return false;
  size_t written = record.print(payload);
  record.close();
  return written == payload.length();
}

void syncReadingQueue() {
  if (!storageOk) return;
  const unsigned long now = millis();
  if (now < nextQueueAttemptMs || WiFi.status() != WL_CONNECTED || !isTimeSynced() || !mqttClient.connected()) return;
  File dir = LittleFS.open("/queue");
  if (!dir || !dir.isDirectory()) return;
  String oldest;
  File entry = dir.openNextFile();
  while (entry) {
    String name = String(entry.name());
    if (!name.startsWith("/")) name = "/queue/" + name;
    if (oldest.isEmpty() || name < oldest) oldest = name;
    entry = dir.openNextFile();
  }
  dir.close();
  if (oldest.isEmpty()) return;
  File record = LittleFS.open(oldest, FILE_READ);
  if (!record) { nextQueueAttemptMs = now + RETRY_DELAY_MS; return; }
  String payload = record.readString();
  record.close();
  cloudMsg = "Publishing MQTT";
  updateOLED();
  if (mqttClient.publish(AQUASENSE_MQTT_TOPIC, payload.c_str(), false)) {
    LittleFS.remove(oldest);
    lastSendOk = true;
    lastSuccessMs = millis();
    cloudMsg = "MQTT sent";
    nextQueueAttemptMs = millis() + 250;
    Serial.printf("[MQTT] Published and removed %s\n", oldest.c_str());
  } else {
    lastSendOk = false;
    nextQueueAttemptMs = millis() + RETRY_DELAY_MS;
    Serial.printf("[MQTT] Publish failed; retained %s for retry\n", oldest.c_str());
  }
}

void maintainMqttConnection() {
  if (mqttClient.connected() || WiFi.status() != WL_CONNECTED) return;
  const unsigned long now = millis();
  if (now - lastMqttAttemptMs < AQUASENSE_MQTT_RECONNECT_INTERVAL_MS) return;
  lastMqttAttemptMs = now;
  if (!strlen(AQUASENSE_MQTT_USERNAME) || !strlen(AQUASENSE_MQTT_PASSWORD) ||
      !strstr(AQUASENSE_MQTT_CA_CERT, "BEGIN CERTIFICATE") ||
      strstr(AQUASENSE_MQTT_CA_CERT, "REPLACE WITH")) {
    cloudMsg = "MQTT config missing";
    Serial.println("[MQTT] Configure username, password, and broker CA in mqtt_secrets.h");
    return;
  }
  String clientId = "Aquasense-" + String(AQUASENSE_DEVICE_ID).substring(0, 8);
  Serial.printf("[MQTT] Connecting to %s:%d\n", AQUASENSE_MQTT_HOST, AQUASENSE_MQTT_PORT);
  if (mqttClient.connect(clientId.c_str(), AQUASENSE_MQTT_USERNAME, AQUASENSE_MQTT_PASSWORD)) {
    cloudMsg = "MQTT connected";
    Serial.println("[MQTT] TLS connection established");
  } else {
    cloudMsg = "MQTT reconnecting";
    Serial.printf("[MQTT] Connect failed, state=%d\n", mqttClient.state());
  }
}
