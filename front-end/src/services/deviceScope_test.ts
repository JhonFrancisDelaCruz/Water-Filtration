import {
  createRequestEpoch,
  deviceStorageKey,
  filterDeviceRecords,
  normalizeDeviceId,
} from "./deviceScope.js";

const deviceA = "4427891b-7a76-4512-b797-d158d8c4e619";
const deviceB = "d2d267be-8583-42c1-8a74-e82145bb49d5";

Deno.test("device ID normalization accepts UUIDs and rejects malformed values", () => {
  if (normalizeDeviceId(deviceA.toUpperCase()) !== deviceA) {
    throw new Error("A valid ESP32 device ID was not normalized.");
  }
  if (normalizeDeviceId("not-a-device-id") !== "") {
    throw new Error("A malformed ESP32 device ID was accepted.");
  }
});

Deno.test("local records and storage keys stay separated by ESP32 device", () => {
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
    throw new Error("Different ESP32 devices share a local storage key.");
  }
});

Deno.test("a stale request cannot become current after rapid refreshes", () => {
  const requests = createRequestEpoch();
  const firstRequest = requests.begin();
  const secondRequest = requests.begin();
  if (requests.isCurrent(firstRequest) || !requests.isCurrent(secondRequest)) {
    throw new Error("An older sensor request was not invalidated.");
  }
});
