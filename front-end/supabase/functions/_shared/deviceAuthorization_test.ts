import {
  canChangeAssignment,
  canManageDevice,
  canManageAssignments,
  canReadDevice,
  getDeviceRole,
  isBoundToDevice,
} from "./deviceAuthorization.ts";

const DEVICE_A = crypto.randomUUID();
const DEVICE_B = crypto.randomUUID();

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

Deno.test("Owner and Admin can manage only their assigned device", () => {
  assert(canReadDevice("owner"), "Owners should be able to read assigned devices");
  assert(canManageDevice("owner"), "Owners should manage assigned devices");
  assert(canManageAssignments("owner"), "Owners should manage device assignments");
  assert(canChangeAssignment("owner", "admin"), "Owners can assign additional Admins");
  assert(canChangeAssignment("owner", "viewer"), "Owners can assign Viewers");
  assert(!canChangeAssignment("owner", "owner"), "Owner assignments cannot be changed here");
  assert(canReadDevice("admin"), "Admins should be able to read assigned devices");
  assert(canManageDevice("admin"), "Admins should manage assigned devices");
  assert(!canManageAssignments("admin"), "Additional Admins cannot change device assignments");
  assert(!canChangeAssignment("admin", "viewer"), "Additional Admins cannot grant access");
  assert(isBoundToDevice({ device_id: DEVICE_A }, DEVICE_A), "matching device records should pass");
  assert(!isBoundToDevice({ device_id: DEVICE_A }, DEVICE_B), "cross-device records must fail");
});

Deno.test("Viewer is read-only and unauthorized users have no device access", () => {
  assert(canReadDevice("viewer"), "Viewers should read assigned devices");
  assert(!canManageDevice("viewer"), "Viewers must not manage devices");
  assert(!canManageAssignments("viewer"), "Viewers must not manage assignments");
  assert(!canChangeAssignment("viewer", null), "Viewers must not grant access");
  assert(!canReadDevice(null), "users without an assignment must not read devices");
  assert(!canManageDevice("superadmin"), "unknown roles must not manage devices");
});

Deno.test("device role lookup is scoped to the authenticated user and device", async () => {
  const filters: Array<[string, string]> = [];
  const client = {
    from(table: string) {
      assert(table === "aquasense_device_access", "lookups must use server-managed assignments");
      return {
        select(_columns: string) {
          return {
            eq(column: string, value: string) {
              filters.push([column, value]);
              return {
                eq(nextColumn: string, nextValue: string) {
                  filters.push([nextColumn, nextValue]);
                  return { maybeSingle: async () => ({ data: { role: "admin" }, error: null }) };
                },
              };
            },
          };
        },
      };
    },
  };
  const userId = crypto.randomUUID();
  const role = await getDeviceRole(() => client
    .from("aquasense_device_access")
    .select("role")
    .eq("user_id", userId)
    .eq("device_id", DEVICE_A)
    .maybeSingle());
  assert(role === "admin", "server assignment should be returned");
  assert(filters.some(([column, value]) => column === "user_id" && value === userId),
    "authorization must bind the user ID");
  assert(filters.some(([column, value]) => column === "device_id" && value === DEVICE_A),
    "authorization must bind the device ID");
});

Deno.test("missing assignments are unauthorized", async () => {
  const client = {
    from(_table: string) {
      return {
        select(_columns: string) {
          return {
            eq(_column: string, _value: string) {
              return {
                eq(_nextColumn: string, _nextValue: string) {
                  return { maybeSingle: async () => ({ data: null, error: null }) };
                },
              };
            },
          };
        },
      };
    },
  };
  assert(await getDeviceRole(() => client
    .from("aquasense_device_access")
    .select("role")
    .eq("user_id", crypto.randomUUID())
    .eq("device_id", DEVICE_B)
    .maybeSingle()) === null,
    "a missing assignment must not grant access");
});
