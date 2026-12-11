import {
  normalizeEmail,
  normalizeProfileInput,
  validatePassword,
} from "./profileValidation.js";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

Deno.test("profile registration normalizes the required full name without a username", () => {
  const profile = normalizeProfileInput({ fullName: "  Aqua Sense Owner  " });
  assert(profile.full_name === "Aqua Sense Owner", "full name should be trimmed");
  assert(Object.keys(profile).length === 1, "profile should not require a username");
  assert(normalizeEmail("  OWNER@EXAMPLE.COM ") === "owner@example.com", "email should be normalized");
});

Deno.test("profile registration rejects a missing or invalid full name and email", () => {
  let fullNameRejected = false;
  try {
    normalizeProfileInput({ fullName: "   " });
  } catch {
    fullNameRejected = true;
  }
  assert(fullNameRejected, "empty full names should fail");

  let emailRejected = false;
  try {
    normalizeEmail("not-an-email");
  } catch {
    emailRejected = true;
  }
  assert(emailRejected, "invalid email should fail");
});

Deno.test("password validation requires length, letters, and numbers", () => {
  validatePassword("water-safe-2026");
  let rejected = false;
  try {
    validatePassword("short");
  } catch {
    rejected = true;
  }
  assert(rejected, "weak passwords should fail");
});
