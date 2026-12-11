export function isUuid(value: unknown): value is string {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

export function isActiveDevice(device: Record<string, unknown> | null): boolean {
  return device?.is_active === true;
}

export function isExistingDeviceOwner(
  ownerUserId: unknown,
  authenticatedUserId: unknown,
): boolean {
  return typeof ownerUserId === "string" &&
    typeof authenticatedUserId === "string" &&
    ownerUserId.toLowerCase() === authenticatedUserId.toLowerCase();
}

export function isBoundToDevice(value: unknown, deviceId: string): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const recordDeviceId = (value as Record<string, unknown>).device_id;
  return typeof recordDeviceId === "string" &&
    recordDeviceId.toLowerCase() === deviceId.toLowerCase();
}
