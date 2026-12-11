export const UUID_V4_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type MqttBinding = {
  device_id: string;
  mqtt_topic: string;
  enabled: boolean;
  revoked_at: string | null;
};

export type MqttDevice = {
  id: string;
  is_active: boolean;
};

export function mqttTopicForDevice(deviceId: string): string {
  return `aquasense/devices/${deviceId.toLowerCase()}/turbidity`;
}

export function resolveMqttDevice(
  envelopeTopic: unknown,
  mqttUsername: unknown,
  payloadDeviceId: unknown,
  binding: MqttBinding | null,
  device: MqttDevice | null,
): { deviceId: string | null; error: string | null } {
  if (typeof mqttUsername !== "string" || !mqttUsername.trim()) {
    return { deviceId: null, error: "Invalid MQTT identity" };
  }
  if (!binding) {
    return { deviceId: null, error: "Unknown MQTT identity" };
  }
  if (!binding.enabled || binding.revoked_at) {
    return { deviceId: null, error: "MQTT identity is disabled" };
  }
  if (!device || !device.is_active) {
    return { deviceId: null, error: "Device is disabled" };
  }

  const bindingDeviceId = binding.device_id.toLowerCase();
  if (device.id.toLowerCase() !== bindingDeviceId) {
    return { deviceId: null, error: "MQTT binding mismatch" };
  }
  const expectedTopic = mqttTopicForDevice(bindingDeviceId);
  if (
    binding.mqtt_topic.toLowerCase() !== expectedTopic ||
    envelopeTopic !== expectedTopic
  ) {
    return { deviceId: null, error: "Topic/device mismatch" };
  }
  if (
    typeof payloadDeviceId !== "string" ||
    !UUID_V4_RE.test(payloadDeviceId) ||
    payloadDeviceId.toLowerCase() !== bindingDeviceId
  ) {
    return { deviceId: null, error: "Payload device mismatch" };
  }
  return { deviceId: bindingDeviceId, error: null };
}
