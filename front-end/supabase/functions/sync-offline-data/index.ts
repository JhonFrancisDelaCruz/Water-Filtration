import { createClient } from "npm:@supabase/supabase-js@2";
import {
  applyAcknowledgements,
  isRecord,
  isUuid,
  isValidAlert,
  isValidCycle,
  isValidReading,
  partitionBatch,
  type JsonRecord,
} from "./validation.ts";
import {
  isActiveDevice,
  isBoundToDevice,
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

const MAX_BATCH_SIZE = 50;
const MAX_BODY_BYTES = 256_000;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, x-client-info, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function respond(body: unknown, status = 200) {
  return Response.json(body, { status, headers: corsHeaders });
}

function resultId(value: unknown, key: string) {
  return isRecord(value) && typeof value[key] === "string" ? value[key] : "";
}

function errorCode(error: unknown) {
  return isRecord(error) && typeof error.code === "string" ? error.code : undefined;
}

async function authenticate(request: Request) {
  const authorization = request.headers.get("authorization") || "";
  const match = /^Bearer\s+(.+)$/i.exec(authorization);
  if (!match) return null;

  const { data, error } = await authClient.auth.getUser(match[1]);
  if (error) {
    if (isRecord(error) && error.status === 401) return null;
    throw error;
  }
  if (!data.user) return null;
  return data.user;
}

async function syncReadings(deviceId: string, input: unknown[]) {
  const { results, validItems } = partitionBatch(input, isValidReading, "device_reading_id", "invalid_reading");
  if (!validItems.length) return results;

  let data;
  try {
    const response = await adminClient.rpc("sync_offline_sensor_readings", {
      p_device_id: deviceId,
      p_readings: validItems.map(({ item }) => item),
    });
    if (response.error) throw response.error;
    data = response.data;
  } catch (error) {
    console.error("Offline readings RPC failed", { code: errorCode(error) });
    validItems.forEach(({ index }) => { results[index].reason = "sync_failed"; });
    return results;
  }

  applyAcknowledgements(
    results,
    validItems,
    Array.isArray(data) ? data : [],
    "device_reading_id",
    (item) => item.device_reading_id,
    true,
  );

  for (const { item, index } of validItems) {
    if (!results[index].synced) continue;
    const measurement: Record<string, number> = {};
    if (typeof item.sensor_voltage === "number") {
      measurement.sensor_voltage = item.sensor_voltage;
    }
    if (typeof item.ntu_value === "number") {
      measurement.ntu_value = item.ntu_value;
    }
    if (!Object.keys(measurement).length) continue;

    try {
      const { data: updated, error } = await adminClient
        .from("sensor_readings")
        .update(measurement)
        .eq("device_id", deviceId)
        .eq("device_reading_id", item.device_reading_id)
        .eq("data_source", "physical_sensor")
        .eq("turbidity_value", item.turbidity_value)
        .eq("water_status", item.water_status)
        .eq("created_at", item.created_at)
        .select("id")
        .maybeSingle();
      if (error) throw error;
      if (!updated) {
        results[index] = {
          ...results[index],
          synced: false,
          reason: "measurement_conflict",
        };
      }
    } catch (error) {
      console.error("Offline NTU measurement update failed", {
        code: errorCode(error),
      });
      results[index] = {
        ...results[index],
        synced: false,
        reason: "measurement_sync_failed",
      };
    }
  }
  return results;
}

async function syncCycles(deviceId: string, input: unknown[]) {
  const { results, validItems } = partitionBatch(input, isValidCycle, "start_operation_id", "invalid_cycle");
  if (!validItems.length) return results;

  let data;
  try {
    const response = await adminClient.rpc("sync_offline_filtration_cycles", {
      p_device_id: deviceId,
      p_cycles: validItems.map(({ item }) => item),
    });
    if (response.error) throw response.error;
    data = response.data;
  } catch (error) {
    console.error("Offline cycles RPC failed", { code: errorCode(error) });
    validItems.forEach(({ index }) => { results[index].reason = "sync_failed"; });
    return results;
  }

  return applyAcknowledgements(
    results,
    validItems,
    Array.isArray(data) ? data : [],
    "start_operation_id",
    (item) => item.start_operation_id,
    true,
  );
}

async function syncAlerts(deviceId: string, input: unknown[]) {
  const results = [];
  for (const item of input) {
    const eventKey = resultId(item, "event_key");
    if (!isValidAlert(item)) {
      results.push({ id: eventKey, synced: false, reason: "invalid_alert" });
      continue;
    }

    try {
      const { data, error: rpcError } = await adminClient.rpc("sync_aquasense_alert_event", {
        p_device_id: deviceId,
        p_event_type: item.event_type,
        p_event_key: item.event_key,
        p_message: item.message,
        p_severity: item.severity,
        p_created_at: item.created_at,
      });
      if (rpcError) throw rpcError;
      const acknowledgement = Array.isArray(data) ? data[0] : null;
      results.push(acknowledgement?.synced === true && acknowledgement.event_key === item.event_key
        ? { id: item.event_key, synced: true }
        : { id: item.event_key, synced: false, reason: "conflict" });
    } catch (error) {
      console.error("Offline alert sync failed", { eventKey: item.event_key, code: errorCode(error) });
      results.push({ id: item.event_key, synced: false, reason: "sync_failed" });
    }
  }
  return results;
}

async function manageAlert(deviceId: string, body: JsonRecord) {
  const action = body.action;
  const alertId = body.alert_id;
  if (!["mark_read", "mark_all_read", "clear"].includes(String(action))) {
    return respond({ error: "Unsupported alert action" }, 400);
  }
  if ((action === "mark_all_read" && alertId !== null)
      || (action !== "mark_all_read"
        && !(typeof alertId === "number" && Number.isSafeInteger(alertId) && alertId > 0))) {
    return respond({ error: "Invalid alert identifier" }, 400);
  }

  try {
    const { error } = await adminClient.rpc("manage_aquasense_alert", {
      p_device_id: deviceId,
      p_action: action,
      p_alert_id: alertId,
    });
    if (error) throw error;
  } catch (error) {
    console.error("Alert management RPC failed", { code: errorCode(error) });
    return respond({ error: "Alert action could not be completed" }, 500);
  }
  return respond({ success: true });
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return respond({ error: "Method not allowed" }, 405);
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    console.error("Offline sync function is missing required Supabase secrets");
    return respond({ error: "Synchronization is not configured" }, 500);
  }

  let user;
  try {
    user = await authenticate(request);
  } catch (error) {
    console.error("Caller authentication lookup failed", { code: errorCode(error) });
    return respond({ error: "Owner session could not be verified" }, 503);
  }
  if (!user) return respond({ error: "A valid authenticated session is required" }, 401);
  if (!user.email_confirmed_at) {
    return respond({ error: "Verify your email before synchronizing device data" }, 403);
  }

  const declaredSize = Number(request.headers.get("content-length") || 0);
  if (declaredSize > MAX_BODY_BYTES) return respond({ error: "Request body is too large" }, 413);

  let body: unknown;
  try {
    const text = await request.text();
    if (new TextEncoder().encode(text).byteLength > MAX_BODY_BYTES) {
      return respond({ error: "Request body is too large" }, 413);
    }
    body = JSON.parse(text);
  } catch {
    return respond({ error: "Invalid JSON request body" }, 400);
  }
  if (!isRecord(body) || !isUuid(body.device_id)) {
    return respond({ error: "A valid device_id is required" }, 400);
  }

  const deviceId = body.device_id.toLowerCase();
  let device;
  try {
    const { data, error } = await adminClient
      .from("devices")
      .select("is_active")
      .eq("id", deviceId)
      .maybeSingle();
    if (error) throw error;
    device = data;
  } catch (error) {
    console.error("Device status lookup failed", { code: errorCode(error) });
    return respond({ error: "Device status could not be verified" }, 500);
  }
  if (!isActiveDevice(device)) {
    return respond({ error: "Device is inactive or unavailable" }, 403);
  }

  let owner;
  try {
    const result = await adminClient
      .from("aquasense_device_owners")
      .select("user_id")
      .eq("user_id", user.id)
      .eq("device_id", deviceId)
      .maybeSingle();
    if (result.error) throw result.error;
    owner = result.data;
  } catch (error) {
    console.error("Device Owner access lookup failed", { code: errorCode(error) });
    return respond({ error: "Device Owner access could not be checked" }, 500);
  }
  if (owner?.user_id?.toLowerCase() !== user.id.toLowerCase()) {
    return respond({ error: "Owner access is required for this device operation" }, 403);
  }

  if (body.operation === "manage_alert") {
    return manageAlert(deviceId, body);
  }
  if (body.operation !== "sync") {
    return respond({ error: "Unsupported operation" }, 400);
  }

  const readings = body.readings === undefined ? [] : body.readings;
  const cycles = body.cycles === undefined ? [] : body.cycles;
  const alerts = body.alerts === undefined ? [] : body.alerts;
  if (!Array.isArray(readings) || !Array.isArray(cycles) || !Array.isArray(alerts)) {
    return respond({ error: "Readings, cycles, and alerts must be arrays" }, 400);
  }
  if ([readings, cycles, alerts].some((items) =>
    items.some((item) => !isBoundToDevice(item, deviceId))
  )) {
    return respond({ error: "Every offline record must identify the authorized device" }, 400);
  }
  if ([readings, cycles, alerts].some((items) => items.length > MAX_BATCH_SIZE)) {
    return respond({ error: `Each batch is limited to ${MAX_BATCH_SIZE} records` }, 413);
  }

  const [readingResults, cycleResults, alertResults] = await Promise.all([
    syncReadings(deviceId, readings),
    syncCycles(deviceId, cycles),
    syncAlerts(deviceId, alerts),
  ]);
  return respond({
    success: true,
    results: {
      readings: readingResults,
      cycles: cycleResults,
      alerts: alertResults,
    },
  });
});
