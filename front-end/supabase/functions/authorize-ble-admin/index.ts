import { createClient } from "npm:@supabase/supabase-js@2";
import {
  ADMIN_CERTIFICATE_MAX_LIFETIME_SECONDS,
  canonicalAdminPolicyEntries,
  isUuid,
  makeAdminCertificate,
  signAdminPolicyProof,
  signAdminPolicyProofV2,
  signTrustedTimeProof,
  diagnoseP256SigningKey,
  importP256SigningKey,
  MAX_ACTIVE_ADMIN_KEYS,
} from "./certificate.ts";
import { isActiveDevice } from "../_shared/deviceAuthorization.ts";

const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
const anonKey = Deno.env.get("SUPABASE_ANON_KEY") || "";
const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const defaultPrivateKeyPem = Deno.env.get("AQUASENSE_ADMIN_CERT_SIGNING_PRIVATE_KEY") || "";
const ZERO_UUID = "00000000-0000-0000-0000-000000000000";
const ZERO_PUBLIC_KEY = "0".repeat(128);

const authClient = createClient(supabaseUrl, anonKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const adminClient = createClient(supabaseUrl, serviceRoleKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, x-client-info, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function respond(body: unknown, status = 200) {
  return Response.json(body, { status, headers: corsHeaders });
}

export class AdminCertificateError extends Error {
  code: string;
  status: number;

  constructor(code: string, message: string, status: number) {
    super(message);
    this.name = "AdminCertificateError";
    this.code = code;
    this.status = status;
  }
}

async function authenticate(request: Request, client: typeof authClient) {
  const match = /^Bearer\s+(.+)$/i.exec(request.headers.get("authorization") || "");
  if (!match) return null;
  const { data, error } = await client.auth.getUser(match[1]);
  if (error) {
    if (error.status === 401) return null;
    throw error;
  }
  return data.user || null;
}

async function loadOrRegisterKey(
  client: typeof adminClient,
  deviceId: string,
  userId: string,
  publicKeyHex: string,
) {
  const { data: current, error: lookupError } = await client
    .from("aquasense_admin_signing_keys")
    .select("public_key_hex, revoked_at")
    .eq("device_id", deviceId)
    .eq("user_id", userId)
    .maybeSingle();
  if (lookupError) throw lookupError;
  if (current?.revoked_at) {
    throw new AdminCertificateError(
      "ADMIN_KEY_REVOKED",
      "This device's Admin key has been revoked. Ask the device owner to re-enroll it.",
      409,
    );
  }
  if (current) {
    if (current.public_key_hex !== publicKeyHex) {
      throw new AdminCertificateError(
        "ADMIN_KEY_MISMATCH",
        "This device is registered with a different Admin key. Ask the device owner to re-enroll it.",
        409,
      );
    }
    return;
  }

  const { error: insertError } = await client
    .from("aquasense_admin_signing_keys")
    .insert({ device_id: deviceId, user_id: userId, public_key_hex: publicKeyHex });
  if (!insertError) return;
  if (insertError.code !== "23505") throw insertError;

  const { data: concurrent, error: concurrentError } = await client
    .from("aquasense_admin_signing_keys")
    .select("public_key_hex, revoked_at")
    .eq("device_id", deviceId)
    .eq("user_id", userId)
    .maybeSingle();
  if (concurrentError) throw concurrentError;
  if (concurrent?.revoked_at) {
    throw new AdminCertificateError(
      "ADMIN_KEY_REVOKED",
      "This device's Admin key has been revoked. Ask the device owner to re-enroll it.",
      409,
    );
  }
  if (concurrent?.public_key_hex !== publicKeyHex) {
    throw new AdminCertificateError(
      "ADMIN_KEY_MISMATCH",
      "This device is registered with a different Admin key. Ask the device owner to re-enroll it.",
      409,
    );
  }
}

async function loadPolicyVersion(client: typeof adminClient, deviceId: string) {
  const { data, error } = await client
    .from("aquasense_device_policy_versions")
    .select("policy_version")
    .eq("device_id", deviceId)
    .maybeSingle();
  if (error) throw error;
  if (!data) {
    throw new AdminCertificateError(
      "ADMIN_POLICY_UNAVAILABLE",
      "Admin policy is unavailable. Try again shortly.",
      503,
    );
  }
  return String(data.policy_version);
}

async function loadStableAdminPolicy(client: typeof adminClient, deviceId: string) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const versionBefore = await loadPolicyVersion(client, deviceId);
    const { data: owner, error: ownerError } = await client
      .from("aquasense_device_owners")
      .select("user_id")
      .eq("device_id", deviceId)
      .maybeSingle();
    if (ownerError) throw ownerError;

    let entries: Array<{ user_id: string; public_key_hex: string }> = [];
    if (owner?.user_id) {
      const { data: keys, error: keyError } = await client
        .from("aquasense_admin_signing_keys")
        .select("user_id, public_key_hex")
        .eq("device_id", deviceId)
        .eq("user_id", owner.user_id)
        .is("revoked_at", null)
        .order("user_id", { ascending: true });
      if (keyError) throw keyError;
      entries = (keys || []).map((key) => ({
        user_id: key.user_id.toLowerCase(),
        public_key_hex: key.public_key_hex.toLowerCase(),
      }));
    }
    if (entries.length > MAX_ACTIVE_ADMIN_KEYS) {
      throw new AdminCertificateError(
        "ADMIN_POLICY_TOO_LARGE",
        "This device has too many active Admin keys.",
        503,
      );
    }

    const versionAfter = await loadPolicyVersion(client, deviceId);
    if (versionBefore === versionAfter) {
      return { version: versionAfter, entries };
    }
  }
  throw new AdminCertificateError(
    "ADMIN_POLICY_UNAVAILABLE",
    "Admin policy is changing. Try again shortly.",
    503,
  );
}

