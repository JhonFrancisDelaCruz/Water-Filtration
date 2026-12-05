#pragma once

#include <stdint.h>
#include <stddef.h>
#include <string.h>

namespace aquasense_admin_auth {

static const size_t MAX_ADMIN_KEYS = 16;

struct AdminKey {
  uint8_t userId[16];
  uint8_t publicKeyXY[64];
};

struct Policy {
  bool valid;
  uint64_t version;
  uint8_t count;
  AdminKey admins[MAX_ADMIN_KEYS];
};

inline bool samePolicy(const Policy& left, const Policy& right) {
  if (left.valid != right.valid || left.count != right.count ||
      left.count > MAX_ADMIN_KEYS || right.count > MAX_ADMIN_KEYS) {
    return false;
  }
  for (size_t index = 0; index < left.count; index++) {
    if (memcmp(left.admins[index].userId, right.admins[index].userId, 16) != 0 ||
        memcmp(left.admins[index].publicKeyXY, right.admins[index].publicKeyXY, 64) != 0) {
      return false;
    }
  }
  return true;
}

inline bool policyVersionAcceptable(
  uint64_t candidateVersion,
  const Policy& candidate,
  uint64_t persistedVersion,
  bool persistedPolicyValid,
  const Policy& persisted
) {
  if (!candidateVersion || candidateVersion < persistedVersion ||
      candidate.count > MAX_ADMIN_KEYS) return false;
  if (candidateVersion != persistedVersion || !persistedPolicyValid) return true;
  return samePolicy(candidate, persisted);
}

inline bool trustedTimeMayAdvance(
  uint64_t signedEpoch,
  uint64_t persistedEpoch,
  bool hasPersistedEpoch
) {
  return signedEpoch > 0 && (!hasPersistedEpoch || signedEpoch >= persistedEpoch);
}

inline bool deriveTrustedNow(
  bool trusted,
  uint64_t anchorEpoch,
  uint64_t anchorMicros,
  uint64_t currentMicros,
  uint64_t leaseExpiresAt,
  uint64_t& trustedNow
) {
  if (!trusted || currentMicros < anchorMicros || !leaseExpiresAt) return false;
  const uint64_t elapsedSeconds = (currentMicros - anchorMicros) / 1000000ULL;
  if (anchorEpoch > UINT64_MAX - elapsedSeconds) return false;
  trustedNow = anchorEpoch + elapsedSeconds;
  return trustedNow < leaseExpiresAt;
}

inline bool certificateValidAt(uint64_t notBefore, uint64_t expiresAt, uint64_t trustedNow) {
  return notBefore > 0 && expiresAt > notBefore &&
    trustedNow >= notBefore && trustedNow < expiresAt;
}

inline bool certificateMatchesPolicy(
  bool certificateValid,
  const uint8_t certificateUserId[16],
  const uint8_t certificatePublicKeyXY[64],
  const Policy& currentPolicy
) {
  if (!certificateValid || !currentPolicy.valid || currentPolicy.count > MAX_ADMIN_KEYS) return false;
  for (size_t index = 0; index < currentPolicy.count; index++) {
    if (memcmp(certificateUserId, currentPolicy.admins[index].userId, 16) == 0 &&
        memcmp(certificatePublicKeyXY, currentPolicy.admins[index].publicKeyXY, 64) == 0) {
      return true;
    }
  }
  return false;
}

inline bool advanceChallenge(
  bool& challengeValid,
  bool& trustSyncAccepted,
  bool isTrustSync,
  bool nonceMatches,
  uint64_t nowMs,
  uint64_t challengeStartedMs,
  uint64_t challengeTtlMs
) {
  if (!challengeValid || !nonceMatches || nowMs < challengeStartedMs ||
      nowMs - challengeStartedMs >= challengeTtlMs) {
    return false;
  }
  if (isTrustSync) {
    if (trustSyncAccepted) return false;
    trustSyncAccepted = true;
    return true;
  }
  challengeValid = false;
  return true;
}

}  // namespace aquasense_admin_auth
