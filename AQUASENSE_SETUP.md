# AquaSense Local-Only Setup

AquaSense is a standalone Android app and ESP32-S3 system. The phone connects directly to the ESP32 Wi-Fi Access Point. There is no account, router, internet, Supabase, MQTT, or Bluetooth workflow.

## Hardware

- ESP32-S3 N16R8
- DFRobot SEN0189 analog turbidity sensor on GPIO4
- OLED SDA GPIO8 / SCL GPIO9, I2C address 0x3C
- RGB LED R5 / G6 / B7
- Sensor divider: approximately 15 kΩ series and 20 kΩ to GND; firmware multiplier is configured in `Aquasense_ESP32/config.h`

Confirm the physical resistor values and voltage at GPIO4 before powering the board. The ESP32 ADC input must remain within its electrical limits.

## ESP32 Access Point

- SSID: `AquaSense-ESP32`
- Password: `AquaSense#Offline26`
- Default address: `192.168.4.1`
- Local API: HTTP on port 80

The firmware uses AP-only Wi-Fi mode. It does not join a router or use NTP. Cycle timestamps therefore use local phone timestamps when the app records cycle history.

Android's INTERNET permission is retained only because Android requires it for HTTP sockets, including the local connection to 192.168.4.1. AquaSense sends no requests to external internet services.

## Local API

- `GET /api/v1/device` — device ID and AP information
- `GET /api/v1/status` — AP and sensor status
- `GET /api/v1/readings/current` — current firmware-calculated NTU
- `GET /api/v1/cycles` — current ESP32 filtration-cycle state
- `POST /api/v1/cycles/action` — start, complete, or cancel a cycle
- `GET/POST /api/v1/sensor/settings` — local NTU classification thresholds

The ESP32 stores its generated device ID and cycle state in Preferences. The app stores sensor history and alerts on the phone using AsyncStorage.

## Sensor measurement

The ESP32 reads the analog sensor internally, reconstructs sensor voltage using the configured divider multiplier, then converts voltage to NTU using `ntu_conversion.h`. The app receives and displays NTU only; ADC counts and sensor voltage are not app measurements.

The current conversion curve is a project estimate and has not been validated against traceable turbidity standards. NTU values must not be presented as proof that water is safe to drink.

## Android app

Requirements:
- Android 10 or newer
- Development build or installed AquaSense APK; Expo Go does not include the custom Wi-Fi native module.

From `front-end`:

```cmd
npm install
npx expo run:android
```

For an EAS Android build:

```cmd
eas build --platform android --profile production
```

On the phone, open AquaSense and approve Android's Wi-Fi connection prompt. Connect to `AquaSense-ESP32`. The app discovers the ESP32 automatically and opens the monitoring screen.

## Offline behavior

- No login or registration
- No cloud account or remote database
- No internet synchronization or OTA updates
- No MQTT broker
- No Bluetooth transport or provisioning
- Sensor history, alerts, and cycle history remain on the phone
- The ESP32 continues sampling and serving local HTTP readings while connected to the phone

## Validation checklist

1. Flash the firmware and confirm the OLED displays NTU.
2. Confirm the ESP32 advertises `AquaSense-ESP32`.
3. Connect the phone to the AP through the AquaSense app.
4. Confirm the monitoring screen receives physical NTU readings.
5. Confirm history is saved and survives app restart.
6. Start and complete a manual filtration cycle and confirm it appears in history.
7. Disconnect and reconnect the phone, then confirm the ESP32's active cycle state is restored.

The firmware and app changes must still be built and tested on the actual board and phone before deployment.
