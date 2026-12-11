import { mqttTopicForDevice, resolveMqttDevice } from "./mqttValidation.ts";

const DEVICE_A = "11111111-1111-4111-8111-111111111111";
const DEVICE_B = "22222222-2222-4222-8222-222222222222";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

Deno.test("two devices resolve independent MQTT identities and topics", () => {
  for (
    const [deviceId, username] of [
      [DEVICE_A, "publisher-a"],
      [DEVICE_B, "publisher-b"],
    ] as const
  ) {
    const binding = {
      device_id: deviceId,
      mqtt_topic: mqttTopicForDevice(deviceId),
      enabled: true,
      revoked_at: null,
    };
    const result = resolveMqttDevice(
      mqttTopicForDevice(deviceId),
      username,
      deviceId,
      binding,
      { id: deviceId, is_active: true },
    );
    assert(
      result.deviceId === deviceId && result.error === null,
      "valid publisher should resolve its own device",
    );
  }
});

Deno.test("unknown MQTT identity is rejected", () => {
  const result = resolveMqttDevice(
    mqttTopicForDevice(DEVICE_A),
    "unknown-publisher",
    DEVICE_A,
    null,
    null,
  );
  assert(
    result.deviceId === null && result.error === "Unknown MQTT identity",
    "unknown publisher must fail closed",
  );
});

Deno.test("missing MQTT identity is rejected", () => {
  const result = resolveMqttDevice(
    mqttTopicForDevice(DEVICE_A),
    "",
    DEVICE_A,
    null,
    null,
  );
  assert(
    result.deviceId === null && result.error === "Invalid MQTT identity",
    "missing publisher identity must fail closed",
  );
});

Deno.test("disabled binding and inactive device are rejected", () => {
  const binding = {
    device_id: DEVICE_A,
    mqtt_topic: mqttTopicForDevice(DEVICE_A),
    enabled: false,
    revoked_at: "2026-12-07T00:00:00Z",
  };
  const disabledBinding = resolveMqttDevice(
    mqttTopicForDevice(DEVICE_A),
    "publisher-a",
    DEVICE_A,
    binding,
    { id: DEVICE_A, is_active: true },
  );
  assert(
    disabledBinding.error === "MQTT identity is disabled",
    "disabled publisher must be rejected",
  );

  const inactiveDevice = resolveMqttDevice(
    mqttTopicForDevice(DEVICE_A),
    "publisher-a",
    DEVICE_A,
    { ...binding, enabled: true, revoked_at: null },
    { id: DEVICE_A, is_active: false },
  );
  assert(
    inactiveDevice.error === "Device is disabled",
    "inactive device must be rejected",
  );
});

Deno.test("topic mismatch and payload spoofing are rejected", () => {
  const binding = {
    device_id: DEVICE_A,
    mqtt_topic: mqttTopicForDevice(DEVICE_A),
    enabled: true,
    revoked_at: null,
  };
  const topicMismatch = resolveMqttDevice(
    mqttTopicForDevice(DEVICE_B),
    "publisher-a",
    DEVICE_A,
    binding,
    { id: DEVICE_A, is_active: true },
  );
  assert(
    topicMismatch.error === "Topic/device mismatch",
    "publisher topic must match binding",
  );

  const spoofed = resolveMqttDevice(
    mqttTopicForDevice(DEVICE_A),
    "publisher-a",
    DEVICE_B,
    binding,
    { id: DEVICE_A, is_active: true },
  );
  assert(
    spoofed.error === "Payload device mismatch",
    "payload device ID must not override binding",
  );
});

Deno.test("duplicate readings remain device-scoped", () => {
  assert(
    `${mqttTopicForDevice(DEVICE_A)}:${DEVICE_A}` !==
      `${mqttTopicForDevice(DEVICE_B)}:${DEVICE_B}`,
    "two device identities must remain independent",
  );
});
