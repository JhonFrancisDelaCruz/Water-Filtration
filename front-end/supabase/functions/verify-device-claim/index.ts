import { createClient } from "npm:@supabase/supabase-js@2";
import {
  constantTimeEqualHex,
  isSha256Hex,
  isUuidV4,
  sha256Hex,
} from "../_shared/deviceClaim.ts";

const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const adminClient = createClient(supabaseUrl, serviceRoleKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, x-client-info, content-type, x-device-id, x-device-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function respond(body: unknown, status = 200) {
  return Response.json(body, { status, headers: corsHeaders });
}

async function handle(request: Request) {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return respond({ error: "Method not allowed" }, 405);
  if (!supabaseUrl || !serviceRoleKey) {
    return respond({ error: "Device verification is not configured" }, 503);
  }

  const deviceId = request.headers.get("x-device-id")?.trim().toLowerCase() || "";
  const deviceSecret = request.headers.get("x-device-secret")?.trim() || "";
  if (!isUuidV4(deviceId) || !deviceSecret) {
    return respond({ error: "Device credentials are required" }, 401);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return respond({ error: "Invalid JSON request body" }, 400);
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return respond({ error: "Invalid device verification request" }, 400);
  }
  const input = body as Record<string, unknown>;
  const claimId = typeof input.claim_id === "string" ? input.claim_id.toLowerCase() : "";
  const challenge = typeof input.challenge === "string" ? input.challenge.toLowerCase() : "";
  const bleSessionChallenge = typeof input.ble_session_challenge === "string"
    ? input.ble_session_challenge.toLowerCase()
    : "";
  if (!isUuidV4(claimId) || !isSha256Hex(challenge) ||
      !/^[0-9a-f]{32}$/.test(bleSessionChallenge)) {
    return respond({ error: "Invalid device verification challenge" }, 400);
  }

  try {
    const { data: device, error: deviceError } = await adminClient
      .from("devices")
      .select("device_key_hash,is_active")
      .eq("id", deviceId)
      .maybeSingle();
    if (deviceError) throw deviceError;
    if (!device || device.is_active !== true) {
      return respond({ error: "Device verification failed" }, 401);
    }

    const submittedSecretHash = await sha256Hex(deviceSecret);
    const storedSecretHash = String(device.device_key_hash || "").toLowerCase();
    if (!constantTimeEqualHex(submittedSecretHash, storedSecretHash)) {
      return respond({ error: "Device verification failed" }, 401);
    }

    const { data: verified, error: verifyError } = await adminClient.rpc(
      "verify_aquasense_device_claim",
      {
        p_claim_id: claimId,
        p_device_id: deviceId,
        p_challenge_hash: await sha256Hex(challenge),
        p_ble_session_hash: await sha256Hex(bleSessionChallenge),
      },
    );
    if (verifyError) throw verifyError;
    if (verified !== true) {
      return respond({ error: "Device verification failed or the challenge expired" }, 409);
    }
    return respond({ verified: true });
  } catch (error) {
    console.error("Device claim proof could not be verified", {
      code: error && typeof error === "object" && "code" in error ? error.code : undefined,
    });
    return respond({ error: "Device verification could not be completed" }, 500);
  }
}

Deno.serve(handle);
