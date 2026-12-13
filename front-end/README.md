# AquaSense Android App

AquaSense connects directly to the ESP32-S3 Wi-Fi Access Point. The app does not use accounts, cloud services, MQTT, BLE, or internet synchronization.

## Connection

- Wi-Fi SSID: `AquaSense-ESP32`
- Wi-Fi password: `AquaSense#Offline26`
- ESP32 local address: `192.168.4.1`
- Android 10 or newer is required for the direct Wi-Fi connection module.

The app automatically connects to the ESP32 and reads NTU through its local HTTP API. Android's INTERNET permission is retained only because Android requires it for HTTP sockets, including the local connection to 192.168.4.1. AquaSense sends no requests to external internet services.

## Local data

Sensor history, alerts, and filtration-cycle history are stored on the phone with AsyncStorage. Filtration-cycle commands are sent directly to the ESP32 over HTTP.

## Sensor readings

The ESP32 converts the SEN0189 analog signal into an NTU estimate. The app uses the received NTU value only. The conversion curve remains provisional until checked against known turbidity reference standards; readings are not a drinking-water safety certification.

## Install and run

Expo Go does not contain the custom native Wi-Fi module. Use a development build or installed APK.

```cmd
npm install
npx expo run:android
```

Build a production APK/AAB with:

```cmd
eas build --platform android --profile production
```

See [the local-only setup guide](../AQUASENSE_SETUP.md) for firmware flashing, API endpoints, hardware wiring, and the physical test checklist.
