# AquaSense setup and deployment runbook

This runbook records the repository-verified setup. Production deployment and migrations have **not** been performed. The current live schema was inspected read-only on 2026-11-28; the migrations still need a reviewed, approved deployment window.

## Hardware requirements before wiring

- Board: ESP32-S3 N16R8. GPIO assignments below are provisional and must be checked against the exact carrier board.
- Sensor: DFRobot Gravity SEN0189 turbidity sensor module. It exposes analog AO and digital DO outputs; its potentiometer adjusts the digital comparator threshold rather than selecting which output is active. The analog output is specified up to 4.5 V. ESP32-S3 GPIO is not 5 V tolerant, so AO needs a properly calculated divider before GPIO4. The firmware's assumed 10 kOhm/20 kOhm divider is 1.5:1: it yields about 3.0 V at 4.5 V AO, but 3.33 V if AO reaches 5.0 V. Verify the exact module's maximum AO and actual resistor values, and provide margin below 3.3 V before connecting. ADC attenuation and rail detection are not overvoltage protection.
- OLED: 0.96-inch I2C display; address 0x3C is provisional. Confirm voltage compatibility, address and wiring.
- RGB: GPIO5/6/7 are provisional. Confirm whether the LED is common-anode or common-cathode and use appropriate current limiting.

Current provisional map in `Aquasense_ESP32/config.h`: sensor ADC GPIO4, OLED SDA GPIO8/SCL GPIO9, RGB red/green/blue GPIO5/6/7. Do not treat this as a verified board wiring diagram.

### Sensor output mode

The SEN0189 provides AO and DO outputs at the same time; the potentiometer sets the DO threshold and is not an analog/digital mode switch. This firmware reads only AO on GPIO4 and reports `mode: "analog"`; it does not pretend that AO is DO or read GPIO4 digitally. The existing BLE mode characteristic remains for compatibility and reports `M|A`; unsupported `MODE|D` requests are rejected. The app never infers digital state from ADC values. Digital monitoring would require wiring DO to a separate, voltage-safe ESP32-S3 input and a documented protocol extension.

The app accepts explicit MQTT `mode` values of `analog`/`A` or `digital`/`D`. Firmware messages include raw `raw_adc`, `mode: "analog"`, estimated `voltage`, `ntu: null`, and a status. NTU remains unavailable until actual calibration data exists. The app's digital dashboard requires an actual `digitalState` (`1` = HIGH/CLEAN, `0` = LOW/DIRTY, `null` = unknown); this firmware does not publish that field.

## Firmware setup and build

Install Arduino CLI and the Espressif Arduino core. This firmware uses the Arduino-ESP32 4.0 BLE API; compile against the pinned core version. From the repository root in PowerShell:

```powershell
arduino-cli core update-index --additional-urls https://espressif.github.io/arduino-esp32/package_esp32_index.json
arduino-cli core install esp32:esp32@4.0.0
arduino-cli lib install "Adafruit GFX Library"
arduino-cli lib install "Adafruit SSD1306"
arduino-cli lib install "PubSubClient"
Copy-Item Aquasense_ESP32/secrets.h.example Aquasense_ESP32/secrets.h
Copy-Item Aquasense_ESP32/mqtt_secrets.h.example Aquasense_ESP32/mqtt_secrets.h
```

Fill the ignored local `Aquasense_ESP32/secrets.h` with the Supabase Function URL, public/publishable anon key, registered device UUID and device secret. Fill `mqtt_secrets.h` (from the checked-in placeholder template) with a dedicated EMQX publisher username/password and the CA certificate downloaded from this EMQX deployment's Overview page. Keep both local files out of source control and logs. The service-role key belongs only in Supabase-managed function secrets; it must never be put in firmware or the Expo app. The tracked device-secret example is now a placeholder; rotate the device secret if the previously tracked value was ever valid, because removing it from the current file does not erase Git history.

