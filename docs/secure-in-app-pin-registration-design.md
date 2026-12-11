# AquaSense In-App PIN Registration Design Proposal

## Status and scope

This is a proposal for a future registration phase. It does not implement an
application PIN, add a BLE characteristic, change an Edge Function, modify a
database, or alter the current BLE security configuration.

The current app keeps the ESP32 display-only BLE passkey and the Android
system-managed secure pairing prompt. The app PIN described here would be a
separate, future application-layer proof. It must not be presented as an
Android Bluetooth passkey.

## Security goals

- The ESP32, not JavaScript, generates a one-time six-digit PIN and its
  expiration deadline.
- The user reads the PIN from the physical ESP32 OLED and enters it in AquaSense.
- The PIN is never transmitted as plaintext, logged, or treated as ownership
  proof by itself.
- A PIN session is short-lived, single-use, rate-limited, and invalidated by
  expiration, regeneration, disconnection, or reboot.
- A successful local proof is bound to the exact device identity and a fresh
  challenge. The authenticated Supabase claim remains mandatory and atomic.
- QR data identifies a device only. It never authorizes or transfers ownership.
- Existing RLS, Owner-only rules, and the one-Owner-per-device constraint remain
  unchanged.

## Approaches considered

| Approach | Benefits | Trade-offs |
| --- | --- | --- |
| Existing Bluetooth LE Secure Connections passkey entry | Uses the BLE security manager and phone's trusted system prompt; already implemented with display-only passkeys and authenticated/encrypted GATT. | Does not provide the requested in-app PIN experience and the prompt is platform-managed. Keep it as the current supported flow until an alternative passes review. |
| Application-layer PAKE, such as SPAKE2 | Allows a user-entered short PIN to establish a shared session key without sending the PIN over GATT. Can bind the exchange to a fresh device nonce and identity. | Requires a vetted, compatible implementation on both React Native and ESP32, careful transcript binding, resource testing, and strict online-attempt limits. SPAKE2 is published as an Informational RFC, not an Internet Standards Track protocol; it needs independent cryptographic review before adoption. |
| Bluetooth LE Secure Connections Out-of-Band (OOB) | Can authenticate pairing using secret, high-entropy data transferred by a separate trusted channel, avoiding a human-memorable PIN. | A public, static QR label is not an OOB secret. A safe OOB flow needs a protected, per-device secret and a secure delivery/lifecycle design (for example, a fresh display or NFC exchange). This is a different UX from manually typing six digits. |

### Direction for review

If manual PIN entry remains a requirement, evaluate a PAKE first. Do not send
the digits in a GATT write and compare them as a normal password. Keep the
existing BLE passkey flow as the fallback until the PAKE path is proven on the
actual ESP32-S3 and Android builds.

There is a separate architecture decision if the future goal is to remove the
Android pairing prompt: determine whether the device can maintain an encrypted
BLE transport while the PAKE supplies application-level authentication. No
security-manager downgrade, unauthenticated protected-characteristic access,
or plaintext PIN exchange is acceptable as a shortcut.

## Proposed protocol outline

1. **Preconditions:** Require a signed-in, email-verified account and obtain the
   authenticated Supabase session. Connect to the advertised AquaSense device,
   verify its reported identity, and establish the approved BLE transport
   security before accessing registration characteristics.
2. **Start session:** The app sends a start request. The ESP32 generates a fresh
   cryptographic session identifier, nonce, six-digit PIN, and monotonic
   expiration deadline. The ESP32 displays the digits and expiration on its
   OLED. The app never generates or auto-fills a PIN.
3. **Manual entry:** The app accepts user input only. It sends a PAKE message
   bound to the session identifier, nonce, protocol version, and verified
   device identity. It must not send the raw PIN.
4. **Device verification:** The ESP32 verifies the PAKE and returns a
   transcript-bound proof. The app rejects mismatched identities, stale
   sessions, replays, and incomplete exchanges. A successful session is
   single-use.
5. **Server ownership claim:** Only after local proof succeeds, the app submits
   the existing authenticated device-claim request. The server verifies the
   challenge and atomically enforces that the device has no other Owner. The
   mobile app never receives or embeds a service-role key.
6. **Completion:** On success, the app loads the real assigned device and
   navigates to Monitor. It must not fabricate sensor data or claim that a
   turbidity reading establishes drinking-water safety.

The final message format, key derivation, curve/group, transcript encoding,
identity key provisioning, and characteristic permissions require approval
after library and hardware evaluation. They are intentionally not specified as
an implementable wire protocol in this proposal.

