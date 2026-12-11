import { assert, assertEquals } from "jsr:@std/assert";

Deno.env.set("AQUASENSE_ADMIN_CERT_TEST", "1");
Deno.env.set("SUPABASE_URL", "https://test.supabase.co");
Deno.env.set("SUPABASE_ANON_KEY", "test-anon");
Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "test-service");
const { createAdminCertificateHandler } = await import("./index.ts");

const DEVICE_ID = "4427891b-7a76-4512-b797-d158d8c4e619";
const ADMIN_ID = "c0894a42-4674-4a2d-b6ad-85d33db7fe39";
const CHALLENGE = "4f58a7df62aa4f85ad058f596e900ce1";

function bytesToHex(bytes: Uint8Array) {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function base64Url(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function makeKey() {
  const keyPair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
  const jwk = await crypto.subtle.exportKey("jwk", keyPair.publicKey);
  const decode = (value: string) => {
    const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64 + "=".repeat((4 - base64.length % 4) % 4);
    return Uint8Array.from(atob(padded), (character) => character.charCodeAt(0));
  };
  const x = decode(jwk.x!);
  const y = decode(jwk.y!);
  const publicKeyHex = bytesToHex(new Uint8Array([...x, ...y]));
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey("pkcs8", keyPair.privateKey));
  let binary = "";
  for (const byte of pkcs8) binary += String.fromCharCode(byte);
  const padded = btoa(binary).match(/.{1,64}/g)!.join("\r\n");
  const privateKeyPem = `-----BEGIN PRIVATE KEY-----\r\n${padded}\r\n-----END PRIVATE KEY-----\r\n`;
  return { keyPair, publicKeyHex, privateKeyPem };
}

function makeAdminClient(tables: Record<string, { single?: unknown; list?: unknown[] }>) {
  return {
    from(table: string) {
      const spec = tables[table] ?? {};
      const chain: any = {
        select() { return chain; },
        eq() { return chain; },
        in() { return chain; },
        is() { return chain; },
        order() { return chain; },
        maybeSingle: async () => {
          const value = typeof spec.single === "function" ? await spec.single() : spec.single;
          return value ?? { data: null, error: null };
        },
        insert: async (row: unknown) => ({ data: row, error: null }),
      };
      chain.then = (resolve: any) => resolve({ data: spec.list ?? [], error: null });
      return chain;
    },
  };
}

function makeAuthClient(user: { id: string; email_confirmed_at?: string | null } = {
  id: ADMIN_ID,
  email_confirmed_at: "2026-01-01T00:00:00Z",
}) {
  return {
    auth: {
      getUser: async () => ({ data: { user }, error: null }),
    },
  };
}

function makeRequest(body: unknown) {
  return new Request("https://example.com/", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: "Bearer test-token",
    },
    body: JSON.stringify(body),
  });
}

function baseTables(overrides: Record<string, unknown> = {}) {
  return {
    devices: { single: { data: { is_active: true }, error: null } },
    aquasense_device_owners: {
      single: { data: { user_id: ADMIN_ID }, error: null },
    },
    aquasense_device_access: {
      single: { data: { role: "admin" }, error: null },
      list: [{ user_id: ADMIN_ID }],
    },
    aquasense_admin_signing_keys: {
      single: { data: { public_key_hex: DEVICE_KEY.publicKeyHex, revoked_at: null }, error: null },
      list: [{ user_id: ADMIN_ID, public_key_hex: DEVICE_KEY.publicKeyHex }],
    },
    aquasense_device_policy_versions: { single: { data: { policy_version: 1 }, error: null } },
    ...overrides,
  };
}

const SERVER_KEY = await makeKey();
const DEVICE_KEY = await makeKey();
const OTHER_KEY = await makeKey();

const handler = createAdminCertificateHandler({
  adminClient: makeAdminClient(baseTables()) as any,
  authClient: makeAuthClient() as any,
  privateKeyPem: SERVER_KEY.privateKeyPem,
  isConfigured: true,
});

function requestFor(body: unknown) {
  return makeRequest(body);
}