BLE Admin authorization also needs `AQUASENSE_ADMIN_CERT_PUBLIC_KEY_HEX` in the ignored local `secrets.h`. Set it to the 128-character hexadecimal P-256 public key (`x || y`) corresponding to the private signing key configured for the `authorize-ble-admin` Edge Function. Do not put the private key in firmware, the app, or source control. If this public key is missing or invalid, Admin BLE writes fail closed.

GPIO4, OLED GPIO8/9, and RGB GPIO5/6/7 remain unchanged. Wi-Fi credentials are provisioned over BLE and stored in Preferences; no test SSID/password is compiled into `config.h`. The sensor voltage still needs to be measured at GPIO4 before powering/flashing the firmware. The configured 1.5 divider compensation assumes a 10 kΩ series resistor and 20 kΩ from GPIO4 to ground; verify the installed values and ratio. Do not flash or operate the analog input until the GPIO4 measurement confirms it stays within ESP32-S3 limits.

The configured FQBN for an ESP32-S3 N16R8 with 16 MB flash, OPI PSRAM and the built-in `huge_app` partition is:

```powershell
$board = 'esp32:esp32:esp32s3:FlashSize=16M,PSRAM=opi,PartitionScheme=huge_app'
arduino-cli compile --fqbn $board Aquasense_ESP32
arduino-cli upload --fqbn $board --port COMx Aquasense_ESP32
arduino-cli monitor --port COMx --config baudrate=115200
```

Replace `COMx` with the actual port. The sketch calls `LittleFS.begin(false)` so a mount failure does not format storage. `Aquasense_ESP32/partitions.csv` exists in the repository, but the FQBN above explicitly selects the core's built-in `huge_app` scheme rather than that CSV; confirm the selected partition has a LittleFS-compatible SPIFFS data partition before flashing. This partition choice does not provide an OTA slot.

Firmware configures 12-bit reads and `ADC_11db`, gathers 50 paired raw-count/millivolt samples at 5 ms intervals, sorts by raw ADC count, drops 10 values at each extreme, and averages the middle 30. The payload's ADC fields are the 12-bit raw count; `voltage` is an estimate based on the configured divider ratio, not a calibrated NTU measurement. `TURBIDITY_CALIBRATED` defaults off, so valid readings report `Uncalibrated`. Rail and 200-count spread checks are provisional fault checks and need physical validation.

The RGB mapping is green/amber/red for configured Good/Warning/Poor, blue for invalid or uncalibrated readings, and cyan while BLE Wi-Fi provisioning is active. Wi-Fi/MQTT/BLE link state is also visible on the OLED, so a link condition does not override the sensor-status LED.

### Calibration

`TURBIDITY_CALIBRATED` is `0`; both `TURBIDITY_GOOD_LIMIT_ADC` and `TURBIDITY_POOR_LIMIT_ADC` are zero. Keep calibration disabled until the actual sensor and safe analog interface are installed and repeated clear-water and cloudy-water ADC measurements are recorded on the assembled board. Determine the ADC direction empirically, then set the two measured limits and `TURBIDITY_ADC_HIGHER_IS_CLEARER` before enabling calibration. The only emitted classifications are `Good`, `Warning`, `Poor`, or `Uncalibrated`, matching app and Edge Function validation. These are turbidity indicators, not drinking-water safety determinations. NTU remains `null` unless a separately validated calibration curve is added.

The BLE service and characteristic UUIDs are centralized in `config.h` and match `front-end/src/services/provisioning.js`. Wi-Fi credentials, clock updates, and filtration-cycle commands require a bonded LE Secure Connections pairing with MITM/passkey protection plus a valid Admin signature. The device displays a newly generated passkey on its OLED during pairing; do not log or reuse it. Admin authorization packets are transferred in MTU-sized chunks. Credentials are never sent back in notifications. `TIME|<epoch>`, `CYCLE|<action>|<cycleId>|<operationId>`, and the `T|...` / `C|...` notification field positions remain unchanged. `ADMIN_CLEAR` is a connection-scoped command that clears that phone's temporary Admin session without interrupting read-only monitoring. Read-only monitoring and `PING` remain available without Admin authorization. While connected, the Expo app sends `PING` every 15 seconds and displays the returned Wi-Fi/MQTT state; BLE readings and cycle payloads are unchanged.