## Expiration, attempts, and regeneration

The ESP32 is authoritative for session validity. A JavaScript timer is display
only. The firmware must reject an expired session even if the app countdown is
wrong or the phone clock changes.

Proposed starting policy for product and hardware testing (not yet approved):

- At most five incorrect PAKE attempts in one session, followed by a
  device-enforced cooldown.
- At least a 30-second cooldown between regeneration requests.
- At most three regenerations in a rolling ten-minute window.
- Repeated failures trigger an increasing device-side backoff that survives
  reconnects and cannot be bypassed by restarting the app.

Tune these values only after usability, lockout-recovery, and physical-device
tests. Keep attempt counters and cooldown state on the ESP32; use persistence
that does not cause a flash write for every failed attempt. The app hides
regeneration while a session is valid, disables submit after expiry, clears the
old input on a new session, and prevents overlapping requests.

On regeneration, the ESP32 invalidates the previous PIN and transcript before
creating the next session. On disconnect or reboot, erase session secrets and
require a new session. Any reconnect must verify the same device identity
before continuing.

## Threats and required mitigations

| Threat | Required mitigation |
| --- | --- |
| Passive BLE observer learns the PIN | PAKE exchange only; never send PIN bytes or log protocol secrets. |
| Online guessing of a six-digit PIN | Device-enforced per-session attempt cap, cooldown, regeneration cap, and persistent backoff. |
| Replay of old messages or an expired PIN | Fresh random session ID and nonce, transcript binding, one-time state, and ESP32-enforced monotonic expiry. |
| App connects to a different nearby ESP32 | Verify device identity before session start and bind that identity into the PAKE transcript and server claim. |
| QR label or PIN is used to claim a device directly | Require authenticated server-side challenge verification and an atomic Owner-only claim after local proof. |
| Disconnect, reboot, concurrent sessions, or account switch | Abort and erase the session; serialize device sessions; re-check the authenticated user before claim completion. |
| PIN appears in logs, analytics, crash reports, or errors | Redact PINs, PAKE messages, and derived keys from firmware serial output, app logs, server logs, and diagnostics. |
| Device-side crypto or random-number weakness | Use the ESP32 hardware-backed cryptographic RNG and an audited implementation; review the threat model and test known-answer vectors. |

## Verification plan before implementation

### Protocol and app tests

- PAKE known-answer vectors on both implementations and cross-platform
  interoperability tests.
- Correct PIN succeeds; incorrect PIN fails without revealing which protocol
  step was wrong.
- Expired, replayed, superseded, or cross-device transcripts fail.
- Wrong-attempt limits, cooldown, regeneration limits, and lockout persistence
  survive app restart, BLE reconnect, and device reboot.
- Concurrent session start and duplicate claim attempts are rejected safely.
- Supabase rejects unauthenticated, wrong-account, already-owned, and
  unverified challenges without weakening RLS.
- Account change or session expiry before claim completion aborts registration.
- Automated scans of app, firmware, and Edge Function logs confirm no PIN or
  derived secret is emitted.
- Existing QR registration, Owner-only claim, offline monitoring, sensor
  history, MQTT reporting, and filtration-cycle behavior remain unchanged.

### Physical ESP32-S3 tests

- Measure OLED readability, centering, expiry updates, and regeneration on the
  128x64 display.
- Verify actual expiration and invalidation on the ESP32; do not infer them from
  the app countdown.
- Test incorrect PIN limits, cooldown, regeneration caps, disconnect/reconnect,
  power-cycle, and simultaneous phone attempts.
- Profile memory, CPU time, and cryptographic RNG behavior on the ESP32-S3 N16R8.
- Confirm protected characteristics remain inaccessible before the approved
  authentication step.

No protocol implementation or hardware test is claimed by this document.

## References

- [RFC 9382: SPAKE2, a Password-Authenticated Key Exchange](https://www.rfc-editor.org/rfc/rfc9382) — Informational RFC; not an Internet Standards Track specification.
- [RFC 9383: SPAKE2+, an Augmented Password-Authenticated Key Exchange Protocol](https://www.rfc-editor.org/rfc/rfc9383) — Informational RFC; evaluate only if its augmented model matches the chosen provisioning flow.
- [Bluetooth Core Specification 5.4](https://www.bluetooth.com/specifications/specs/core-specification-5-4/) — Bluetooth LE security and pairing reference.
