import {
  createDeviceQrClaimPayload,
  createDeviceQrPayload,
  parseDeviceQrClaimPayload,
  parseDeviceQrPayload,
} from "./deviceQr.js";

const deviceId = "4427891b-7a76-4512-b797-d158d8c4e619";

Deno.test("device QR generation encodes only the normalized public Device ID", () => {
  if (createDeviceQrPayload(deviceId.toUpperCase()) !== deviceId) {
    throw new Error("QR generation should normalize and return only the Device ID.");
  }
  for (const invalidId of [
    "",
    `${deviceId}?owner=secret`,
    `aquasense://device/v1/${deviceId}`,
  ]) {
    let rejected = false;
    try {
      createDeviceQrPayload(invalidId);
    } catch {
      rejected = true;
    }
    if (!rejected) throw new Error("QR generation accepted data other than a public Device ID.");
  }
});

Deno.test("device QR parser accepts public raw IDs and legacy versioned labels", () => {
  for (const payload of [
    deviceId.toUpperCase(),
    `aquasense://device/v1/${deviceId}`,
  ]) {
    if (parseDeviceQrPayload(payload) !== deviceId) {
      throw new Error("The device QR payload did not resolve to its device ID.");
    }
  }
});

Deno.test("device QR parser rejects foreign, malformed, and sensitive payloads", () => {
  for (const payload of [
    "https://example.com/device",
    "aquasense://device/v2/4427891b-7a76-4512-b797-d158d8c4e619",
    "aquasense://device/v1/not-a-device-id",
    "aquasense://device/v1/4427891b-7a76-4512-b797-d158d8c4e610?owner=secret",
    "4427891b-7a76-4512-b797-d158d8c4e619?password=secret",
    "wifi:ssid=hidden;password=secret",
  ]) {
    let rejected = false;
    try {
      parseDeviceQrPayload(payload);
    } catch {
      rejected = true;
    }
    if (!rejected) throw new Error(`Unsupported QR payload was accepted: ${payload}`);
  }
});

Deno.test("device QR claim payload requires a valid UUID and 64-character claim credential", () => {
  const claimToken = "a".repeat(64);
  const payload = createDeviceQrClaimPayload(deviceId, claimToken);
  if (payload !== `aquasense://device/v1/${deviceId}?claim=${claimToken}`) {
    throw new Error("The claim QR payload format is incorrect.");
  }
  const parsed = parseDeviceQrClaimPayload(payload);
  if (parsed.deviceId !== deviceId || parsed.claimToken !== claimToken) {
    throw new Error("The claim QR payload did not parse correctly.");
  }
  for (const invalidPayload of [
    deviceId,
    `aquasense://device/v1/${deviceId}`,
    `aquasense://device/v1/${deviceId}?claim=short`,
    `{"type":"AQUASENSE_DEVICE","version":1,"device_id":"${deviceId}","claim_token":"short"}`,
  ]) {
    let rejected = false;
    try {
      parseDeviceQrClaimPayload(invalidPayload);
    } catch {
      rejected = true;
    }
    if (!rejected) throw new Error("An invalid claim QR payload was accepted.");
  }
});
