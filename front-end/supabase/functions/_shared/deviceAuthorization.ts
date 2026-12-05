export type DeviceRole = "owner" | "admin" | "viewer";

export function isUuid(value: unknown): value is string {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

export function isDeviceRole(value: unknown): value is DeviceRole {
  return value === "owner" || value === "admin" || value === "viewer";
}

export function canReadDevice(role: unknown): boolean {
  return isDeviceRole(role);
}

export function canManageDevice(role: unknown): boolean {
  return role === "owner" || role === "admin";
}

export function canManageAssignments(role: unknown): boolean {
  return role === "owner";
}

export function canChangeAssignment(actorRole: unknown, targetRole: unknown): boolean {
  return canManageAssignments(actorRole) &&
    (targetRole === null || targetRole === "admin" || targetRole === "viewer");
}

export function isBoundToDevice(value: unknown, deviceId: string): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const recordDeviceId = (value as Record<string, unknown>).device_id;
  return typeof recordDeviceId === "string" &&
    recordDeviceId.toLowerCase() === deviceId.toLowerCase();
}

export async function getDeviceRole(
  lookup: () => PromiseLike<{ data: { role?: unknown } | null; error: unknown }>,
): Promise<DeviceRole | null> {
  const { data, error } = await lookup();
  if (error) throw error;
  return isDeviceRole(data?.role) ? data.role : null;
}