## App setup and checks

Use Node.js/npm compatible with the lockfile and install from `front-end`:

```powershell
Set-Location front-end
npm.cmd ci
Copy-Item .env.example .env
```

Set the Supabase settings and the EMQX WebSocket URL/credentials from `.env.example` in the ignored local `.env`. The EMQX account must be a dedicated read-only subscriber authorized only for `aquasense/turbidity`. `EXPO_PUBLIC_*` values are compiled into the app and can be extracted; never put a publisher password, device secret, or service-role key there. The app opens in read-only Viewer mode without a login. BLE monitoring and locally saved readings/history work without Supabase configuration; cloud reads require a signed-in user assigned to that device. Admin sign-in, device configuration, cycle control, and cloud synchronization require Admin access verified by the `authorize-ble-admin` Edge Function. Native auth sessions are stored with SecureStore. The web build currently uses `sessionStorage`, so its session does not persist after the browser session ends.

```powershell
npm.cmd run lint
npx.cmd tsc --noEmit
npx.cmd expo-doctor
npx.cmd expo run:android
```

BLE provisioning requires a native development build with the Android BLE permissions and native module; Expo Go is not sufficient. Connect the ESP32 and Android device, grant Bluetooth/nearby-device permissions, choose a Wi-Fi network, and confirm provisioning succeeds. The device reports success only after Wi-Fi connects, system time is synchronized, and the configured Supabase host passes TLS verification.

### MQTT and historical storage

The ESP32 publishes readings to `aquasense/turbidity` over MQTT/TLS (`8883`) with a UUIDv4 reading ID, timestamp, raw ADC count, `valid: true`, `mode: "analog"`, `ntu: null`, estimated `voltage`, and an app/backend-compatible status. The app subscribes over secure WebSockets (`8084/mqtt`). The LittleFS queue stores timestamped records and retries them after MQTT reconnects; malformed/incomplete files are moved to `/queue/corrupt` rather than published. Legacy queue records from earlier firmware may be quarantined because their fields do not establish the current validity/mode contract; do not relabel old values as ADC counts because earlier firmware may have stored millivolts. Inspect quarantined records manually if recovery is needed. MQTT QoS is currently 0 in PubSubClient, so a successful publish confirms a broker write, not that the HTTP Action/Edge Function committed the row. The Supabase unique `(device_id, device_reading_id)` key makes retries idempotent, but the EMQX integration should be monitored for downstream delivery failures. MQTT.js is supported by React Native; this application still needs a development build because its BLE provisioning module uses native code.

In the EMQX Serverless console:

1. Create separate device-publisher and app-subscriber MQTT users. Add authorization rules allowing the device user to publish only `aquasense/turbidity` and the app user to subscribe only to that topic. Deny their opposite actions and add a final deny-all rule for all other topic operations. Serverless deployments use built-in authorization; custom external authorization is not supported.
2. Create an HTTP Server data integration connector targeting `https://ljpfhypcsdvodiwuxkmy.supabase.co/functions/v1/receive-mqtt-sensor-data`. Configure header `x-emqx-webhook-secret` with the same high-entropy value stored as the Supabase Function secret `EMQX_WEBHOOK_SECRET`.
3. Create a rule with SQL `SELECT topic, username, payload FROM "aquasense/turbidity"` and add the HTTP action. Send JSON body `{"topic":"${topic}","username":"${username}","payload":${payload}}`. The function accepts only this topic and the configured device MQTT username, verifies the webhook secret, validates the device ID and reading fields, then writes idempotently to Supabase with `data_source = 'physical_sensor'`.
4. After applying the multi-device authorization migration, bind each broker publisher username to its registered device in `aquasense_mqtt_device_bindings` through a trusted administrative session. The MQTT ingestion function checks the publisher username and payload device ID against this server-managed mapping. Keep `EMQX_WEBHOOK_SECRET` and `SUPABASE_SERVICE_ROLE_KEY` only in Supabase-managed secrets. The mobile MQTT username/password are read-only and public-bundle credentials; use the EMQX topic rules to limit their permissions.

