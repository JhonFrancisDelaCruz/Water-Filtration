# AquaSense Project Handover

## Current architecture

AquaSense is being converted to a standalone local-only system.

- Mobile app: Expo / React Native
- Device: ESP32-S3 N16R8
- Transport: ESP32 Wi-Fi Access Point + local HTTP API
- Local app persistence: AsyncStorage
- Firmware persistence: ESP32 Preferences
- Measurement: firmware-calculated NTU from the SEN0189 analog sensor

There is no app login, account, device claim, Supabase, MQTT, BLE, cloud sync, or internet update workflow.

## User-facing behavior

- App starts at Monitoring.
- App automatically discovers and connects to the ESP32 AP.
- Monitoring graph and sensor cards use NTU values received from the ESP32.
- History and alerts are stored on the phone.
- Filtration cycles are sent to the ESP32 over local HTTP and saved locally.
- Settings retain the Wi-Fi connection status, sensor information, appearance, and About page.

## ESP32 local network

- SSID: `AquaSense-ESP32`
- Password: `AquaSense#Offline26`
- Default IP: `192.168.4.1`
- API: `/api/v1/device`, `/api/v1/status`, `/api/v1/readings/current`, `/api/v1/cycles`, and `/api/v1/cycles/action`

The firmware generates a stable device UUID from the ESP32 MAC address and stores it in Preferences.

## Sensor and safety notes

The SEN0189 analog signal is used internally by the ESP32 to calculate NTU. The app does not display raw ADC counts or sensor voltage. The current polynomial conversion is provisional and has not been validated with known NTU reference standards. Do not claim drinking-water safety from these readings.

## Build and verification status

Source cleanup is in progress on branch `offline-only-cleanup`. The source changes have not yet been verified by a complete Android build, ESP32-S3 firmware compile, or physical end-to-end test. Do not treat the branch as deployment-ready until those checks pass.
