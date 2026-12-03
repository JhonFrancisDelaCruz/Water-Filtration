import { createClient } from "npm:@supabase/supabase-js@2";

const supabase = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false, autoRefreshToken: false } },
);

const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-device-id, x-device-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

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

  try {
    const deviceId = request.headers.get("x-device-id")?.trim() || "";
    const deviceSecret = request.headers.get("x-device-secret")?.trim() || "";
    if (!UUID_V4_RE.test(deviceId) || !deviceSecret) return respond({ error: "Device credentials required" }, 401);

    const { data: device, error: lookupError } = await supabase
      .from("devices").select("id, device_key_hash").eq("id", deviceId).maybeSingle();
    if (lookupError) throw lookupError;
    if (!device || !constantTimeEqual(await hashSecret(deviceSecret), String(device.device_key_hash || "").toLowerCase())) {
      return respond({ error: "Invalid device credentials" }, 401);
    }

    const body = await request.json();
    const action = body?.action;
    const cycleId = body?.cycle_id;
    const operationId = body?.operation_id;
    if (!body || !["start", "complete", "cancel"].includes(action) || !UUID_V4_RE.test(operationId || "")) {
      return respond({ error: "Invalid cycle action or operation ID" }, 400);
    }
    if (action !== "start" && (typeof cycleId !== "string" || !UUID_V4_RE.test(cycleId))) {
      return respond({ error: "A valid cycle_id is required" }, 400);
    }

    const rpc = action === "start" ? "start_filtration_cycle"
      : action === "complete" ? "complete_filtration_cycle" : "cancel_filtration_cycle";
    const args = action === "start"
      ? { p_device_id: deviceId, p_operation_id: operationId }
      : { p_device_id: deviceId, p_cycle_id: cycleId, p_operation_id: operationId };
    const { data, error } = await supabase.rpc(rpc, args);
    if (error) {
      console.error("Cycle operation failed", { action, code: error.code });
      return respond({ error: "Cycle operation could not be completed" }, 409);
    }
    return respond({ success: true, action, cycle: data });
  } catch (error) {
    console.error("Cycle endpoint error", error);
    return respond({ error: "Internal server error" }, 500);
  }
});