export type AdminCertificateDeps = {
  adminClient: typeof adminClient;
  authClient: typeof authClient;
  privateKeyPem: string;
  isConfigured: boolean;
};

export async function issueAdminCertificate({
  adminClient: client,
  user,
  deviceId,
  publicKeyHex,
  challenge,
  privateKeyPem: keyPem,
  now = Math.floor(Date.now() / 1000),
}: {
  adminClient: typeof adminClient;
  user: { id: string };
  deviceId: string;
  publicKeyHex?: string;
  challenge: string;
  privateKeyPem: string;
  now?: number;
}) {
  const { data: device, error: deviceError } = await client
    .from("devices")
    .select("is_active")
    .eq("id", deviceId)
    .maybeSingle();
  if (deviceError) throw deviceError;
  if (!isActiveDevice(device)) {
    throw new AdminCertificateError("DEVICE_INACTIVE", "Device is inactive.", 403);
  }

  const { data: owner, error: ownerError } = await client
    .from("aquasense_device_owners")
    .select("user_id")
    .eq("device_id", deviceId)
    .maybeSingle();
  if (ownerError) throw ownerError;
  if (owner?.user_id?.toLowerCase() !== user.id.toLowerCase()) {
    throw new AdminCertificateError(
      "ADMIN_ACCESS_REQUIRED",
      "Owner access is required for BLE authorization.",
      403,
    );
  }
  if (!keyPem) {
    throw new AdminCertificateError(
      "ADMIN_SIGNING_KEY_MISSING",
      "Admin authorization is not configured.",
      503,
    );
  }

  let signingKey: CryptoKey;
  try {
    signingKey = await importP256SigningKey(keyPem);
  } catch {
    const diagnostic = await diagnoseP256SigningKey(keyPem);
    console.error("ADMIN_SIGNING_KEY_INVALID diagnostic", diagnostic);
    throw new AdminCertificateError(
      "ADMIN_SIGNING_KEY_INVALID",
      "Admin signing key is not configured correctly.",
      500,
    );
  }

  let certificate: string | null = null;
  if (typeof publicKeyHex === "string") {
    await loadOrRegisterKey(client, deviceId, user.id, publicKeyHex.toLowerCase());
    certificate = await makeAdminCertificate(
      deviceId,
      user.id,
      publicKeyHex.toLowerCase(),
      now - 60,
      now - 60 + ADMIN_CERTIFICATE_MAX_LIFETIME_SECONDS,
      signingKey,
    );
  }

  const policy = await loadStableAdminPolicy(client, deviceId);
  if (policy.entries.length === 0) {
    throw new AdminCertificateError(
      "ADMIN_POLICY_UNAVAILABLE",
      "This device has no Admin keys. Ask the device owner to enroll one.",
      503,
    );
  }
  const timeSignature = await signTrustedTimeProof(deviceId, challenge, now, signingKey);
  const multiAdmin = policy.entries.length > 1;
  const policyEntries = multiAdmin ? canonicalAdminPolicyEntries(policy.entries) : "";
  const policySignature = multiAdmin
    ? await signAdminPolicyProofV2(
      deviceId,
      challenge,
      policy.version,
      policyEntries,
      signingKey,
    )
    : await signAdminPolicyProof(
      deviceId,
      challenge,
      policy.version,
      policy.entries[0]?.user_id || ZERO_UUID,
      policy.entries[0]?.public_key_hex || ZERO_PUBLIC_KEY,
      signingKey,
    );

  return {
    role: "owner",
    certificate,
    time_proof: {
      issued_at: now,
      signature_hex: timeSignature,
    },
    policy: {
      format: multiAdmin ? "v2" : "v1",
      version: policy.version,
      ...(multiAdmin
        ? { admin_keys: policy.entries }
        : {
          admin_user_id: policy.entries[0]?.user_id || ZERO_UUID,
          admin_public_key_hex: policy.entries[0]?.public_key_hex || ZERO_PUBLIC_KEY,
        }),
      signature_hex: policySignature,
    },
  };
}

