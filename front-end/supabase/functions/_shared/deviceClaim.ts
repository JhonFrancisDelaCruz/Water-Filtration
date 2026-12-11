const UUID_V4_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HEX_256_RE = /^[0-9a-f]{64}$/i;

export function isUuidV4(value: unknown): value is string {
  return typeof value === "string" && UUID_V4_RE.test(value);
}

export function isSha256Hex(value: unknown): value is string {
  return typeof value === "string" && HEX_256_RE.test(value);
}

export function deviceClaimRpcStatus(
  error: { message?: string; code?: string },
): number {
  const message = String(error.message || "").toLowerCase();
  if (error.code === "23505") return 409;
  if (message.includes("device_claim_rate_limited")) return 429;
  if (
    message.includes("device_claim_unavailable") ||
    message.includes("device_already_claimed") ||
    message.includes("device_claim_not_verified") ||
    message.includes("device_claim_expired")
  ) return 409;
  return 500;
}

export function constantTimeEqualHex(left: string, right: string): boolean {
  if (!HEX_256_RE.test(left) || !HEX_256_RE.test(right)) return false;
  const normalizedLeft = left.toLowerCase();
  const normalizedRight = right.toLowerCase();
  let difference = 0;
  for (let index = 0; index < normalizedLeft.length; index++) {
    difference |= normalizedLeft.charCodeAt(index) ^
      normalizedRight.charCodeAt(index);
  }
  return difference === 0;
}

export function createDeviceClaimChallenge(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return Array.from(
    new Uint8Array(digest),
    (byte) => byte.toString(16).padStart(2, "0"),
  ).join("");
}
