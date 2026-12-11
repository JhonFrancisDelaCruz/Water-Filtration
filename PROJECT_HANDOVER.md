# AquaSense Project Handover

Last updated: 2026-12-08

## Current-state notice

The dated notes below are historical and do not describe the current checkout in several places. The current repository checkout is `main` at `4ed582d`; the configured Supabase database connection was unavailable during the current audit, so no remote schema or migration-history claims are independently verified. No production migration, Edge Function deployment, firmware flash, or data cleanup was performed. Use the source tree and `AQUASENSE_SETUP.md` for current behavior; NTU reporting is disabled until known-reference calibration is validated.

## Recovery snapshot

A non-destructive source snapshot and tracked Git patch backup are stored in:

`C:\Users\user\.copilot\session-state\e5e71c21-33a2-41ac-acbf-d4e3151b394c\files\recovery-backup-20261208`

No destructive Git command was run. No Supabase migration or Edge Function was deployed.
No ESP32 firmware was flashed or physical device modified.

## Repository state

- Branch: `main`
- HEAD: `bf09320 Continue AquaSense multi-device implementation`
- There are many modified tracked files, one deletion, and numerous untracked files.
- `front-end/src/components/SensorModePanel.js` is deleted.
- Untracked root entries with SQL-column-like names are 0-byte files and must be classified before cleanup.
- Migration files `202612080001_device_total_cycles.sql` and
  `202612090001_device_total_cycles_write.sql` are untracked.
- The migration draft `202612060004_personal_owner_device_setup.sql` contains
  hard-coded IDs and is not approved for deployment.

## Architecture

- Frontend: Expo 58, React Native 0.88, React 19.3, JavaScript and TypeScript
- Auth/database: Supabase Auth, PostgreSQL, Realtime, and Edge Functions
- Connectivity: BLE for discovery/provisioning/admin commands; EMQX MQTT for
  device-scoped physical sensor transmission
- Hardware: ESP32-S3 N16R8, SEN0189 analog turbidity sensor, OLED, and RGB LED
- Storage: AsyncStorage offline queues and SecureStore auth/session storage
- Filtration cycles are manual; no pump or automatic cycle behavior is assumed
- Sensor values are raw relative ADC readings. NTU and drinking-water safety
  claims are not established.

## Implemented areas

- Supabase viewer/admin/owner assignment model
- Device-scoped auth and app navigation
- BLE provisioning, read-only monitoring, and signed Admin authorization
- Offline readings, cycles, alerts, and queued synchronization
- MQTT/WebSocket Realtime device scoping and duplicate-reading protection
- Manual filtration-cycle start/complete handling
- ADC calibration capture and relative Clear/Moderate/Cloudy classification
- Filtration recommendation safeguards requiring validated calibration and target
- ESP32 analog sampling, queueing, MQTT publishing, BLE protocol, and Admin policy

## Validation snapshot

Passed:

- 22 Deno tests in `src/services` passed.
- 6 MQTT validation tests passed.
- `npx tsc --noEmit` passes.
- `git diff --check` passes after removing the trailing blank line.
- Monitoring UI redesign uses only the existing live/active reading and
  device-scoped calibration service. It adds no database or payload changes.

Blocked or failing:

- The initial `npx tsc --noEmit` failures in `src/app/index.tsx` were fixed with
  explicit JavaScript context types and nullability narrowing.
- Direct ESLint reports 41 errors and 9 warnings across source files.
- Expo lint/Doctor are blocked by a sandbox EPERM while writing
  `C:\Users\user\.expo\state.json`.
- The full Supabase Deno test group is blocked by unavailable JSR/network access.
- Android Gradle build is blocked by inability to create
  `C:\Users\user\.gradle\notifications\9.7.1`.
- Arduino CLI compile is blocked by missing ESP32 platform/index data and network
  access in the current environment.

## Current priorities

1. Fix the TypeScript inference and React Compiler issues surgically.
2. Resolve the direct ESLint errors while preserving working implementations.
3. Investigate local Android and Arduino toolchain/cache configuration.
4. Review migration 080/090 dependency, constraint, privilege, and RLS behavior.
5. Run frontend, service, Android, and firmware tests after each significant phase.

