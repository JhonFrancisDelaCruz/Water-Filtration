import { createClient } from "npm:@supabase/supabase-js@2";
import {
  ADMIN_CERTIFICATE_MAX_LIFETIME_SECONDS,
  canonicalAdminPolicyEntries,
  isUuid,
  makeAdminCertificate,
  signAdminPolicyProof,
  signAdminPolicyProofV2,
  signTrustedTimeProof,
  MAX_ACTIVE_ADMIN_KEYS,
} from "./certificate.ts";
import { getDeviceRole } from "../_shared/deviceAuthorization.ts";

const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
const anonKey = Deno.env.get("SUPABASE_ANON_KEY") || "";
const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const privateKeyPem = Deno.env.get("AQUASENSE_ADMIN_CERT_SIGNING_PRIVATE_KEY") || "";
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

function pemBytes(pem: string) {
  const base64 = pem
    .replace(/-----BEGIN PRIVATE KEY-----/g, "")
    .replace(/-----END PRIVATE KEY-----/g, "")
    .replace(/\s/g, "");
  const binary = atob(base64);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

async function authenticate(request: Request) {
  const match = /^Bearer\s+(.+)$/i.exec(request.headers.get("authorization") || "");
  if (!match) return null;
  const { data, error } = await authClient.auth.getUser(match[1]);
  if (error) {
    if (error.status === 401) return null;
    throw error;
  }
  return data.user || null;
}

async function loadOrRegisterKey(deviceId: string, userId: string, publicKeyHex: string) {
  const { data: current, error: lookupError } = await adminClient
    .from("aquasense_admin_signing_keys")
    .select("public_key_hex, revoked_at")
    .eq("device_id", deviceId)
    .eq("user_id", userId)
    .maybeSingle();
  if (lookupError) throw lookupError;
  if (current?.revoked_at) throw new Error("ADMIN_KEY_REVOKED");
  if (current) {
    if (current.public_key_hex !== publicKeyHex) throw new Error("ADMIN_KEY_MISMATCH");
    return;
  }

  const { error: insertError } = await adminClient
    .from("aquasense_admin_signing_keys")
    .insert({ device_id: deviceId, user_id: userId, public_key_hex: publicKeyHex });
  if (!insertError) return;
  if (insertError.code !== "23505") throw insertError;

  const { data: concurrent, error: concurrentError } = await adminClient
    .from("aquasense_admin_signing_keys")
    .select("public_key_hex, revoked_at")
    .eq("device_id", deviceId)
    .eq("user_id", userId)
    .maybeSingle();
  if (concurrentError) throw concurrentError;
  if (concurrent?.revoked_at) throw new Error("ADMIN_KEY_REVOKED");
  if (concurrent?.public_key_hex !== publicKeyHex) throw new Error("ADMIN_KEY_MISMATCH");
}

async function loadPolicyVersion(deviceId: string) {
  const { data, error } = await adminClient
    .from("aquasense_device_policy_versions")
    .select("policy_version")
    .eq("device_id", deviceId)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new Error("ADMIN_POLICY_VERSION_MISSING");
  return String(data.policy_version);
}

async function loadStableAdminPolicy(deviceId: string) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const versionBefore = await loadPolicyVersion(deviceId);
    const { data: activeAdmins, error: adminError } = await adminClient
      .from("aquasense_device_access")
      .select("user_id")
      .eq("device_id", deviceId)
      .in("role", ["owner", "admin"])
      .order("user_id", { ascending: true });
    if (adminError) throw adminError;

    const adminUserIds = (activeAdmins || []).map((assignment) => assignment.user_id);
    let entries: Array<{ user_id: string; public_key_hex: string }> = [];
    if (adminUserIds.length) {
      const { data: keys, error: keyError } = await adminClient
        .from("aquasense_admin_signing_keys")
        .select("user_id, public_key_hex")
        .eq("device_id", deviceId)
        .in("user_id", adminUserIds)
        .is("revoked_at", null)
        .order("user_id", { ascending: true });
      if (keyError) throw keyError;
      entries = (keys || []).map((key) => ({
        user_id: key.user_id.toLowerCase(),
        public_key_hex: key.public_key_hex.toLowerCase(),
      }));
    }
    if (entries.length > MAX_ACTIVE_ADMIN_KEYS) {
      throw new Error("ADMIN_POLICY_TOO_LARGE");
    }

    const versionAfter = await loadPolicyVersion(deviceId);
    if (versionBefore === versionAfter) {
      return { version: versionAfter, entries };
    }
  }
  throw new Error("ADMIN_POLICY_CHANGING");
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return respond({ error: "Method not allowed" }, 405);
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    console.error("BLE Admin authorization is missing required server configuration");
    return respond({ error: "Admin authorization is not configured" }, 503);
  }

  let user;
  try {
    user = await authenticate(request);
  } catch (error) {
    console.error("Admin caller authentication failed", error);
    return respond({ error: "Owner session could not be verified" }, 503);
  }
  if (!user) return respond({ error: "A valid owner session is required" }, 401);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return respond({ error: "Invalid JSON request body" }, 400);
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return respond({ error: "Invalid request body" }, 400);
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
    return respond({ error: "Invalid device ID, challenge, or Admin public key" }, 400);
  }
  const normalizedDeviceId = deviceId.toLowerCase();

  try {
    const role = await getDeviceRole(() => adminClient
      .from("aquasense_device_access")
      .select("role")
      .eq("user_id", user.id)
      .eq("device_id", normalizedDeviceId)
      .maybeSingle());
    if (role !== "owner" && role !== "admin" && role !== "viewer") {
      return respond({ error: "Device access is required" }, 403);
    }
    if (operation === "check_access") {
      return respond({
        authorized: role === "owner" || role === "admin",
        role,
        device_id: normalizedDeviceId,
      });
    }
    if (role !== "owner" && role !== "admin") {
      return respond({ error: "Admin access is required for BLE authorization" }, 403);
    }
    if (!privateKeyPem) {
      console.error("BLE Admin authorization signing key is not configured");
      return respond({ error: "Admin authorization is not configured" }, 503);
    }
    const normalizedChallenge = (challenge as string).toLowerCase();

    const signingKey = await crypto.subtle.importKey(
      "pkcs8",
      pemBytes(privateKeyPem),
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["sign"],
    );

    let certificate: string | null = null;
    if (typeof publicKeyHex === "string") {
      try {
        await loadOrRegisterKey(normalizedDeviceId, user.id, publicKeyHex.toLowerCase());
        const now = Math.floor(Date.now() / 1000);
        certificate = await makeAdminCertificate(
          normalizedDeviceId,
          user.id,
          publicKeyHex.toLowerCase(),
          now - 60,
          now - 60 + ADMIN_CERTIFICATE_MAX_LIFETIME_SECONDS,
          signingKey,
        );
      } catch (error) {
        if (!(error instanceof Error) ||
            (error.message !== "ADMIN_KEY_REVOKED" && error.message !== "ADMIN_KEY_MISMATCH")) {
          throw error;
        }
      }
    }

    const policy = await loadStableAdminPolicy(normalizedDeviceId);
    const issuedAt = Math.floor(Date.now() / 1000);
    const timeSignature = await signTrustedTimeProof(
      normalizedDeviceId,
      normalizedChallenge,
      issuedAt,
      signingKey,
    );
    const multiAdmin = policy.entries.length > 1;
    const policyEntries = multiAdmin ? canonicalAdminPolicyEntries(policy.entries) : "";
    const policySignature = multiAdmin
      ? await signAdminPolicyProofV2(
        normalizedDeviceId,
        normalizedChallenge,
        policy.version,
        policyEntries,
        signingKey,
      )
      : await signAdminPolicyProof(
        normalizedDeviceId,
        normalizedChallenge,
        policy.version,
        policy.entries[0]?.user_id || ZERO_UUID,
        policy.entries[0]?.public_key_hex || ZERO_PUBLIC_KEY,
        signingKey,
      );

    return respond({
      role,
      certificate,
      time_proof: {
        issued_at: issuedAt,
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
    });
  } catch (error) {
    console.error("Could not issue BLE Admin certificate", error);
    return respond({ error: "Admin certificate could not be issued" }, 500);
  }
});
