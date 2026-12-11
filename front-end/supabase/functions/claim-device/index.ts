import { createClient } from "npm:@supabase/supabase-js@2";
import {
  createDeviceClaimChallenge,
  deviceClaimRpcStatus,
  isUuidV4,
  sha256Hex,
} from "../_shared/deviceClaim.ts";

const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
const anonKey = Deno.env.get("SUPABASE_ANON_KEY") || "";
const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const authClient = createClient(supabaseUrl, anonKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const adminClient = createClient(supabaseUrl, serviceRoleKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, apikey, x-client-info, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function respond(body: unknown, status = 200) {
  return Response.json(body, { status, headers: corsHeaders });
}

async function authenticate(request: Request) {
  const match = /^Bearer\s+(.+)$/i.exec(
    request.headers.get("authorization") || "",
  );
  if (!match) return null;
  const { data, error } = await authClient.auth.getUser(match[1]);
  if (error) {
    if (error.status === 401) return null;
    throw error;
  }
  return data.user || null;
}

async function accountOwnershipConflict(userId: string) {
  try {
    const { data, error } = await adminClient
      .from("aquasense_device_owners")
      .select("device_id")
      .eq("user_id", userId)
      .limit(1)
      .maybeSingle();
    if (error) {
      console.error("Could not verify the account device limit", {
        code: error.code,
      });
      return respond({
        error: "The account device limit could not be verified",
      }, 503);
    }
    if (data) {
      return respond({
        error: "Each AquaSense account can register one device.",
      }, 409);
    }
    return null;
  } catch (error) {
    console.error("Could not verify the account device limit", {
      message: error instanceof Error ? error.message : "Unknown error",
    });
    return respond(
      { error: "The account device limit could not be verified" },
      503,
    );
  }
}

async function handle(request: Request) {
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (request.method !== "POST") {
    return respond({ error: "Method not allowed" }, 405);
  }
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    return respond({ error: "Device registration is not configured" }, 503);
  }

  let user;
  try {
    user = await authenticate(request);
  } catch {
    return respond({ error: "Account verification is unavailable" }, 503);
  }
  if (!user) {
    return respond({ error: "A valid authenticated session is required" }, 401);
  }
  if (!user.email_confirmed_at) {
    return respond(
      { error: "Verify your email before registering a device" },
      403,
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return respond({ error: "Invalid JSON request body" }, 400);
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return respond({ error: "Invalid device registration request" }, 400);
  }
  const input = body as Record<string, unknown>;
  if (
    "user_id" in input || "role" in input || "device_secret" in input ||
    "device_key_hash" in input || "owner_id" in input
  ) {
    return respond({
      error: "Ownership and device credentials are verified by the server",
    }, 400);
  }

  const action = input.action;
  const deviceId = typeof input.device_id === "string"
    ? input.device_id.toLowerCase()
    : "";
  if (!isUuidV4(deviceId)) {
    return respond({ error: "A valid device ID is required" }, 400);
  }

  if (action === "lookup") {
    const { data: device, error: deviceError } = await adminClient
      .from("devices")
      .select("id,device_name,is_active")
      .eq("id", deviceId)
      .maybeSingle();
    if (deviceError) {
      console.error("Could not look up device inventory", {
        code: deviceError.code,
      });
      return respond({ error: "Device inventory could not be checked" }, 503);
    }
    if (!device) {
      return respond({
        error:
          "Device not registered in AquaSense inventory. Please contact the administrator.",
        code: "DEVICE_NOT_PROVISIONED",
      }, 404);
    }
    if (device.is_active !== true) {
      return respond({
        error: "This AquaSense device is inactive.",
        code: "DEVICE_INACTIVE",
      }, 409);
    }

    const { data: owner, error: ownerError } = await adminClient
      .from("aquasense_device_owners")
      .select("user_id")
      .eq("device_id", deviceId)
      .maybeSingle();
    if (ownerError) throw ownerError;
    if (owner?.user_id) {
      const ownedByCurrentUser =
        owner.user_id.toLowerCase() === user.id.toLowerCase();
      return respond({
        device_id: deviceId,
        device_name: device.device_name,
        active: true,
        owned: true,
        owned_by_current_user: ownedByCurrentUser,
        error: ownedByCurrentUser
          ? "This device is already registered to your account."
          : "This device is already owned by another account.",
        code: ownedByCurrentUser
          ? "DEVICE_ALREADY_REGISTERED"
          : "DEVICE_ALREADY_OWNED",
      }, ownedByCurrentUser ? 200 : 409);
    }

    return respond({
      device_id: deviceId,
      device_name: device.device_name,
      active: true,
      owned: false,
      owned_by_current_user: false,
    });
  }

  if (action === "qr_claim") {
    const ownershipConflict = await accountOwnershipConflict(user.id);
    if (ownershipConflict) return ownershipConflict;

    const claimToken = typeof input.claim_token === "string"
      ? input.claim_token.trim().toLowerCase()
      : "";
    const deviceName = typeof input.device_name === "string"
      ? input.device_name.trim()
      : "";
    if (
      !/^[0-9a-f]{64}$/.test(claimToken) ||
      !deviceName ||
      deviceName.length > 80
    ) {
      return respond({
        error: "A valid QR claim credential and device name are required",
        code: "QR_CLAIM_INVALID",
      }, 400);
    }

    const { data, error } = await adminClient.rpc(
      "claim_aquasense_device_by_qr",
      {
        p_device_id: deviceId,
        p_user_id: user.id,
        p_device_name: deviceName,
        p_claim_token_hash: await sha256Hex(claimToken),
      },
    );
    if (error) {
      const message = String(error.message || "").toLowerCase();
      if (message.includes("device_already_claimed")) {
        return respond({
          error: "This device is already owned by another account.",
          code: "DEVICE_ALREADY_OWNED",
        }, 409);
      }
      if (message.includes("account_already_has_device")) {
        return respond({
          error: "Your account already has a registered AquaSense device.",
          code: "ACCOUNT_DEVICE_LIMIT",
        }, 409);
      }
      if (message.includes("qr_claim_invalid")) {
        return respond({
          error: "The QR claim credential is invalid.",
          code: "QR_CLAIM_INVALID",
        }, 409);
      }
      if (message.includes("qr_claim_expired")) {
        return respond({
          error: "The QR claim credential is expired or has already been used.",
          code: "QR_CLAIM_EXPIRED",
        }, 409);
      }
      if (message.includes("qr_device_unavailable")) {
        return respond({
          error: "This device is not active or is not provisioned.",
          code: "DEVICE_NOT_PROVISIONED",
        }, 409);
      }
      console.error("QR ownership claim failed", { code: error.code });
      return respond({
        error: "Device registration could not be completed.",
        code: "CLAIM_FAILED",
      }, 500);
    }

    if (String(data || "").toLowerCase() !== deviceId) {
      return respond({
        error: "The server did not confirm the device registration.",
        code: "CLAIM_FAILED",
      }, 500);
    }

    return respond({
      device_id: deviceId,
      device_name: deviceName,
    }, 200);
  }

  if (action === "start") {
    const ownershipConflict = await accountOwnershipConflict(user.id);
    if (ownershipConflict) return ownershipConflict;
    const bleSessionChallenge = typeof input.ble_session_challenge === "string"
      ? input.ble_session_challenge.toLowerCase()
      : "";
    if (!/^[0-9a-f]{32}$/.test(bleSessionChallenge)) {
      return respond({
        error: "The active Bluetooth pairing session could not be verified",
      }, 400);
    }
    const challenge = createDeviceClaimChallenge();
    const { data, error } = await adminClient.rpc(
      "create_aquasense_device_claim_challenge",
      {
        p_device_id: deviceId,
        p_user_id: user.id,
        p_challenge_hash: await sha256Hex(challenge),
        p_ble_session_hash: await sha256Hex(bleSessionChallenge),
      },
    );
    if (error) {
      const status = deviceClaimRpcStatus(error);
      if (status === 500) {
        console.error("Could not start device claim", { code: error.code });
        return respond(
          { error: "Device verification could not be started" },
          500,
        );
      }
      return respond({
        error: status === 429
          ? "Too many verification attempts. Wait before requesting a new pairing challenge."
          : "This device cannot be registered. It may already be registered or unavailable.",
      }, status);
    }

    const row = Array.isArray(data) ? data[0] : data;
    if (
      !isUuidV4(row?.claim_id) || !Number.isFinite(Date.parse(row?.expires_at))
    ) {
      console.error("Device claim challenge RPC returned an invalid result");
      return respond(
        { error: "Device verification could not be started" },
        500,
      );
    }
    return respond({
      claim_id: row.claim_id.toLowerCase(),
      challenge,
      expires_at: row.expires_at,
    });
  }

  if (action === "claim") {
    const ownershipConflict = await accountOwnershipConflict(user.id);
    if (ownershipConflict) return ownershipConflict;
    const claimId = typeof input.claim_id === "string"
      ? input.claim_id.toLowerCase()
      : "";
    const deviceName = typeof input.device_name === "string"
      ? input.device_name.trim()
      : "";
    if (!isUuidV4(claimId) || !deviceName || deviceName.length > 80) {
      return respond({
        error: "A valid verification challenge and device name are required",
      }, 400);
    }
    const { data, error } = await adminClient.rpc("claim_aquasense_device", {
      p_claim_id: claimId,
      p_device_id: deviceId,
      p_user_id: user.id,
      p_device_name: deviceName,
    });
    if (error) {
      const status = deviceClaimRpcStatus(error);
      if (status === 500) {
        console.error("Could not complete device claim", { code: error.code });
        return respond(
          { error: "Device registration could not be completed" },
          500,
        );
      }
      return respond({
        error: status === 429
          ? "Too many verification attempts. Wait before retrying."
          : "Device verification failed or this device is already registered.",
      }, status);
    }
    if (String(data || "").toLowerCase() !== deviceId) {
      console.error("Device claim RPC returned an unexpected device identity");
      return respond(
        { error: "Device registration could not be completed" },
        500,
      );
    }
    return respond({ device_id: deviceId, device_name: deviceName });
  }

  return respond({ error: "Unsupported device registration action" }, 400);
}

Deno.serve(handle);
