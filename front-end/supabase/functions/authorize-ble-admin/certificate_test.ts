import {
  ADMIN_CERTIFICATE_MAX_LIFETIME_SECONDS,
  canonicalAdminPolicyEntries,
  decodeBase64Url,
  diagnoseP256SigningKey,
  isAdminCertificateValidAt,
  importP256SigningKey,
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

function derElement(tag: number, value: Uint8Array) {
  const lengthBytes = value.length < 0x80
    ? [value.length]
    : [0x81, value.length];
  return new Uint8Array([tag, ...lengthBytes, ...value]);
}

function toBase64(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function pem(label: string, bytes: Uint8Array) {
  return `-----BEGIN ${label}-----\n${toBase64(bytes)}\n-----END ${label}-----`;
}

function sec1P256PrivateKey(jwk: JsonWebKey) {
  const scalar = Uint8Array.from(atob(jwk.d!.replace(/-/g, "+").replace(/_/g, "/")), (char) => char.charCodeAt(0));
  const publicX = Uint8Array.from(atob(jwk.x!.replace(/-/g, "+").replace(/_/g, "/")), (char) => char.charCodeAt(0));
  const publicY = Uint8Array.from(atob(jwk.y!.replace(/-/g, "+").replace(/_/g, "/")), (char) => char.charCodeAt(0));
  const parameters = derElement(0xa0, new Uint8Array([
    0x06, 0x08, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x03, 0x01, 0x07,
  ]));
  const publicKey = derElement(0xa1, derElement(0x03, new Uint8Array([
    0x00, 0x04, ...publicX, ...publicY,
  ])));
  const version = new Uint8Array([0x02, 0x01, 0x01]);
  const privateOctets = derElement(0x04, scalar);
  return derElement(0x30, new Uint8Array([
    ...version,
    ...privateOctets,
    ...parameters,
    ...publicKey,
  ]));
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

Deno.test("P-256 signer accepts PKCS#8 and SEC1 PEM without exposing key material", async () => {
  const pair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
  const jwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey));
  const encoded = [
    pem("PRIVATE KEY", pkcs8).replace(/\n/g, "\\n"),
    pem("EC PRIVATE KEY", sec1P256PrivateKey(jwk)),
  ];
  const message = new TextEncoder().encode("AquaSense P-256 key format test");

  for (const privatePem of encoded) {
    const signingKey = await importP256SigningKey(privatePem);
    const metadata = await diagnoseP256SigningKey(privatePem);
    if (
      (metadata.pemHeaderType !== "PRIVATE KEY" && metadata.pemHeaderType !== "EC PRIVATE KEY")
      || !metadata.supportedPemHeader
      || !metadata.base64DecodingSucceeded
      || !metadata.importSucceeded
      || metadata.errorName !== null
    ) {
      throw new Error("Safe signing-key diagnostic did not report supported PEM import metadata");
    }
    const signature = await crypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" },
      signingKey,
      message,
    );
    if (!await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      pair.publicKey,
      signature,
      message,
    )) {
      throw new Error("Imported private key signature did not verify");
    }
  }
});

Deno.test("signing-key diagnostic returns only safe metadata for a supported key", async () => {
  const pair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey));
  const privatePem = pem("PRIVATE KEY", pkcs8);
  const metadata = await diagnoseP256SigningKey(privatePem);

  if (
    metadata.pemHeaderType !== "PRIVATE KEY"
    || !metadata.supportedPemHeader
    || !metadata.base64DecodingSucceeded
    || metadata.decodedByteLength !== pkcs8.length
    || !metadata.importSucceeded
    || metadata.errorName !== null
  ) {
    throw new Error("Safe signing-key diagnostic did not report successful PKCS#8 import metadata");
  }
  const serialized = JSON.stringify(metadata);
  if (serialized.includes(privatePem) || serialized.includes(toBase64(pkcs8))) {
    throw new Error("Signing-key diagnostic exposed private key material");
  }
});

Deno.test("signing-key diagnostic reports malformed Base64 and import error without key contents", async () => {
  const malformedPem = "-----BEGIN PRIVATE KEY-----\ninvalid!base64\n-----END PRIVATE KEY-----";
  const metadata = await diagnoseP256SigningKey(malformedPem);

  if (
    metadata.pemHeaderType !== "PRIVATE KEY"
    || !metadata.supportedPemHeader
    || metadata.base64DecodingSucceeded
    || metadata.decodedByteLength !== null
    || metadata.importSucceeded
    || !metadata.errorName
  ) {
    throw new Error("Safe signing-key diagnostic did not report malformed input metadata");
  }
  const serialized = JSON.stringify(metadata);
  if (serialized.includes(malformedPem) || serialized.includes("invalid!base64")) {
    throw new Error("Signing-key diagnostic exposed malformed key contents");
  }
});

Deno.test("signing-key diagnostic identifies unsupported PEM header types safely", async () => {
  const unsupportedPem = pem("RSA PRIVATE KEY", Uint8Array.from([1, 2, 3]));
  const metadata = await diagnoseP256SigningKey(unsupportedPem);

  if (
    metadata.pemHeaderType !== "RSA PRIVATE KEY"
    || metadata.supportedPemHeader
    || !metadata.base64DecodingSucceeded
    || metadata.decodedByteLength !== 3
    || metadata.importSucceeded
    || !metadata.errorName
  ) {
    throw new Error("Safe signing-key diagnostic did not report unsupported PEM header metadata");
  }
  const serialized = JSON.stringify(metadata);
  if (serialized.includes(unsupportedPem) || serialized.includes(toBase64(Uint8Array.from([1, 2, 3])))) {
    throw new Error("Signing-key diagnostic exposed unsupported key contents");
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
