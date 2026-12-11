import { makeAdminCertificate } from "../authorize-ble-admin/certificate.ts";
import {
  canUseOwnerCredential,
  isSameCycleAuthorizationReplay,
  verifyAdminCycleAuthorization,
} from "./adminCycleAuthorization.ts";

const DEVICE_ID = "2c92a0b2-a47c-4fdb-b3f0-303049eaf500";
const USER_ID = "178b1297-d8f8-44c9-bbd9-01a90a097ccd";
const OPERATION_ID = "f9be2e4d-a99d-43bd-bb37-8b448c00e1d6";
const NOW = 1_800_000_000;

function bytesToHex(bytes: Uint8Array) {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function bytesFromBase64Url(value: string) {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(
    atob(base64 + "=".repeat((4 - base64.length % 4) % 4)),
    (character) => character.charCodeAt(0),
  );
}

async function fixture(notBefore = NOW - 60, expiresAt = NOW + 3600) {
  const serverKeyPair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
  const userKeyPair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
  const publicJwk = await crypto.subtle.exportKey("jwk", serverKeyPair.publicKey);
  const userJwk = await crypto.subtle.exportKey("jwk", userKeyPair.publicKey);
  const serverPublicKeyHex = `${bytesToHex(bytesFromBase64Url(publicJwk.x!))}${bytesToHex(bytesFromBase64Url(publicJwk.y!))}`;
  const userPublicKeyHex = `${bytesToHex(bytesFromBase64Url(userJwk.x!))}${bytesToHex(bytesFromBase64Url(userJwk.y!))}`;
  const encodedCert = await makeAdminCertificate(
    DEVICE_ID,
    USER_ID,
    userPublicKeyHex,
    notBefore,
    expiresAt,
    serverKeyPair.privateKey,
  );
  const challenge = crypto.randomUUID().replace(/-/g, "").slice(0, 32);
  const command = `CYCLE|start||${OPERATION_ID}`;
  const digest = new Uint8Array(await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(command),
  ));
  const commandHash = bytesToHex(digest);
  const message = `AQUASENSE-CYCLE-V1|${DEVICE_ID}|${challenge}|${commandHash}`;
  const signature = new Uint8Array(await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    userKeyPair.privateKey,
    new TextEncoder().encode(message),
  ));
  return {
    serverPublicKeyHex,
    packet: `CYCLE_AUTH|${challenge}|${commandHash}|${bytesToHex(signature)}|${encodedCert}`,
  };
}

Deno.test("cycle authorization binds certificate, device, operation, and expiry", async () => {
  const valid = await fixture();
  const verified = await verifyAdminCycleAuthorization({
    packet: valid.packet,
    deviceId: DEVICE_ID,
    action: "start",
    cycleId: null,
    operationId: OPERATION_ID,
    serverPublicKeyHex: valid.serverPublicKeyHex,
    nowSeconds: NOW,
  });

  if (verified.userId !== USER_ID) throw new Error("Certificate subject was not returned");

  const rejected = async (input: Parameters<typeof verifyAdminCycleAuthorization>[0]) => {
    try {
      await verifyAdminCycleAuthorization(input);
      return false;
    } catch {
      return true;
    }
  };
  if (!await rejected({
    packet: undefined,
    deviceId: DEVICE_ID,
    action: "start",
    cycleId: null,
    operationId: OPERATION_ID,
    serverPublicKeyHex: valid.serverPublicKeyHex,
    nowSeconds: NOW,
  })) throw new Error("Missing Admin authorization was accepted");
  const fields = valid.packet.split("|");
  const invalidSignature = [...fields];
  invalidSignature[3] = "00".repeat(64);
  if (!await rejected({
    packet: invalidSignature.join("|"),
    deviceId: DEVICE_ID,
    action: "start",
    cycleId: null,
    operationId: OPERATION_ID,
    serverPublicKeyHex: valid.serverPublicKeyHex,
    nowSeconds: NOW,
  })) throw new Error("Invalid Admin signature was accepted");
  const invalidCertificate = [...fields];
  invalidCertificate[4] = "invalid";
  if (!await rejected({
    packet: invalidCertificate.join("|"),
    deviceId: DEVICE_ID,
    action: "start",
    cycleId: null,
    operationId: OPERATION_ID,
    serverPublicKeyHex: valid.serverPublicKeyHex,
    nowSeconds: NOW,
  })) throw new Error("Invalid Admin certificate was accepted");
  if (!await rejected({
    packet: valid.packet,
    deviceId: crypto.randomUUID(),
    action: "start",
    cycleId: null,
    operationId: OPERATION_ID,
    serverPublicKeyHex: valid.serverPublicKeyHex,
    nowSeconds: NOW,
  })) throw new Error("Cross-device cycle authorization was accepted");
  if (!await rejected({
    packet: valid.packet,
    deviceId: DEVICE_ID,
    action: "complete",
    cycleId: crypto.randomUUID(),
    operationId: OPERATION_ID,
    serverPublicKeyHex: valid.serverPublicKeyHex,
    nowSeconds: NOW,
  })) throw new Error("Changed cycle operation was accepted");
  const invalidChallenge = [...fields];
  invalidChallenge[1] = crypto.randomUUID().replace(/-/g, "").slice(0, 32);
  if (!await rejected({
    packet: invalidChallenge.join("|"),
    deviceId: DEVICE_ID,
    action: "start",
    cycleId: null,
    operationId: OPERATION_ID,
    serverPublicKeyHex: valid.serverPublicKeyHex,
    nowSeconds: NOW,
  })) throw new Error("Invalid challenge binding was accepted");

  const expired = await fixture(NOW - 7200, NOW - 1);
  if (!await rejected({
    packet: expired.packet,
    deviceId: DEVICE_ID,
    action: "start",
    cycleId: null,
    operationId: OPERATION_ID,
    serverPublicKeyHex: expired.serverPublicKeyHex,
    nowSeconds: NOW,
  })) throw new Error("Expired certificate was accepted");
});

Deno.test("cycle challenge replay only accepts an identical idempotent request", () => {
  const candidate = {
    user_id: USER_ID,
    operation_id: OPERATION_ID,
    action: "start",
    cycle_id: null,
    command_hash: "ab".repeat(32),
  };
  if (!isSameCycleAuthorizationReplay(candidate, candidate)) {
    throw new Error("An identical retry should remain idempotent");
  }
  if (isSameCycleAuthorizationReplay(null, candidate)) {
    throw new Error("A missing replay record must not match");
  }
  if (isSameCycleAuthorizationReplay(
    { ...candidate, action: "cancel" },
    candidate,
  )) {
    throw new Error("A reused challenge for a different action was accepted");
  }
  if (isSameCycleAuthorizationReplay(
    { ...candidate, operation_id: crypto.randomUUID() },
    candidate,
  )) {
    throw new Error("A reused challenge for another operation was accepted");
  }
});

Deno.test("only the owner's active matching signing key is accepted", () => {
  const activeKey = { public_key_hex: "ab".repeat(64), revoked_at: null };
  if (!canUseOwnerCredential(activeKey, "ab".repeat(64))) {
    throw new Error("Owner's active signing key was rejected");
  }
  if (canUseOwnerCredential({ ...activeKey, revoked_at: "revoked" }, "ab".repeat(64))) {
    throw new Error("Revoked signing key was accepted");
  }
  if (canUseOwnerCredential(activeKey, "cd".repeat(64))) {
    throw new Error("Mismatched signing key was accepted");
  }
});