Deno.test("matching registered key issues a certificate signed by the server key", async () => {
  const response = await handler(requestFor({
    device_id: DEVICE_ID,
    public_key_hex: DEVICE_KEY.publicKeyHex,
    challenge: CHALLENGE,
  }));
  assertEquals(response.status, 200);
  const body = await response.json();
  assert(typeof body.certificate === "string" && body.certificate.length > 0);
  assertEquals(body.policy.format, "v1");
  assertEquals(body.role, "owner");

  const raw = Uint8Array.from(
    atob(body.certificate.replace(/-/g, "+").replace(/_/g, "/").padEnd(
      body.certificate.length + ((4 - body.certificate.length % 4) % 4),
      "=",
    )),
    (character) => character.charCodeAt(0),
  );
  const payload = raw.slice(0, 120);
  const signature = raw.slice(120);
  const serverJwk = await crypto.subtle.exportKey("jwk", SERVER_KEY.keyPair.publicKey);
  const serverKey = await crypto.subtle.importKey(
    "jwk",
    serverJwk,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["verify"],
  );
  const valid = await crypto.subtle.verify(
    { name: "ECDSA", hash: "SHA-256" },
    serverKey,
    signature,
    payload,
  );
  assert(valid, "certificate signature must verify with the server public key");
  assertEquals(
    [...payload.slice(40, 104)].map((b) => b.toString(16).padStart(2, "0")).join(""),
    DEVICE_KEY.publicKeyHex,
  );
});

Deno.test("mismatched registered key returns 409 ADMIN_KEY_MISMATCH", async () => {
  const client = makeAdminClient(baseTables({
    aquasense_admin_signing_keys: {
      single: { data: { public_key_hex: OTHER_KEY.publicKeyHex, revoked_at: null }, error: null },
      list: [],
    },
  }));
  const scoped = createAdminCertificateHandler({
    adminClient: client as any,
    authClient: makeAuthClient() as any,
    privateKeyPem: SERVER_KEY.privateKeyPem,
    isConfigured: true,
  });
  const response = await scoped(requestFor({
    device_id: DEVICE_ID,
    public_key_hex: DEVICE_KEY.publicKeyHex,
    challenge: CHALLENGE,
  }));
  assertEquals(response.status, 409);
  const body = await response.json();
  assertEquals(body.code, "ADMIN_KEY_MISMATCH");
  assert(!("certificate" in body));
  assert(/different Admin key/i.test(body.error));
});

Deno.test("revoked registered key returns 409 ADMIN_KEY_REVOKED", async () => {
  const client = makeAdminClient(baseTables({
    aquasense_admin_signing_keys: {
      single: { data: { public_key_hex: DEVICE_KEY.publicKeyHex, revoked_at: "2026-01-01T00:00:00Z" }, error: null },
      list: [],
    },
  }));
  const scoped = createAdminCertificateHandler({
    adminClient: client as any,
    authClient: makeAuthClient() as any,
    privateKeyPem: SERVER_KEY.privateKeyPem,
    isConfigured: true,
  });
  const response = await scoped(requestFor({
    device_id: DEVICE_ID,
    public_key_hex: DEVICE_KEY.publicKeyHex,
    challenge: CHALLENGE,
  }));
  assertEquals(response.status, 409);
  assertEquals((await response.json()).code, "ADMIN_KEY_REVOKED");
});

Deno.test("missing signing key returns 503 ADMIN_SIGNING_KEY_MISSING", async () => {
  const scoped = createAdminCertificateHandler({
    adminClient: makeAdminClient(baseTables()) as any,
    authClient: makeAuthClient() as any,
    privateKeyPem: "",
    isConfigured: true,
  });
  const response = await scoped(requestFor({
    device_id: DEVICE_ID,
    public_key_hex: DEVICE_KEY.publicKeyHex,
    challenge: CHALLENGE,
  }));
  assertEquals(response.status, 503);
  assertEquals((await response.json()).code, "ADMIN_SIGNING_KEY_MISSING");
});

Deno.test("malformed PEM returns 500 ADMIN_SIGNING_KEY_INVALID without key material", async () => {
  const malformed = "-----BEGIN PRIVATE KEY-----\nnot a real key\n-----END PRIVATE KEY-----";
  const scoped = createAdminCertificateHandler({
    adminClient: makeAdminClient(baseTables()) as any,
    authClient: makeAuthClient() as any,
    privateKeyPem: malformed,
    isConfigured: true,
  });
  const response = await scoped(requestFor({
    device_id: DEVICE_ID,
    public_key_hex: DEVICE_KEY.publicKeyHex,
    challenge: CHALLENGE,
  }));
  assertEquals(response.status, 500);
  const body = await response.json();
  assertEquals(body.code, "ADMIN_SIGNING_KEY_INVALID");
  assert(!JSON.stringify(body).includes("not a real key"));
  assert(!JSON.stringify(body).includes("BEGIN PRIVATE KEY"));
});

