export type AccessRequestStatus =
  | "pending"
  | "approved"
  | "rejected"
  | "cancelled";
export type AssignableAccessRole = never;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      value,
    );
}

export function isAssignableAccessRole(
  value: unknown,
): value is AssignableAccessRole {
  void value;
  return false;
}

export function isAccessReviewAction(
  value: unknown,
): value is "approve" | "reject" | "cancel" {
  return value === "approve" || value === "reject" || value === "cancel";
}

export function requesterDisplayName(user: {
  email?: string | null;
  user_metadata?: Record<string, unknown> | null;
}): string {
  const metadata = user.user_metadata || {};
  const candidates = [
    metadata.display_name,
    metadata.full_name,
    metadata.name,
  ];
  for (const candidate of candidates) {
    if (typeof candidate === "string" && candidate.trim()) {
      return candidate.trim().slice(0, 80);
    }
  }
  const email = typeof user.email === "string" ? user.email.trim() : "";
  return email ? email.slice(0, 80) : "AquaSense account";
}

export function canRequesterCancel(
  requesterUserId: string,
  actorUserId: string,
): boolean {
  return requesterUserId.toLowerCase() === actorUserId.toLowerCase();
}
