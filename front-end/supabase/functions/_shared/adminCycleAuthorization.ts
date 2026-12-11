import { isUuid } from "./deviceAuthorization.ts";

const CERTIFICATE_MAGIC = new TextEncoder().encode("AQASADM2");
const MAX_CERTIFICATE_LIFETIME_SECONDS = 24 * 60 * 60;

export type VerifiedCycleAuthorization = {
  userId: string;
  publicKeyHex: string;
  challenge: string;
  commandHash: string;
};

export type CycleAuthorizationReplay = {
  user_id: string;
  operation_id: string;
  action: string;
  cycle_id: string | null;
  command_hash: string;
};

export function isSameCycleAuthorizationReplay(
  existing: CycleAuthorizationReplay | null,
  candidate: CycleAuthorizationReplay,
): boolean {
  return existing !== null &&
    existing.user_id === candidate.user_id &&
    existing.operation_id === candidate.operation_id &&
    existing.action === candidate.action &&
    existing.cycle_id === candidate.cycle_id &&
    existing.command_hash === candidate.command_hash;
}

export function canUseOwnerCredential(
  keyRecord: { public_key_hex?: unknown; revoked_at?: unknown } | null,
  certificatePublicKeyHex: string,
) {
  return keyRecord !== null &&
    keyRecord.revoked_at == null &&
    typeof keyRecord.public_key_hex === "string" &&
    keyRecord.public_key_hex.toLowerCase() === certificatePublicKeyHex.toLowerCase();
}

function bytesToHex(bytes: Uint8Array) {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function bytesToUuid(bytes: Uint8Array) {
  const hex = bytesToHex(bytes);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function decodeBase64Url(value: string) {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error("Invalid certificate encoding");
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const decoded = atob(base64 + "=".repeat((4 - base64.length % 4) % 4));
  return Uint8Array.from(decoded, (character) => character.charCodeAt(0));
}

function parseEpoch(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const value = view.getBigUint64(0, false);
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("Certificate time is invalid");
  return Number(value);
}

function decodeHex(value: string) {
  if (!/^[0-9a-f]{128}$/i.test(value)) throw new Error("Invalid certificate signing public key");
  return Uint8Array.from(value.match(/.{2}/g)!, (byte) => Number.parseInt(byte, 16));
}

export async function verifyAdminCycleAuthorization(
  input: {
    packet: unknown;
    deviceId: string;
    action: string;
    cycleId: string | null;
    operationId: string;
    serverPublicKeyHex: string;
    nowSeconds?: number;
  },
): Promise<VerifiedCycleAuthorization> {
  const { packet, deviceId, action, cycleId, operationId, serverPublicKeyHex } = input;
  if (typeof packet !== "string" || packet.length > 8192 ||
      !isUuid(deviceId) || !isUuid(operationId) ||
      (action !== "start" && action !== "complete" && action !== "cancel") ||
      (action === "start" ? cycleId !== null : !isUuid(cycleId))) {
    throw new Error("Invalid cycle authorization request");
  }
  const fields = packet.split("|");
  if (fields.length !== 5 || fields[0] !== "CYCLE_AUTH" ||
      !/^[0-9a-f]{32}$/i.test(fields[1]) ||
      !/^[0-9a-f]{64}$/i.test(fields[2]) ||
      !/^[0-9a-f]{128}$/i.test(fields[3])) {
    throw new Error("Invalid cycle authorization packet");
  }

  const certificate = decodeBase64Url(fields[4]);
  if (certificate.length !== 184 ||
      !CERTIFICATE_MAGIC.every((byte, index) => certificate[index] === byte)) {
    throw new Error("Invalid Admin certificate");
  }
  const certificateDeviceId = bytesToUuid(certificate.slice(8, 24));
  const userId = bytesToUuid(certificate.slice(24, 40));
  const publicKeyHex = bytesToHex(certificate.slice(40, 104));
  const notBefore = parseEpoch(certificate.slice(104, 112));
  const expiresAt = parseEpoch(certificate.slice(112, 120));
  const nowSeconds = input.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (certificateDeviceId !== deviceId.toLowerCase() ||
      !isUuid(userId) || notBefore <= 0 ||
      expiresAt <= notBefore ||
      expiresAt - notBefore > MAX_CERTIFICATE_LIFETIME_SECONDS ||
      nowSeconds < notBefore || nowSeconds >= expiresAt) {
    throw new Error("Admin certificate is invalid, expired, or bound to another device");
  }

  const serverKey = await crypto.subtle.importKey(
    "raw",
    new Uint8Array([0x04, ...decodeHex(serverPublicKeyHex)]),
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["verify"],
  );
  const certificatePayload = certificate.slice(0, 120);
  if (!await crypto.subtle.verify(
    { name: "ECDSA", hash: "SHA-256" },
    serverKey,
    certificate.slice(120),
    certificatePayload,
  )) {
    throw new Error("Admin certificate signature is invalid");
  }

  const command = `CYCLE|${action}|${cycleId ?? ""}|${operationId.toLowerCase()}`;
  const commandDigest = new Uint8Array(await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(command),
  ));
  const commandHash = bytesToHex(commandDigest);
  if (commandHash !== fields[2].toLowerCase()) {
    throw new Error("Admin authorization is for a different cycle operation");
  }
  const nonce = fields[1].toLowerCase();
  const signedMessage = `AQUASENSE-CYCLE-V1|${deviceId.toLowerCase()}|${nonce}|${commandHash}`;
  const adminKey = await crypto.subtle.importKey(
    "raw",
    new Uint8Array([0x04, ...certificate.slice(40, 104)]),
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["verify"],
  );
  if (!await crypto.subtle.verify(
    { name: "ECDSA", hash: "SHA-256" },
    adminKey,
    Uint8Array.from(fields[3].match(/.{2}/g)!, (byte) => Number.parseInt(byte, 16)),
    new TextEncoder().encode(signedMessage),
  )) {
    throw new Error("Admin cycle signature is invalid");
  }

  return { userId, publicKeyHex, challenge: nonce, commandHash };
}