Deno.test("missing policy version returns 503 ADMIN_POLICY_UNAVAILABLE", async () => {
  const client = makeAdminClient(baseTables({
    aquasense_device_policy_versions: { single: { data: null, error: null } },
  }));
  const scoped = createAdminCertificateHandler({
    adminClient: client as any,
    authClient: makeAuthClient() as any,
    privateKeyPem: SERVER_KEY.privateKeyPem,
    isConfigured: true,
  });
  const response = await scoped(requestFor({
    device_id: DEVICE_ID,
    public_key_hex: DEVICE_KEY.publicKeyHex,
    challenge: CHALLENGE,
  }));
  assertEquals(response.status, 503);
  assertEquals((await response.json()).code, "ADMIN_POLICY_UNAVAILABLE");
});

Deno.test("first enrollment without a registered key succeeds", async () => {
  const client = makeAdminClient(baseTables({
    aquasense_admin_signing_keys: {
      single: { data: null, error: null },
      list: [{ user_id: ADMIN_ID, public_key_hex: DEVICE_KEY.publicKeyHex }],
    },
  }));
  const scoped = createAdminCertificateHandler({
    adminClient: client as any,
    authClient: makeAuthClient() as any,
    privateKeyPem: SERVER_KEY.privateKeyPem,
    isConfigured: true,
  });
  const response = await scoped(requestFor({
    device_id: DEVICE_ID,
    public_key_hex: DEVICE_KEY.publicKeyHex,
    challenge: CHALLENGE,
  }));
  assertEquals(response.status, 200);
  assert((await response.json()).certificate);
});

Deno.test("unauthenticated and non-POST requests are rejected", async () => {
  const anonymous = await createAdminCertificateHandler({
    adminClient: makeAdminClient(baseTables()) as any,
    authClient: makeAuthClient() as any,
    privateKeyPem: SERVER_KEY.privateKeyPem,
    isConfigured: true,
  })(new Request("https://example.com/", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  }));
  assertEquals(anonymous.status, 401);
  assertEquals((await anonymous.json()).code, "UNAUTHENTICATED");

  const get = await handler(new Request("https://example.com/", { method: "GET" }));
  assertEquals(get.status, 405);
});

Deno.test("unverified accounts and non-Owners cannot authorize BLE control", async () => {
  const unverified = await createAdminCertificateHandler({
    adminClient: makeAdminClient(baseTables()) as any,
    authClient: makeAuthClient({ id: ADMIN_ID, email_confirmed_at: null }) as any,
    privateKeyPem: SERVER_KEY.privateKeyPem,
    isConfigured: true,
  })(requestFor({
    device_id: DEVICE_ID,
    public_key_hex: DEVICE_KEY.publicKeyHex,
    challenge: CHALLENGE,
  }));
  assertEquals(unverified.status, 403);
  assertEquals((await unverified.json()).code, "EMAIL_UNVERIFIED");

  const nonOwner = await createAdminCertificateHandler({
    adminClient: makeAdminClient(baseTables({
      aquasense_device_owners: {
        single: { data: { user_id: "c0894a42-4674-4a2d-b6ad-85d33db7fe38" }, error: null },
      },
    })) as any,
    authClient: makeAuthClient() as any,
    privateKeyPem: SERVER_KEY.privateKeyPem,
    isConfigured: true,
  })(requestFor({
    device_id: DEVICE_ID,
    public_key_hex: DEVICE_KEY.publicKeyHex,
    challenge: CHALLENGE,
  }));
  assertEquals(nonOwner.status, 403);
  assertEquals((await nonOwner.json()).code, "ADMIN_ACCESS_REQUIRED");
});

Deno.test("unexpected failures do not leak the signing key", async () => {
  const scoped = createAdminCertificateHandler({
    adminClient: makeAdminClient(baseTables({
      aquasense_device_policy_versions: {
        single: async () => { throw new Error("db down"); },
      },
    })) as any,
    authClient: makeAuthClient() as any,
    privateKeyPem: SERVER_KEY.privateKeyPem,
    isConfigured: true,
  });
  const response = await scoped(requestFor({
    device_id: DEVICE_ID,
    public_key_hex: DEVICE_KEY.publicKeyHex,
    challenge: CHALLENGE,
  }));
  assertEquals(response.status, 500);
  const body = await response.json();
  assertEquals(body.code, "ADMIN_CERTIFICATE_ISSUE_FAILED");
  assert(!JSON.stringify(body).includes(SERVER_KEY.privateKeyPem));
});
