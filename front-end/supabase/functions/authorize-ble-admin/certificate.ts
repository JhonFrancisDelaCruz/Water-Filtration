const CERTIFICATE_MAGIC = new TextEncoder().encode("AQASADM2");
const HEX_32 = /^[0-9a-f]{32}$/i;
const HEX_128 = /^[0-9a-f]{128}$/i;
export const ADMIN_CERTIFICATE_MAX_LIFETIME_SECONDS = 24 * 60 * 60;
export const MAX_ACTIVE_ADMIN_KEYS = 16;

export type AdminPolicyEntry = {
  user_id: string;
  public_key_hex: string;
};

export function isUuid(value: unknown): value is string {
  return typeof value === "string"
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

export function isAdminCertificateValidAt(
  notBefore: number,
  expiresAt: number,
  trustedNow: number,
) {
  return Number.isSafeInteger(notBefore) && Number.isSafeInteger(expiresAt) &&
    Number.isSafeInteger(trustedNow) && notBefore >= 0 &&
    expiresAt > notBefore &&
    expiresAt - notBefore <= ADMIN_CERTIFICATE_MAX_LIFETIME_SECONDS &&
    trustedNow >= notBefore && trustedNow < expiresAt;
}

function uuidBytes(value: string) {
  const hex = value.replace(/-/g, "");
  return Uint8Array.from(hex.match(/.{2}/g) || [], (byte) => Number.parseInt(byte, 16));
}

function hexBytes(value: string) {
  return Uint8Array.from(value.match(/.{2}/g) || [], (byte) => Number.parseInt(byte, 16));
}

function uint64Bytes(value: number) {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error("Invalid certificate timestamp");
  const bytes = new Uint8Array(8);
  let remaining = BigInt(value);
  for (let index = 7; index >= 0; index--) {
    bytes[index] = Number(remaining & 0xffn);
    remaining >>= 8n;
  }
  return bytes;
}

function hexString(bytes: Uint8Array) {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function base64Url(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function decodeBase64Url(value: string) {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(base64 + "=".repeat((4 - base64.length % 4) % 4));
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

export async function makeAdminCertificate(
  deviceId: string,
  userId: string,
  publicKeyHex: string,
  notBefore: number,
  expiresAt: number,
  signingKey: CryptoKey,
) {
  if (!isUuid(deviceId) || !isUuid(userId) || !HEX_128.test(publicKeyHex) ||
      !isAdminCertificateValidAt(notBefore, expiresAt, notBefore)) {
    throw new Error("Invalid Admin certificate fields");
  }
  const payload = new Uint8Array([
    ...CERTIFICATE_MAGIC,
    ...uuidBytes(deviceId),
    ...uuidBytes(userId),
    ...hexBytes(publicKeyHex.toLowerCase()),
    ...uint64Bytes(notBefore),
    ...uint64Bytes(expiresAt),
  ]);
  const signature = new Uint8Array(await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    signingKey,
    payload,
  ));
  if (signature.length !== 64) throw new Error("Unexpected ECDSA signature length");
  return base64Url(new Uint8Array([...payload, ...signature]));
}

export async function signTrustedTimeProof(
  deviceId: string,
  challenge: string,
  issuedAt: number,
  signingKey: CryptoKey,
) {
  if (!isUuid(deviceId) || !HEX_32.test(challenge) || !Number.isSafeInteger(issuedAt) || issuedAt < 0) {
    throw new Error("Invalid trusted-time proof fields");
  }
  const message = `AQUASENSE-ADMIN-TIME-V1|${deviceId}|${challenge.toLowerCase()}|${issuedAt}`;
  const signature = new Uint8Array(await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    signingKey,
    new TextEncoder().encode(message),
  ));
  if (signature.length !== 64) throw new Error("Unexpected trusted-time signature length");
  return hexString(signature);
}

export async function signAdminPolicyProof(
  deviceId: string,
  challenge: string,
  policyVersion: number | string,
  adminUserId: string,
  adminPublicKeyHex: string,
  signingKey: CryptoKey,
) {
  const version = String(policyVersion);
  if (!isUuid(deviceId) || !HEX_32.test(challenge) ||
      !/^[1-9][0-9]{0,18}$/.test(version) ||
      !isUuid(adminUserId) || !HEX_128.test(adminPublicKeyHex)) {
    throw new Error("Invalid Admin policy proof fields");
  }
  const message = `AQUASENSE-ADMIN-POLICY-V1|${deviceId}|${challenge.toLowerCase()}|` +
    `${version}|${adminUserId}|${adminPublicKeyHex.toLowerCase()}`;
  const signature = new Uint8Array(await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    signingKey,
    new TextEncoder().encode(message),
  ));
  if (signature.length !== 64) throw new Error("Unexpected Admin policy signature length");
  return hexString(signature);
}

export function canonicalAdminPolicyEntries(entries: AdminPolicyEntry[]) {
  if (!Array.isArray(entries) || entries.length < 2 || entries.length > MAX_ACTIVE_ADMIN_KEYS) {
    throw new Error("Invalid multi-Admin policy size");
  }
  const normalized = entries.map(({ user_id, public_key_hex }) => {
    if (!isUuid(user_id) || !HEX_128.test(public_key_hex)) {
      throw new Error("Invalid multi-Admin policy entry");
    }
    return {
      user_id: user_id.toLowerCase(),
      public_key_hex: public_key_hex.toLowerCase(),
    };
  }).sort((left, right) => left.user_id.localeCompare(right.user_id));
  if (new Set(normalized.map((entry) => entry.user_id)).size !== normalized.length) {
    throw new Error("Duplicate Admin identities in policy");
  }
  return normalized.map((entry) => `${entry.user_id}:${entry.public_key_hex}`).join(",");
}

export async function signAdminPolicyProofV2(
  deviceId: string,
  challenge: string,
  policyVersion: number | string,
  policyEntries: string,
  signingKey: CryptoKey,
) {
  const version = String(policyVersion);
  if (!isUuid(deviceId) || !HEX_32.test(challenge) ||
      !/^[1-9][0-9]{0,18}$/.test(version) ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[0-9a-f]{128}(?:,[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[0-9a-f]{128}){1,15}$/.test(policyEntries)) {
    throw new Error("Invalid multi-Admin policy proof fields");
  }
  const message = `AQUASENSE-ADMIN-POLICY-V2|${deviceId}|${challenge.toLowerCase()}|` +
    `${version}|${policyEntries}`;
  const signature = new Uint8Array(await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    signingKey,
    new TextEncoder().encode(message),
  ));
  if (signature.length !== 64) throw new Error("Unexpected Admin policy signature length");
  return hexString(signature);
}
