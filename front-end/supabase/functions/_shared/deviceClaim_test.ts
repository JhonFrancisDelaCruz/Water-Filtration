import {
  constantTimeEqualHex,
  createDeviceClaimChallenge,
  deviceClaimRpcStatus,
  isSha256Hex,
  isUuidV4,
} from "./deviceClaim.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

Deno.test("device claim identifiers and hashes require strict formats", () => {
  assert(isUuidV4("31415926-5358-4a97-9323-846264338327"), "UUIDv4 should pass");
  assert(!isUuidV4("31415926-5358-1a97-9323-846264338327"), "non-v4 UUID should fail");
  assert(isSha256Hex("a".repeat(64)), "a SHA-256 hex digest should pass");
  assert(!isSha256Hex("a".repeat(63)), "short hashes should fail");
});

Deno.test("claim challenges are random 256-bit hex values", () => {
  const first = createDeviceClaimChallenge();
  const second = createDeviceClaimChallenge();
  assert(isSha256Hex(first), "challenge should have 256 bits");
  assert(first !== second, "consecutive challenges should differ");
  assert(constantTimeEqualHex(first, first.toUpperCase()), "hex comparison should be case-insensitive");
  assert(!constantTimeEqualHex(first, second), "different challenges should not compare equal");
});

Deno.test("claim RPC conflicts map to safe client errors", () => {
  assert(deviceClaimRpcStatus({ code: "23505" }) === 409, "unique ownership conflicts should be rejected");
  assert(
    deviceClaimRpcStatus({ message: "device_claim_rate_limited" }) === 429,
    "rate limits should remain explicit",
  );
  assert(deviceClaimRpcStatus({ code: "XX000" }) === 500, "unexpected failures should remain server errors");
});
