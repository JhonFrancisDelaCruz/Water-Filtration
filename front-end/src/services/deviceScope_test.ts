import {
  createRequestEpoch,
  deviceStorageKey,
  filterDeviceRecords,
  findAssignedDevice,
  isCurrentUserScope,
  normalizeDeviceId,
} from "./deviceScope.js";

const deviceA = "4427891b-7a76-4512-b797-d158d8c4e619";
const deviceB = "d2d267be-8583-42c1-8a74-e82145bb49d5";

Deno.test("device ID normalization accepts UUIDs and rejects malformed values", () => {
  if (normalizeDeviceId(deviceA.toUpperCase()) !== deviceA) {
    throw new Error("A valid Device ID was not normalized.");
  }
  if (normalizeDeviceId("not-a-device-id") !== "") {
    throw new Error("A malformed Device ID was accepted.");
  }
});

Deno.test("selection accepts only an active assigned device", () => {
  const assigned = [{ id: deviceA, is_active: true }];
  if (findAssignedDevice(assigned, deviceA)?.id !== deviceA) {
    throw new Error("Assigned device was not accepted.");
  }
  if (findAssignedDevice(assigned, deviceB)) {
    throw new Error("Unassigned device was accepted.");
  }
  if (findAssignedDevice([{ id: deviceA, is_active: false }], deviceA)) {
    throw new Error("Inactive device was accepted.");
  }
});

Deno.test("account switching hides device data until the new account is loaded", () => {
  if (!isCurrentUserScope("user-a", "USER-A")) {
    throw new Error("The current account scope was not recognized.");
  }
  if (isCurrentUserScope("user-a", "user-b") || isCurrentUserScope("", "user-a")) {
    throw new Error("Stale device assignments remained visible after account switching.");
  }
});

Deno.test("records and cache keys stay device-scoped", () => {
  const records = [
    { device_id: deviceA, value: 100 },
    { device_id: deviceB, value: 200 },
  ];
  const rowsA = filterDeviceRecords(records, deviceA);
  const rowsB = filterDeviceRecords(records, deviceB);
  if (rowsA.length !== 1 || rowsA[0].value !== 100) {
    throw new Error("Device A received another device's record.");
  }
  if (rowsB.length !== 1 || rowsB[0].value !== 200) {
    throw new Error("Device B received another device's record.");
  }
  if (deviceStorageKey("readings", deviceA) === deviceStorageKey("readings", deviceB)) {
    throw new Error("Different devices share an offline cache key.");
  }
});

Deno.test("a stale request cannot become current after rapid switching", () => {
  const requests = createRequestEpoch();
  const deviceARequest = requests.begin();
  const deviceBRequest = requests.begin();
  if (requests.isCurrent(deviceARequest) || !requests.isCurrent(deviceBRequest)) {
    throw new Error("An older device request was not invalidated.");
  }
});
