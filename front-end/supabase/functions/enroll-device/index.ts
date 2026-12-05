import { createClient } from "npm:@supabase/supabase-js@2";
import { isUuid } from "../_shared/deviceAuthorization.ts";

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
  "Access-Control-Allow-Headers": "authorization, apikey, x-client-info, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function respond(body: unknown, status = 200) {
  return Response.json(body, { status, headers: corsHeaders });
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

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return respond({ error: "Method not allowed" }, 405);
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    return respond({ error: "Device enrollment is not configured" }, 503);
  }

  let user;
  try {
    user = await authenticate(request);
  } catch (error) {
    console.error("Enrollment operator authentication failed", error);
    return respond({ error: "Enrollment access could not be verified" }, 503);
  }
  if (!user) return respond({ error: "A valid authenticated session is required" }, 401);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return respond({ error: "Invalid JSON request body" }, 400);
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return respond({ error: "Invalid enrollment request" }, 400);
  }

  const input = body as Record<string, unknown>;
  if ("role" in input || "user_id" in input || "device_secret" in input ||
      "service_role_key" in input) {
    return respond({ error: "Roles, owners, and device secrets are not accepted" }, 400);
  }
  const deviceId = input.device_id === undefined ? crypto.randomUUID() : input.device_id;
  const deviceName = typeof input.device_name === "string" ? input.device_name.trim() : "";
  const deviceKeyHash = typeof input.device_key_hash === "string"
    ? input.device_key_hash.toLowerCase()
    : "";
  if (!isUuid(deviceId) || !deviceName || deviceName.length > 80 ||
      !/^[0-9a-f]{64}$/.test(deviceKeyHash)) {
    return respond({ error: "A valid device ID, name, and SHA-256 key hash are required" }, 400);
  }

  try {
    const { data: operator, error: operatorError } = await adminClient
      .from("aquasense_enrollment_operators")
      .select("enabled")
      .eq("user_id", user.id)
      .maybeSingle();
    if (operatorError) throw operatorError;
    if (operator?.enabled !== true) {
      return respond({ error: "Trusted enrollment-operator access is required" }, 403);
    }

    const { data, error } = await adminClient.rpc("enroll_aquasense_device", {
      p_device_id: deviceId,
      p_device_name: deviceName,
      p_device_key_hash: deviceKeyHash,
      p_enrolled_by: user.id,
    });
    if (error) {
      if (error.code === "23505") return respond({ error: "That device identity is already registered" }, 409);
      throw error;
    }
    if (typeof data !== "string" || data.toLowerCase() !== deviceId.toLowerCase()) {
      throw new Error("Enrollment result did not match the requested device identity");
    }

    return respond({
      device_id: deviceId.toLowerCase(),
      qr_payload: deviceId.toLowerCase(),
    }, 201);
  } catch (error) {
    console.error("Device enrollment failed", {
      code: error && typeof error === "object" && "code" in error ? error.code : undefined,
    });
    return respond({ error: "Device enrollment could not be completed" }, 500);
  }
});
