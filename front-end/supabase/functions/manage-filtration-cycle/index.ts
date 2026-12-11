import { createClient } from "@supabase/supabase-js";
import {
  canUseOwnerCredential,
  isSameCycleAuthorizationReplay,
  verifyAdminCycleAuthorization,
  type VerifiedCycleAuthorization,
} from "../_shared/adminCycleAuthorization.ts";
import { isActiveDevice } from "../_shared/deviceAuthorization.ts";

const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const adminCertificatePublicKeyHex = Deno.env.get("AQUASENSE_ADMIN_CERT_PUBLIC_KEY_HEX") || "";
const supabase = createClient(
  supabaseUrl,
  serviceRoleKey,
  { auth: { persistSession: false, autoRefreshToken: false } },
);

const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-device-id, x-device-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_REQUEST_BYTES = 16_384;

function respond(body: object, status = 200) {
  return Response.json(body, { status, headers });
}

function constantTimeEqual(left: string, right: string) {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let i = 0; i < left.length; i++) difference |= left.charCodeAt(i) ^ right.charCodeAt(i);
  return difference === 0;
}

async function hashSecret(secret: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret.trim()));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers });
  if (request.method !== "POST") return respond({ error: "Method not allowed" }, 405);
  if (!supabaseUrl || !serviceRoleKey || !/^[0-9a-f]{128}$/i.test(adminCertificatePublicKeyHex)) {
    return respond({ error: "Cycle authorization is not configured" }, 503);
  }

  try {
    const deviceId = request.headers.get("x-device-id")?.trim() || "";
    const deviceSecret = request.headers.get("x-device-secret")?.trim() || "";
    if (!UUID_V4_RE.test(deviceId) || !deviceSecret) return respond({ error: "Device credentials required" }, 401);

    const { data: device, error: lookupError } = await supabase
      .from("devices").select("id, device_key_hash, is_active").eq("id", deviceId).maybeSingle();
    if (lookupError) throw lookupError;
    if (!device || !constantTimeEqual(await hashSecret(deviceSecret), String(device.device_key_hash || "").toLowerCase())) {
      return respond({ error: "Invalid device credentials" }, 401);
    }
    if (!isActiveDevice(device)) return respond({ error: "Device is inactive" }, 403);

    const text = await request.text();
    if (new TextEncoder().encode(text).byteLength > MAX_REQUEST_BYTES) {
      return respond({ error: "Request body is too large" }, 413);
    }
    const body = JSON.parse(text);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return respond({ error: "Invalid request body" }, 400);
    }
    const action = body?.action;
    const cycleId = body?.cycle_id;
    const operationId = body?.operation_id;
    if (!body || !["start", "complete", "cancel"].includes(action) || !UUID_V4_RE.test(operationId || "")) {
      return respond({ error: "Invalid cycle action or operation ID" }, 400);
    }
    if (action !== "start" && (typeof cycleId !== "string" || !UUID_V4_RE.test(cycleId))) {
      return respond({ error: "A valid cycle_id is required" }, 400);
    }

    let verified: VerifiedCycleAuthorization;
    try {
      verified = await verifyAdminCycleAuthorization({
        packet: body.admin_authorization,
        deviceId,
        action,
        cycleId: action === "start" ? null : cycleId,
        operationId,
        serverPublicKeyHex: adminCertificatePublicKeyHex,
      });
    } catch {
      return respond({ error: "Admin certificate or cycle signature is invalid" }, 401);
    }

    const { data: owner, error: ownerError } = await supabase
      .from("aquasense_device_owners")
      .select("user_id")
      .eq("device_id", deviceId.toLowerCase())
      .eq("user_id", verified.userId)
      .maybeSingle();
    if (ownerError) throw ownerError;
    if (owner?.user_id?.toLowerCase() !== verified.userId.toLowerCase()) {
      return respond({ error: "Owner assignment is not active" }, 403);
    }

    const { data: authData, error: authError } = await supabase.auth.admin.getUserById(verified.userId);
    if (authError) throw authError;
    if (!authData.user?.email_confirmed_at) {
      return respond({ error: "The device Owner email is not verified" }, 403);
    }

    const { data: signingKey, error: signingKeyError } = await supabase
      .from("aquasense_admin_signing_keys")
      .select("public_key_hex, revoked_at")
      .eq("device_id", deviceId.toLowerCase())
      .eq("user_id", verified.userId)
      .maybeSingle();
    if (signingKeyError) throw signingKeyError;
    if (!canUseOwnerCredential(signingKey, verified.publicKeyHex)) {
      return respond({ error: "Owner signing key is not active" }, 403);
    }

    const { error: pruneError } = await supabase
      .from("aquasense_admin_cycle_authorizations")
      .delete()
      .lt("created_at", new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString());
    if (pruneError) throw pruneError;

    const replayRecord = {
      device_id: deviceId.toLowerCase(),
      challenge: verified.challenge,
      user_id: verified.userId,
      operation_id: operationId.toLowerCase(),
      action,
      cycle_id: action === "start" ? null : cycleId.toLowerCase(),
      command_hash: verified.commandHash,
    };
    const { error: replayInsertError } = await supabase
      .from("aquasense_admin_cycle_authorizations")
      .insert(replayRecord);
    if (replayInsertError) {
      if (replayInsertError.code !== "23505") throw replayInsertError;
      const { data: existingReplay, error: replayLookupError } = await supabase
        .from("aquasense_admin_cycle_authorizations")
        .select("user_id, operation_id, action, cycle_id, command_hash")
        .eq("device_id", replayRecord.device_id)
        .eq("challenge", verified.challenge)
        .maybeSingle();
      if (replayLookupError) throw replayLookupError;
      if (!isSameCycleAuthorizationReplay(existingReplay, replayRecord)) {
        return respond({ error: "Admin challenge replay was rejected" }, 409);
      }
    }

    const rpc = action === "start" ? "start_filtration_cycle"
      : action === "complete" ? "complete_filtration_cycle" : "cancel_filtration_cycle";
    const args = action === "start"
      ? {
        p_device_id: deviceId.toLowerCase(),
        p_admin_user_id: verified.userId,
        p_admin_public_key_hex: verified.publicKeyHex,
        p_operation_id: operationId.toLowerCase(),
      }
      : {
        p_device_id: deviceId.toLowerCase(),
        p_admin_user_id: verified.userId,
        p_admin_public_key_hex: verified.publicKeyHex,
        p_cycle_id: cycleId.toLowerCase(),
        p_operation_id: operationId.toLowerCase(),
      };
    const { data, error } = await supabase.rpc(rpc, args);
    if (error) {
      console.error("Cycle operation failed", { action, code: error.code });
      return respond({ error: "Cycle operation could not be completed" }, 409);
    }
    return respond({ success: true, action, cycle: data });
  } catch (error) {
    console.error("Cycle endpoint authorization failed", {
      code: error && typeof error === "object" && "code" in error ? error.code : undefined,
      message: error instanceof Error ? error.message : undefined,
    });
    return respond({ error: "Cycle operation could not be completed" }, 500);
  }
});
