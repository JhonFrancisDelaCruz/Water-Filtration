import {
  isActiveDevice,
  isBoundToDevice,
  isExistingDeviceOwner,
} from "./deviceAuthorization.ts";

const DEVICE_A = crypto.randomUUID();
const DEVICE_B = crypto.randomUUID();

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

Deno.test("records must be bound to the selected device", () => {
  assert(isBoundToDevice({ device_id: DEVICE_A }, DEVICE_A), "matching device records should pass");
  assert(!isBoundToDevice({ device_id: DEVICE_A }, DEVICE_B), "cross-device records must fail");
});

Deno.test("inactive or missing devices are not considered active", () => {
  assert(isActiveDevice({ is_active: true }), "active devices should be accepted");
  assert(!isActiveDevice({ is_active: false }), "inactive devices should be rejected");
  assert(!isActiveDevice(null), "missing devices should be rejected");
  assert(!isActiveDevice({ is_online: true }), "connectivity must not imply authorization");
});

Deno.test("existing-device registration requires the authenticated assigned Owner", () => {
  const ownerId = crypto.randomUUID();
  const otherUserId = crypto.randomUUID();
  assert(isExistingDeviceOwner(ownerId, ownerId),
    "the matching authenticated Owner should pass");
  assert(!isExistingDeviceOwner(ownerId, otherUserId),
    "another authenticated user must not claim the device");
  assert(!isExistingDeviceOwner(null, ownerId),
    "a missing Owner assignment must not authorize registration");
});
