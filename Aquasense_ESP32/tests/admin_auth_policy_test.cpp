#include "../admin_auth_policy.h"

#include <assert.h>
#include <string.h>

// Keep assertions live: a build with -DNDEBUG would compile every assert()
// below away, and this test would report success without checking anything.
// The CI job builds with -UNDEBUG; fail hard instead of silently passing.
#ifdef NDEBUG
#error "admin_auth_policy_test requires assertions enabled (do not define NDEBUG)"
#endif

using aquasense_admin_auth::Policy;

int main() {
  Policy active = {};
  active.valid = true;
  active.version = 7;
  active.count = 2;
  memset(active.admins[0].userId, 0x11, sizeof(active.admins[0].userId));
  memset(active.admins[0].publicKeyXY, 0x22, sizeof(active.admins[0].publicKeyXY));
  memset(active.admins[1].userId, 0x33, sizeof(active.admins[1].userId));
  memset(active.admins[1].publicKeyXY, 0x44, sizeof(active.admins[1].publicKeyXY));

  Policy persisted = active;
  assert(aquasense_admin_auth::policyVersionAcceptable(7, active, 7, true, persisted));
  assert(!aquasense_admin_auth::policyVersionAcceptable(6, active, 7, true, persisted));

  Policy revoked = {};
  revoked.version = 8;
  revoked.valid = true;
  revoked.count = 1;
  revoked.admins[0] = active.admins[1];
  assert(aquasense_admin_auth::policyVersionAcceptable(8, revoked, 7, true, persisted));
  assert(!aquasense_admin_auth::certificateMatchesPolicy(
    true, active.admins[0].userId, active.admins[0].publicKeyXY, revoked));
  assert(aquasense_admin_auth::certificateMatchesPolicy(
    true, active.admins[1].userId, active.admins[1].publicKeyXY, revoked));
  assert(aquasense_admin_auth::certificateMatchesPolicy(
    true, active.admins[0].userId, active.admins[0].publicKeyXY, active));
  assert(aquasense_admin_auth::certificateMatchesPolicy(
    true, active.admins[1].userId, active.admins[1].publicKeyXY, active));

  assert(aquasense_admin_auth::certificateValidAt(100, 200, 100));
  assert(aquasense_admin_auth::certificateValidAt(100, 200, 199));
  assert(!aquasense_admin_auth::certificateValidAt(100, 200, 99));
  assert(!aquasense_admin_auth::certificateValidAt(100, 200, 200));

  assert(aquasense_admin_auth::trustedTimeMayAdvance(1000, 999, true));
  assert(!aquasense_admin_auth::trustedTimeMayAdvance(998, 999, true));

  uint64_t trustedNow = 0;
  const uint64_t anchorEpoch = 100000;
  const uint64_t anchorMicros = 1000000;
  const uint64_t leaseExpiry = anchorEpoch + 12 * 60 * 60;
  assert(!aquasense_admin_auth::deriveTrustedNow(
    false, anchorEpoch, anchorMicros, anchorMicros + 1000000, leaseExpiry, trustedNow));
  assert(aquasense_admin_auth::deriveTrustedNow(
    true, anchorEpoch, anchorMicros, anchorMicros + 11ULL * 60 * 60 * 1000000,
    leaseExpiry, trustedNow));
  assert(!aquasense_admin_auth::deriveTrustedNow(
    true, anchorEpoch, anchorMicros, anchorMicros - 1, leaseExpiry, trustedNow));
  assert(!aquasense_admin_auth::deriveTrustedNow(
    true, anchorEpoch, anchorMicros, anchorMicros + 12ULL * 60 * 60 * 1000000,
    leaseExpiry, trustedNow));

  bool challengeValid = true;
  bool trustSyncAccepted = false;
  assert(aquasense_admin_auth::advanceChallenge(
    challengeValid, trustSyncAccepted, true, true, 1000, 900, 30000));
  assert(challengeValid && trustSyncAccepted);
  assert(!aquasense_admin_auth::advanceChallenge(
    challengeValid, trustSyncAccepted, true, true, 1001, 900, 30000));
  assert(aquasense_admin_auth::advanceChallenge(
    challengeValid, trustSyncAccepted, false, true, 1002, 900, 30000));
  assert(!challengeValid);
  assert(!aquasense_admin_auth::advanceChallenge(
    challengeValid, trustSyncAccepted, false, true, 1003, 900, 30000));

  bool expiredChallengeValid = true;
  bool expiredTrustSyncAccepted = false;
  assert(!aquasense_admin_auth::advanceChallenge(
    expiredChallengeValid, expiredTrustSyncAccepted, true, true, 31000, 1000, 30000));

  return 0;
}
