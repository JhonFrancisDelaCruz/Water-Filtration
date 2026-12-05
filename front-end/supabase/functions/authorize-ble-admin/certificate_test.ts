import {
  ADMIN_CERTIFICATE_MAX_LIFETIME_SECONDS,
  canonicalAdminPolicyEntries,
  decodeBase64Url,
  isAdminCertificateValidAt,
  makeAdminCertificate,
  signAdminPolicyProof,
  signAdminPolicyProofV2,
  signTrustedTimeProof,
} from "./certificate.ts";

const deviceId = "4427891b-7a76-4512-b797-d158d8c4e619";
const userId = "c0894a42-4674-4a2d-b6ad-85d33db7fe39";
const challenge = "4f58a7df62aa4f85ad058f596e900ce1";

function bytesToHex(bytes: Uint8Array) {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function hexToBytes(value: string) {
  return Uint8Array.from(value.match(/.{2}/g) || [], (byte) => Number.parseInt(byte, 16));
}

function fromBase64Url(value: string) {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(
    atob(base64 + "=".repeat((4 - base64.length % 4) % 4)),
    (character) => character.charCodeAt(0),
  );
}

function uuidBytes(value: string) {
  return Uint8Array.from(value.replace(/-/g, "").match(/.{2}/g) || [],
    (byte) => Number.parseInt(byte, 16));
}

Deno.test("Admin certificate binds device, user, key, and bounded validity", async () => {
  const keyPair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
  const jwk = await crypto.subtle.exportKey("jwk", keyPair.publicKey);
  const publicKeyHex = `${bytesToHex(fromBase64Url(jwk.x!))}${bytesToHex(fromBase64Url(jwk.y!))}`;
  const issuedAt = 1_800_000_000;
  const notBefore = issuedAt - 60;
  const expiresAt = notBefore + ADMIN_CERTIFICATE_MAX_LIFETIME_SECONDS;
  const encoded = await makeAdminCertificate(
    deviceId,
    userId,
    publicKeyHex,
    notBefore,
    expiresAt,
    keyPair.privateKey,
  );
  const certificate = decodeBase64Url(encoded);
  const signedPayload = certificate.slice(0, 120);
  const signature = certificate.slice(120);
  const view = new DataView(signedPayload.buffer, signedPayload.byteOffset, signedPayload.byteLength);

  if (certificate.length !== 184 || signature.length !== 64) {
    throw new Error("Unexpected v2 certificate wire format");
  }
  if (new TextDecoder().decode(signedPayload.slice(0, 8)) !== "AQASADM2") {
    throw new Error("Unexpected certificate purpose tag");
  }
  if (bytesToHex(signedPayload.slice(8, 24)) !== bytesToHex(uuidBytes(deviceId)) ||
      bytesToHex(signedPayload.slice(24, 40)) !== bytesToHex(uuidBytes(userId)) ||
      bytesToHex(signedPayload.slice(40, 104)) !== publicKeyHex ||
      Number(view.getBigUint64(104)) !== notBefore ||
      Number(view.getBigUint64(112)) !== expiresAt) {
    throw new Error("Certificate fields were not encoded as expected");
  }
  if (!await crypto.subtle.verify(
    { name: "ECDSA", hash: "SHA-256" },
    keyPair.publicKey,
    signature,
    signedPayload,
  )) {
    throw new Error("Certificate signature did not verify");
  }
  if (!isAdminCertificateValidAt(notBefore, expiresAt, issuedAt) ||
      isAdminCertificateValidAt(notBefore, expiresAt, expiresAt) ||
      isAdminCertificateValidAt(notBefore, expiresAt, notBefore - 1)) {
    throw new Error("Certificate validity boundary was not enforced");
  }
});

Deno.test("Admin certificate builder rejects an excessive lifetime", async () => {
  const keyPair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
  const publicKeyHex = "12".repeat(64);
  let rejected = false;
  try {
    await makeAdminCertificate(
      deviceId,
      userId,
      publicKeyHex,
      100,
      100 + ADMIN_CERTIFICATE_MAX_LIFETIME_SECONDS + 1,
      keyPair.privateKey,
    );
  } catch {
    rejected = true;
  }
  if (!rejected) throw new Error("Overlong Admin certificates must be rejected");
});

Deno.test("trusted-time proof is bound to the device and fresh challenge", async () => {
  const keyPair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
  const issuedAt = 1_800_000_000;
  const signatureHex = await signTrustedTimeProof(deviceId, challenge, issuedAt, keyPair.privateKey);
  const message = `AQUASENSE-ADMIN-TIME-V1|${deviceId}|${challenge}|${issuedAt}`;
  if (!await crypto.subtle.verify(
    { name: "ECDSA", hash: "SHA-256" },
    keyPair.publicKey,
    hexToBytes(signatureHex),
    new TextEncoder().encode(message),
  )) {
    throw new Error("Trusted-time proof did not verify");
  }
  const changedChallenge = `AQUASENSE-ADMIN-TIME-V1|${deviceId}|${"0".repeat(32)}|${issuedAt}`;
  if (await crypto.subtle.verify(
    { name: "ECDSA", hash: "SHA-256" },
    keyPair.publicKey,
    hexToBytes(signatureHex),
    new TextEncoder().encode(changedChallenge),
  )) {
    throw new Error("Trusted-time proof accepted a different challenge");
  }
});

Deno.test("Admin policy proof binds version, active key, device, and challenge", async () => {
  const keyPair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
  const adminPublicKeyHex = "ab".repeat(64);
  const signatureHex = await signAdminPolicyProof(
    deviceId,
    challenge,
    "42",
    userId,
    adminPublicKeyHex,
    keyPair.privateKey,
  );
  const message = `AQUASENSE-ADMIN-POLICY-V1|${deviceId}|${challenge}|42|${userId}|${adminPublicKeyHex}`;
  if (!await crypto.subtle.verify(
    { name: "ECDSA", hash: "SHA-256" },
    keyPair.publicKey,
    hexToBytes(signatureHex),
    new TextEncoder().encode(message),
  )) {
    throw new Error("Admin policy proof did not verify");
  }
  const downgraded = message.replace("|42|", "|41|");
  if (await crypto.subtle.verify(
    { name: "ECDSA", hash: "SHA-256" },
    keyPair.publicKey,
    hexToBytes(signatureHex),
    new TextEncoder().encode(downgraded),
  )) {
    throw new Error("Admin policy proof accepted a different version");
  }
});

Deno.test("multi-Admin policy is canonical, bounded, and signed as one device policy", async () => {
  const keyPair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
  const entries = canonicalAdminPolicyEntries([
    { user_id: userId, public_key_hex: "cd".repeat(64) },
    { user_id: "aa19405f-aafc-437d-a6aa-62b5771f5a00", public_key_hex: "ab".repeat(64) },
  ]);
  if (!entries.startsWith("aa19405f-aafc-437d-a6aa-62b5771f5a00:")) {
    throw new Error("Policy entries were not sorted deterministically");
  }
  const signatureHex = await signAdminPolicyProofV2(
    deviceId,
    challenge,
    "43",
    entries,
    keyPair.privateKey,
  );
  const message = `AQUASENSE-ADMIN-POLICY-V2|${deviceId}|${challenge}|43|${entries}`;
  if (!await crypto.subtle.verify(
    { name: "ECDSA", hash: "SHA-256" },
    keyPair.publicKey,
    hexToBytes(signatureHex),
    new TextEncoder().encode(message),
  )) {
    throw new Error("Multi-Admin policy signature did not verify");
  }
  let duplicateRejected = false;
  try {
    canonicalAdminPolicyEntries([
      { user_id: userId, public_key_hex: "cd".repeat(64) },
      { user_id: userId, public_key_hex: "ab".repeat(64) },
    ]);
  } catch {
    duplicateRejected = true;
  }
  if (!duplicateRejected) throw new Error("Duplicate Admin identities must be rejected");
});
