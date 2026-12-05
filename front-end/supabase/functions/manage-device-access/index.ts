import { createClient } from "npm:@supabase/supabase-js@2";
import {
  canChangeAssignment,
  canManageAssignments,
  getDeviceRole,
  isUuid,
} from "../_shared/deviceAuthorization.ts";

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
type AccessAction = "grant_admin" | "revoke_admin" | "grant_viewer" | "revoke_viewer";

function respond(body: unknown, status = 200) {
  return Response.json(body, { status, headers: corsHeaders });
}

function isAccessAction(value: unknown): value is AccessAction {
  return value === "grant_admin" || value === "revoke_admin" ||
    value === "grant_viewer" || value === "revoke_viewer";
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
    return respond({ error: "Device access management is not configured" }, 503);
  }

  let user;
  try {
    user = await authenticate(request);
  } catch (error) {
    console.error("Device access caller authentication failed", error);
    return respond({ error: "Caller access could not be verified" }, 503);
  }
  if (!user) return respond({ error: "A valid authenticated session is required" }, 401);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return respond({ error: "Invalid JSON request body" }, 400);
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return respond({ error: "Invalid request body" }, 400);
  }

  const input = body as Record<string, unknown>;
  const deviceId = input.device_id;
  const targetUserId = input.user_id;
  const action = input.action;
  if (!isUuid(deviceId) || !isUuid(targetUserId) ||
      !isAccessAction(action) ||
      "role" in input || "owner_id" in input) {
    return respond({ error: "A device, user, and supported assignment action are required" }, 400);
  }

  try {
    const role = await getDeviceRole(() => adminClient
      .from("aquasense_device_access")
      .select("role")
      .eq("user_id", user.id)
      .eq("device_id", deviceId.toLowerCase())
      .maybeSingle());
    if (!canManageAssignments(role)) {
      return respond({ error: "Owner access is required to manage device assignments" }, 403);
    }

    const { data: existing, error: lookupError } = await adminClient
      .from("aquasense_device_access")
      .select("role")
      .eq("device_id", deviceId.toLowerCase())
      .eq("user_id", targetUserId.toLowerCase())
      .maybeSingle();
    if (lookupError) throw lookupError;
    const targetRole = existing?.role ?? null;
    if (!canChangeAssignment(role, targetRole)) {
      return respond({ error: "Owner assignments cannot be changed" }, 409);
    }

    if (action === "grant_admin" || action === "grant_viewer") {
      const desiredRole = action === "grant_admin" ? "admin" : "viewer";
      if (targetRole === desiredRole) return respond({ success: true, role: desiredRole });
      if (targetRole !== null) {
        return respond({ error: "Revoke the current assignment before assigning a different role" }, 409);
      }
      const { error } = await adminClient.from("aquasense_device_access").insert({
        device_id: deviceId.toLowerCase(),
        user_id: targetUserId.toLowerCase(),
        role: desiredRole,
      });
      if (error) {
        if (error.code === "23503") return respond({ error: "The user or device was not found" }, 404);
        if (error.code === "23505" || error.code === "P0001") {
          return respond({ error: "The assignment conflicts with current device policy or Admin capacity" }, 409);
        }
        throw error;
      }
    } else if (action === "revoke_admin" && targetRole === "admin") {
      const { error } = await adminClient
        .from("aquasense_device_access")
        .delete()
        .eq("device_id", deviceId.toLowerCase())
        .eq("user_id", targetUserId.toLowerCase())
        .eq("role", "admin");
      if (error) throw error;
    } else if (action === "revoke_viewer" && targetRole === "viewer") {
      const { error } = await adminClient
        .from("aquasense_device_access")
        .delete()
        .eq("device_id", deviceId.toLowerCase())
        .eq("user_id", targetUserId.toLowerCase())
        .eq("role", "viewer");
      if (error) throw error;
    } else if (targetRole !== null) {
      return respond({ error: "The requested action does not match the user's current assignment" }, 409);
    }

    return respond({ success: true, role: action.startsWith("grant_") ? action.slice(6) : null });
  } catch (error) {
    console.error("Device access change failed", {
      code: error && typeof error === "object" && "code" in error ? error.code : undefined,
    });
    return respond({ error: "Device access could not be changed" }, 500);
  }
});