export function createAdminCertificateHandler(deps: AdminCertificateDeps) {
  return async (request: Request) => {
    if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
    if (request.method !== "POST") return respond({ error: "Method not allowed" }, 405);
    if (!deps.isConfigured) {
      console.error("BLE Admin authorization is missing required server configuration");
      return respond({ error: "Admin authorization is not configured", code: "CONFIGURATION_MISSING" }, 503);
    }

    let user;
    try {
      user = await authenticate(request, deps.authClient);
    } catch {
      return respond({ error: "Owner session could not be verified", code: "AUTH_UNAVAILABLE" }, 503);
    }
    if (!user) return respond({ error: "A valid owner session is required", code: "UNAUTHENTICATED" }, 401);
    if (!user.email_confirmed_at) {
      return respond({ error: "Verify your email before using device authorization", code: "EMAIL_UNVERIFIED" }, 403);
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return respond({ error: "Invalid JSON request body", code: "INVALID_BODY" }, 400);
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return respond({ error: "Invalid request body", code: "INVALID_BODY" }, 400);
    }
    const requestBody = body as Record<string, unknown>;
    const deviceId = requestBody.device_id;
    const publicKeyHex = requestBody.public_key_hex;
    const challenge = requestBody.challenge;
    const operation = requestBody.operation;
    if (!isUuid(deviceId) ||
      (publicKeyHex !== undefined &&
        (typeof publicKeyHex !== "string" || !/^[0-9a-f]{128}$/i.test(publicKeyHex))) ||
      (operation !== undefined && operation !== "check_access") ||
      (operation !== "check_access" &&
        (typeof challenge !== "string" || !/^[0-9a-f]{32}$/i.test(challenge)))) {
      return respond(
        { error: "Invalid device ID, challenge, or Admin public key", code: "INVALID_REQUEST" },
        400,
      );
    }
    const normalizedDeviceId = deviceId.toLowerCase();

    try {
      if (operation === "check_access") {
        const { data: device, error: deviceError } = await deps.adminClient
          .from("devices")
          .select("is_active")
          .eq("id", normalizedDeviceId)
          .maybeSingle();
        if (deviceError) throw deviceError;
        if (!isActiveDevice(device)) {
          return respond({ error: "Device is inactive", code: "DEVICE_INACTIVE" }, 403);
        }
        const { data: owner, error: ownerError } = await deps.adminClient
          .from("aquasense_device_owners")
          .select("user_id")
          .eq("device_id", normalizedDeviceId)
          .maybeSingle();
        if (ownerError) throw ownerError;
        if (owner?.user_id?.toLowerCase() !== user.id.toLowerCase()) {
          return respond({ error: "Device ownership is required", code: "DEVICE_ACCESS_REQUIRED" }, 403);
        }
        return respond({
          owned: true,
          device_id: normalizedDeviceId,
        });
      }

      const result = await issueAdminCertificate({
        adminClient: deps.adminClient,
        user,
        deviceId: normalizedDeviceId,
        publicKeyHex: typeof publicKeyHex === "string" ? publicKeyHex : undefined,
        challenge: challenge as string,
        privateKeyPem: deps.privateKeyPem,
      });
      return respond(result);
    } catch (error) {
      if (error instanceof AdminCertificateError) {
        return respond({ error: error.message, code: error.code }, error.status);
      }
      console.error("Could not issue BLE Admin certificate", error instanceof Error ? error.name : "Unknown");
      return respond(
        { error: "Admin certificate could not be issued.", code: "ADMIN_CERTIFICATE_ISSUE_FAILED" },
        500,
      );
    }
  };
}

export const adminCertificateHandler = createAdminCertificateHandler({
  adminClient,
  authClient,
  privateKeyPem: defaultPrivateKeyPem,
  isConfigured: Boolean(supabaseUrl && anonKey && serviceRoleKey),
});

if (Deno.env.get("AQUASENSE_ADMIN_CERT_TEST") !== "1") {
  Deno.serve(adminCertificateHandler);
}
