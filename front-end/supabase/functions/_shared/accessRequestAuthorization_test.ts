import {
  canRequesterCancel,
  isAccessReviewAction,
  isAssignableAccessRole,
  isUuid,
  requesterDisplayName,
} from "./accessRequestAuthorization.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

Deno.test("access request identifiers and final roles are strictly validated", () => {
  assert(
    isUuid("4427891b-7a76-4512-b797-d158d8c4e619"),
    "valid UUID must pass",
  );
  assert(!isUuid("device-name"), "device name must not be accepted as UUID");
  assert(!isAssignableAccessRole("owner"), "Owners must be created only by device claims");
  assert(!isAssignableAccessRole("admin"), "Admin access must be rejected");
  assert(!isAssignableAccessRole("viewer"), "Viewer access must be rejected");
  assert(isAccessReviewAction("approve"), "approve must be accepted");
  assert(isAccessReviewAction("reject"), "reject must be accepted");
  assert(isAccessReviewAction("cancel"), "cancel must be accepted");
  assert(!isAccessReviewAction("grant_owner"), "owner grant must be rejected");
});

Deno.test("requester display name is metadata-derived and email is a safe fallback", () => {
  assert(
    requesterDisplayName({
      email: "user@example.com",
      user_metadata: { display_name: "  Test User  " },
    }) === "Test User",
    "display name should be normalized",
  );
  assert(
    requesterDisplayName({
      email: "user@example.com",
      user_metadata: {},
    }) === "user@example.com",
    "email should be the fallback",
  );
});

Deno.test("only the matching requester can cancel", () => {
  assert(
    canRequesterCancel("A".repeat(36), "A".repeat(36)),
    "matching requester must pass",
  );
  assert(!canRequesterCancel("A", "B"), "different requester must be rejected");
});