## Monitoring UI update

Modified:

- `front-end/src/screens/MonitorScreen.js`
- `front-end/src/services/sensorCalibrationMath.js`
- `front-end/src/services/sensorCalibrationMath_test.ts`

The redesigned main card shows relative clarity percentage, relative status,
calibration status, and reference labels. A separate card shows the synchronized
raw processed ADC and connection state. Missing or invalid calibration shows
`--` rather than a calculated percentage. No ESP32, MQTT, Supabase, offline queue,
or database schema changes were made.

## Hard restrictions

- Do not use `git reset --hard` or `git clean`.
- Do not delete or overwrite uncommitted work.
- Do not deploy migrations or Edge Functions.
- Do not modify production database records.
- Do not flash or modify the physical ESP32.
- Do not expose or regenerate credentials, signing keys, or secrets.

## Secure device access request implementation

Local implementation added:

- Migration: `front-end/supabase/migrations/202612100001_device_access_requests.sql`
- SQL test: `front-end/supabase/tests/device_access_requests.sql`
- Edge Functions:
  - `submit-device-access-request`
  - `list-device-access-requests`
  - `manage-device-access-request`
- Shared helper/test:
  - `_shared/accessRequestAuthorization.ts`
  - `_shared/accessRequestAuthorization_test.ts`
- Frontend service: `front-end/src/services/accessRequests.js`
- UI: Discover/Request/Pending flows in Device Onboarding; Owner inbox,
  approve/reject, member list/removal in Settings
- Auth: optional display name added to Supabase sign-up metadata

Security behavior:

- Pending requests grant no membership.
- Duplicate pending requests use a unique partial database index.
- Only the Owner can approve or reject.
- Approval is a single server-side RPC transaction.
- Requester cannot choose Owner/Admin/Viewer or self-review.
- Cancel is restricted to the matching requester.
- Existing one-Owner constraints and multiple-Admin limits remain in force.
- No push notifications were added.

Verification:

- TypeScript passed.
- Full source ESLint passed.
- 23 frontend Deno tests passed.
- 18 selected Edge authorization tests passed.
- New access-request helper tests passed.
- New Edge Function files passed `deno check`.
- `git diff --check` passed.
- SQL tests are written but could not be executed locally because PostgreSQL/psql
  is unavailable and Supabase CLI telemetry was blocked by the sandbox.

## Minimal monitoring and cycle UI

Local UI update:

- Monitoring uses a compact header with cloud/device mode and separate BLE controls.
- Raw ADC and reading trend use two equal compact cards.
- The existing `TurbidityChart` component and graph data flow remain unchanged.
- Monitoring no longer duplicates Device Status information; that belongs in Settings.
- Water condition and latest sensor timestamp use compact side-by-side cards.
- Filtration cycles use separate Ready and In Progress layouts.
- Ready layout shows completed cycles, estimated additional cycles, and Start Cycle.
- Active layout shows current cycle number, estimated progress, and Complete Cycle.

No database, Edge Function, MQTT, firmware, or production data changes were made
for this UI update.

## Settings and About UI

Local UI update:

- Settings is organized into compact grouped DEVICE, SENSOR, MANAGEMENT,
  PREFERENCES, ACCOUNT, and ABOUT sections with light/dark theme colors.
- Existing device status details, BLE connect/disconnect, authorized Wi-Fi
  provisioning, calibration, access requests/member actions, notification
  preferences, appearance selection, account sign-in/out, and navigation remain
  connected to their existing services and routes.
- Device Online/Offline uses the existing cloud/device-online state; Bluetooth
  status is displayed separately.
- Sensor Adjustment is explicitly unavailable because the current firmware
  exposes no user-configurable ADC adjustment controls.
- About uses Expo runtime version/build metadata and verified project features.
  Unconfirmed team and acknowledgment placeholders are not shown as real data.

Verification:

- TypeScript check passed.
- ESLint passed for `SettingsScreen.js` and `AboutScreen.js`.
- `git diff --check` passed for the changed screens.
- Android visual verification was unavailable because the ADB server failed to
  start in this environment.

No backend, production data, or firmware changes were made for this UI update.
