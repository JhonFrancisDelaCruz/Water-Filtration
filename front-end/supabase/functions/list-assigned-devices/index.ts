import { createClient } from "npm:@supabase/supabase-js@2";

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

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (request.method !== "POST") {
    return respond({ error: "Method not allowed" }, 405);
  }
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    return respond({ error: "Device access is not configured" }, 503);
  }

  let user;
  try {
    user = await authenticate(request);
  } catch {
    return respond({ error: "Device access could not be verified" }, 503);
  }
  if (!user) {
    return respond({ error: "A valid authenticated session is required" }, 401);
  }
  if (!user.email_confirmed_at) {
    return respond({ error: "Verify your email before accessing a device" }, 403);
  }

  let body: unknown = {};
  try {
    if (await request.clone().text()) body = await request.json();
  } catch {
    return respond({ error: "Invalid JSON request body" }, 400);
  }
  const input = body && typeof body === "object" ? body as Record<string, unknown> :
    {};
  const query = typeof input.query === "string" ? input.query.trim() : "";

  try {
    const { data: assignments, error: assignmentError } = await adminClient
      .from("aquasense_device_owners")
      .select("device_id")
      .eq("user_id", user.id);
    if (assignmentError) throw assignmentError;

    if (!assignments?.length) return respond({ devices: [] });

    const deviceIds = assignments.map((assignment) =>
      String(assignment.device_id)
    );
    const { data: devices, error: deviceError } = await adminClient
      .from("devices")
      .select("id,device_name,is_online,last_seen,created_at,is_active,total_cycles")
      .in("id", deviceIds)
      .eq("is_active", true);
    if (deviceError) throw deviceError;

    const normalizedQuery = query.toLowerCase();
    const result = (devices || [])
      .filter((device) => {
        if (!normalizedQuery) return true;
        return String(device.id).toLowerCase().includes(normalizedQuery) ||
          String(device.device_name || "").toLowerCase().includes(normalizedQuery);
      })
      .sort((left, right) =>
        String(left.device_name || "").localeCompare(
          String(right.device_name || ""),
        )
      );

    return respond({ devices: result });
  } catch {
    return respond({ error: "Assigned devices could not be loaded" }, 500);
  }
});