### Viewer access, Admin sign-in, and device enrollment

The mobile app does not expose public account registration or an Admin Sign Up flow. Users sign in from Settings using email/password; the app asks `authorize-ble-admin` to verify that the current user has an assignment for the selected device. A `viewer` assignment grants read-only access and an `admin` assignment grants device-scoped administrative actions. An account with no assignment remains unauthorized for cloud data. Password recovery uses Supabase Auth and the `aquasense://auth/callback` redirect; add the exact native and Expo web callback URLs to Supabase's allowed redirect list rather than using a wildcard.

Create user accounts through a trusted process (for example, Supabase's administrative console). Existing device IDs, sensor readings, cycles, alerts, and Admin signing keys remain in place. Apply `202612060001_device_scoped_authorization.sql` after the existing migrations, then apply `202612060002_multi_admin_authorization.sql`. The first replaces all policies on `devices`, `sensor_readings`, `filtration_cycles`, and `alerts` with authenticated assignment-scoped read policies, removes anonymous table/RPC privileges, and leaves app roles with no direct write access. The second promotes the existing registered owner to the immutable Owner role.

Enrollment is restricted to users listed in the server-managed `aquasense_enrollment_operators` table. Add an operator only through a trusted administrative SQL session, after verifying the user:

```sql
insert into public.aquasense_enrollment_operators (user_id)
values ('<verified-user-uuid>'::uuid);
```

Confirm that the UUID belongs to the intended Auth user before running the statement.
The trusted enrollment station calls `enroll-device` with the device UUID, display name, and SHA-256 device-key hash. The raw device secret must be generated and provisioned directly to the ESP32 through a trusted manufacturing/provisioning path; it is not accepted by or returned from the Edge Function. The function derives the enrolling Admin from the verified JWT and server-side operator table, not a client-supplied role or owner. Its QR payload contains only the device UUID; scanning it does not create an assignment or grant Admin access. Each new device receives a unique immutable UUID and an Admin assignment for the verified enrollment operator.

An assigned Admin can grant or revoke `viewer` assignments through `manage-device-access`. This endpoint does not accept a role field and cannot create, replace, or revoke Admin assignments. Only trusted enrollment/administrative operations can assign Admin. Both device assignment and enrollment tables are inaccessible to app roles. Viewers can read assigned devices but cannot call sync or alert-management operations. Offline sync checks the JWT, the Admin assignment for the requested device, and a matching `device_id` on every submitted reading, cycle, and alert before using service-role database RPCs.

The `sync-offline-data` Edge Function requires `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY`; local `supabase functions serve` can use `supabase/functions/.env.example` with the project's anon key and service-role key. Keep the service-role key only in the ignored local Edge environment or Supabase-managed secrets, never in the app or firmware.

### BLE Admin roles and signing-key provisioning

Migration `202612050003_admin_ble_authorization.sql` creates the service-role-only `aquasense_device_access` and `aquasense_admin_signing_keys` tables. Follow it with `202612060002_multi_admin_authorization.sql` to promote each existing device owner to the immutable `owner` role and allow up to 16 active Owner/Admin identities per device. The Owner alone can grant or revoke Admin and Viewer assignments; additional Admins can manage authorized device operations but cannot manage assignments. Viewers remain read-only. App clients cannot read or modify assignment or signing-key tables.

```sql
insert into public.aquasense_mqtt_device_bindings (device_id, mqtt_username)
values ('<device-uuid>'::uuid, '<unique-mqtt-publisher-username>');
```

The MQTT binding is required before ingesting events for that device; the endpoint fails closed when the publisher username and payload device ID do not match. Do not reuse one publisher username across devices. The signing-key registration endpoint issues a device-bound certificate only after it verifies the caller's Supabase JWT, active Owner/Admin assignment, and registered hardware-backed app public key. Each Admin identity has its own device-specific signing key. The `EXPO_PUBLIC_AQUASENSE_DEVICE_ID` build setting and existing ESP32 environment are still single-device configuration; multi-device selection/provisioning UI and firmware provisioning are a later phase. Policy V1 remains in use for zero or one registered Admin key; policy V2 is required when a device has multiple registered Owner/Admin keys. Upgrade the ESP32 and app together before enrolling additional Admin keys on a device.

Generate a P-256 signing key pair in a trusted local environment. Keep the PKCS#8 PEM private key outside source control and set it as the Supabase Edge Function secret `AQUASENSE_ADMIN_CERT_SIGNING_PRIVATE_KEY`; configure the corresponding 64-byte raw public coordinates (`x || y`, no `0x04` prefix, 128 hex characters) in the ignored firmware `secrets.h` as `AQUASENSE_ADMIN_CERT_PUBLIC_KEY_HEX`. Never place the private key in the app, firmware, or a checked-in file. A missing/mismatched key prevents certificate issuance or verification. The phone's per-user Admin signing key is generated in Android Keystore or iOS Secure Enclave; only its public key is registered with Supabase.

The app caches a signed device certificate for offline control. Certificates are valid for at most 24 hours; the ESP32 accepts Admin operations only while a fresh server-signed time/policy proof establishes a maximum 12-hour offline lease. The lease is based on the ESP32 monotonic timer, not the phone clock. After an ESP32 reboot, Admin control remains disabled until new signed proofs are received; without a battery-backed trusted RTC, offline Admin control cannot resume immediately after power loss. Role/key revocation is enforced when the ESP32 receives a fresh signed policy. While the ESP32 has no internet and has not received that update, revocation cannot be immediate, but the previously trusted lease expires within 12 hours. The app returns to Viewer mode when the server confirms the Admin session is invalid; during a network outage, a previously issued signed certificate can be offered to the ESP32, which independently enforces its policy and lease. Firmware and app must be upgraded together because the app uses the Admin challenge/auth characteristics. No migration has been applied, Edge Function deployed, key generated, or hardware flashed as part of this repository work.

Manual filtration-cycle changes require a nearby ESP32 BLE connection. The app sends an encrypted GATT command; the ESP32 calls `manage-filtration-cycle` over verified HTTPS with its device ID and device secret. That Edge Function verifies the device-secret hash and calls database functions that are executable only by `service_role`. Operation UUIDs make retries idempotent. The app never sends or stores the device secret or service-role key.

No production migrations or Edge Functions are applied by these setup steps. Review every pending migration, especially the new device-scoped RLS migration, against the live schema before applying it. The live schema could not be queried from this workspace; migration deployment is blocked until an authorized read-only schema/policy/grant preflight confirms the assumed base columns and any existing cross-device cycle references. Apply migrations in a controlled window, then deploy the Edge Functions and configure per-device MQTT bindings.

Rollback must be coordinated with function versions. The migration preserves table data and does not change existing device IDs; reverting the policies to anonymous access would restore an unsafe public surface. A rollback should first stop new function deployments, restore only reviewed prior grants/policies, and retain device assignments, signing keys, bindings, and enrollment records until a separate reviewed data-retention decision. No migration or function has been deployed by this work.

Prepare managed Edge Function secrets locally without putting values in command history:

```powershell
Copy-Item supabase/.env.production.example supabase/.env.production
# Edit supabase/.env.production locally; keep the copied file ignored.
supabase secrets set --env-file supabase/.env.production --project-ref ljpfhypcsdvodiwuxkmy
```

After explicit production approval and successful migration review:

```powershell
supabase db push --remote
supabase functions deploy receive-mqtt-sensor-data --project-ref ljpfhypcsdvodiwuxkmy
supabase functions deploy manage-filtration-cycle --project-ref ljpfhypcsdvodiwuxkmy
supabase functions deploy sync-offline-data --project-ref ljpfhypcsdvodiwuxkmy
supabase functions deploy authorize-ble-admin --project-ref ljpfhypcsdvodiwuxkmy
```

Before deploying `authorize-ble-admin`, configure the matching P-256 PKCS#8 private signing key as `AQUASENSE_ADMIN_CERT_SIGNING_PRIVATE_KEY` in the managed Edge Function secrets. Keep its public `x || y` point in the local firmware `secrets.h`; the function remains JWT-verified (`verify_jwt = true`).

For an Android store build, configure EAS once and build with the repository's chosen production profile:

```powershell
npx.cmd eas-cli@latest build:configure
npx.cmd eas-cli@latest build --platform android --profile production
```

Review `eas.json`, application identifiers, signing credentials, permissions and environment variables before starting a release build. No app has been built or published as part of this review.

## Supabase schema and function

The function uses device id + SHA-256 of the device secret for authentication, validates UUIDv4 reading ids and ADC/status fields, and uses `(device_id, device_reading_id)` for retry idempotency. The migration adds this key to readings and alerts while preserving generated bigint row IDs. The migration must be applied before deploying this function version, or writes referencing its new columns will fail.

The linked production schema was queried read-only. It currently has the `devices`, `sensor_readings`, and `alerts` columns the code expects, but has no `device_reading_id` columns or idempotency indexes. Its existing anon read policies on readings and alerts use `USING true`; the RLS migration is still pending. The Supabase migrations tracking table was not present. The CLI dry run lists both local migrations as pending. Do not apply migrations until the output is reviewed against a fresh live preflight and a production change window.

From `front-end`, authenticate the Supabase CLI against the intended project, then run the read-only preflight and dry run:

```powershell
supabase link --project-ref ljpfhypcsdvodiwuxkmy
supabase db query --file supabase/preflight.sql --read-only --remote
supabase db push --dry-run --remote
```

Review the displayed columns, policies, indexes, target project and every pending migration name. If the live schema has changed, stop and reconcile migrations before proceeding. **Do not run the following commands until that review and production approval are complete.** The safe sequence is:

```powershell
supabase db push --remote
supabase functions deploy receive-sensor-data --project-ref ljpfhypcsdvodiwuxkmy
```

Set `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` as managed Edge Function secrets (never in the repository, frontend `.env`, firmware, or command history). Confirm the function's `verify_jwt = false` setting remains intentional because device authentication uses the device headers. Function deployment and migrations were not performed during this repository work.

### Device-secret rotation

If the secret may have been exposed, generate a new random secret locally, update the ignored firmware `secrets.h`, calculate its lowercase SHA-256 digest locally, then update only `devices.device_key_hash` for that device through an authorized Supabase SQL session. Coordinate the database hash update with reflashing the device so they use the same secret. Never print, paste, commit, or log the raw secret. Verify only that the device can authenticate after rotation. The read-only review checked that the production hash has the expected 64-character lowercase hex shape; it did not compare it with the local secret.

## Physical integration checks

After wiring has been independently verified, test the sensor voltage at the ESP32 ADC input before connecting it. Confirm it remains within the ESP32-S3 electrical limits through sensor power-up and all operating conditions. Then verify the OLED address/display, RGB polarity/current limiting, ADC stability, Wi-Fi provisioning and HTTPS upload. Use actual measured readings only. Confirm that retrying one captured reading id does not create a second row, that a new id does, and that warning/poor transitions create at most one alert per reading. Check live monitoring, history and alert rendering in the native app.

History fetches the selected period in 1000-row pages for full-period statistics and a sampled trend; the table displays at most the latest 500 rows to keep the screen responsive. The mobile live subscription requires `sensor_readings` to be included in `supabase_realtime`; the pending RLS migration adds it when absent. Physical hardware and production access are required for the electrical, calibration, end-to-end BLE/TLS, and post-migration validation steps.
