import { requireNativeModule } from 'expo-modules-core';
import * as SecureStore from 'expo-secure-store';
import { supabase } from './supabase';
import { requireDeviceId } from './deviceScope';

const ADMIN_CERT_ERROR_MESSAGES = {
  ADMIN_KEY_MISMATCH: 'This device is registered with a different Owner authorization key. Ask the device owner to re-enroll this app.',
  ADMIN_KEY_REVOKED: "This app's device authorization key has been revoked. The Owner must re-enroll it.",
  ADMIN_SIGNING_KEY_MISSING: 'Device authorization is not configured on the server.',
  ADMIN_SIGNING_KEY_INVALID: 'The device authorization signing key is not configured correctly on the server.',
  ADMIN_POLICY_UNAVAILABLE: 'Device authorization is temporarily unavailable. Try again shortly.',
  ADMIN_ACCESS_REQUIRED: 'Owner access is required for BLE authorization.',
  DEVICE_INACTIVE: 'This device is inactive.',
  DEVICE_ACCESS_REQUIRED: 'Device access is required.',
  ADMIN_CERTIFICATE_ISSUE_FAILED: 'Device authorization could not be issued. Try again.',
  CONFIGURATION_MISSING: 'Device authorization is not configured on the server.',
};

let cryptoModule;

function getCryptoModule() {
  if (!cryptoModule) cryptoModule = requireNativeModule('AquasenseAdminCrypto');
  return cryptoModule;
}

function bytesFromBase64(value) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const input = value.replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/g, '');
  const output = [];
  let accumulator = 0;
  let bits = 0;
  for (const character of input) {
    const digit = alphabet.indexOf(character);
    if (digit < 0) throw new Error('Native signing returned invalid base64.');
    accumulator = (accumulator << 6) | digit;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      output.push((accumulator >> bits) & 0xff);
    }
  }
  return Uint8Array.from(output);
}

function readDerLength(bytes, offset) {
  const first = bytes[offset];
  if (first < 0x80) return { length: first, offset: offset + 1 };
  const count = first & 0x7f;
  if (!count || count > 2 || offset + count >= bytes.length) throw new Error('Invalid ECDSA signature.');
  let length = 0;
  for (let index = 0; index < count; index++) length = (length << 8) | bytes[offset + 1 + index];
  return { length, offset: offset + count + 1 };
}

function derIntegerToFixedHex(bytes, offset) {
  if (bytes[offset] !== 0x02) throw new Error('Invalid ECDSA signature.');
  const parsedLength = readDerLength(bytes, offset + 1);
  let integer = bytes.slice(parsedLength.offset, parsedLength.offset + parsedLength.length);
  if (!integer.length || parsedLength.offset + parsedLength.length > bytes.length) {
    throw new Error('Invalid ECDSA signature.');
  }
  while (integer.length > 32 && integer[0] === 0) integer = integer.slice(1);
  if (integer.length > 32 || (integer[0] & 0x80)) throw new Error('Invalid ECDSA signature.');
  const padded = new Uint8Array(32);
  padded.set(integer, 32 - integer.length);
  return [...padded].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function derSignatureToRawHex(encoded) {
  const bytes = bytesFromBase64(encoded);
  if (bytes[0] !== 0x30) throw new Error('Invalid ECDSA signature.');
  const sequenceLength = readDerLength(bytes, 1);
  if (sequenceLength.offset + sequenceLength.length !== bytes.length) {
    throw new Error('Invalid ECDSA signature.');
  }
  const rHex = derIntegerToFixedHex(bytes, sequenceLength.offset);
  const rLength = readDerLength(bytes, sequenceLength.offset + 1);
  const sOffset = rLength.offset + rLength.length;
  const sHex = derIntegerToFixedHex(bytes, sOffset);
  return `${rHex}${sHex}`;
}

function cacheKey(deviceId, userId) {
  return `aquasense.admin.ble.${deviceId}.${userId}`;
}

function parseCachedCertificate(value, userId) {
  if (!value) return null;
  try {
    const record = JSON.parse(value);
    return record?.user_id === userId && typeof record.certificate === 'string'
      ? record.certificate
      : null;
  } catch {
    return null;
  }
}

async function clearCachedCertificate(deviceId, userId, key) {
  await SecureStore.deleteItemAsync(key);
  await SecureStore.deleteItemAsync(`aquasense.admin.ble.active.${deviceId}`);
}

export async function clearCachedAdminAuthorization(userId, deviceId) {
  const scopedDeviceId = requireDeviceId(deviceId);
  if (typeof userId !== 'string' || !userId) return;
  await clearCachedCertificate(
    scopedDeviceId,
    userId,
    cacheKey(scopedDeviceId, userId),
  );
}

export async function clearCurrentCachedAdminAuthorization(deviceId) {
  const scopedDeviceId = requireDeviceId(deviceId);
  let userId = '';
  try {
    userId = await getOwnerIdentity(scopedDeviceId);
  } catch (error) {
    const stored = await SecureStore.getItemAsync(`aquasense.admin.ble.active.${scopedDeviceId}`);
    if (!stored) throw error;
    const record = JSON.parse(stored);
    if (typeof record.user_id !== 'string') throw error;
    userId = record.user_id;
  }
  await clearCachedAdminAuthorization(userId, scopedDeviceId);
}

export async function hasCachedAdminCertificate(userId, deviceId) {
  const scopedDeviceId = requireDeviceId(deviceId);
  if (typeof userId !== 'string' || !userId) return false;
  const key = cacheKey(scopedDeviceId, userId);
  const cached = parseCachedCertificate(await SecureStore.getItemAsync(key), userId);
  return Boolean(cached);
}

export async function verifyDeviceAccess(deviceId) {
  const scopedDeviceId = requireDeviceId(deviceId);
  if (!supabase) throw new Error('Supabase is not configured to verify device access.');
  const { data, error } = await supabase.functions.invoke('authorize-ble-admin', {
    body: { operation: 'check_access', device_id: scopedDeviceId },
  });
  if (error) {
    let serverMessage = '';
    if (error.context && typeof error.context.clone === 'function') {
      try {
        serverMessage = (await error.context.clone().json())?.error || '';
      } catch {
        serverMessage = '';
      }
    }
    const verificationError = new Error(serverMessage || error.message || 'Device access could not be verified.');
    verificationError.status = Number(error.context?.status) || 0;
    throw verificationError;
  }
  if (data?.owned !== true
      || String(data?.device_id).toLowerCase() !== scopedDeviceId) {
    throw new Error('The server did not confirm device ownership.');
  }
  return true;
}

export async function verifyOwnerDeviceAccess(deviceId, expectedUserId) {
  const scopedDeviceId = requireDeviceId(deviceId);
  if (!supabase) throw new Error('Supabase is not configured to verify device ownership.');

  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  if (sessionError) throw sessionError;
  const userId = sessionData.session?.user?.id;
  if (!userId) throw new Error('Sign in with the account assigned as this device Owner.');
  if (expectedUserId !== undefined &&
      (typeof expectedUserId !== 'string' ||
        userId.toLowerCase() !== expectedUserId.toLowerCase())) {
    throw new Error('The authenticated account changed before Owner verification completed.');
  }

  const { data: assignedData, error: assignedError } = await supabase.functions.invoke(
    'list-assigned-devices',
    { body: {} },
  );
  if (assignedError) throw assignedError;
  if (!Array.isArray(assignedData?.devices)) {
    throw new Error('The server returned an invalid assigned-device list.');
  }
  const assignment = assignedData.devices.find((device) =>
    String(device?.id || '').toLowerCase() === scopedDeviceId
  );
  if (!assignment) {
    throw new Error('Access denied. This account is not the assigned Owner for this ESP32.');
  }

  const deviceName = assignment.device_name;
  if (typeof deviceName !== 'string' || !deviceName || deviceName.trim() !== deviceName) {
    throw new Error('The device name could not be verified for the existing Owner assignment.');
  }
  const owned = await verifyDeviceAccess(scopedDeviceId);
  if (!owned) {
    throw new Error('Access denied. This account is not the assigned Owner for this ESP32.');
  }
  return { userId, device: assignment };
}

export async function verifyOwnerDevice(deviceId) {
  return verifyDeviceAccess(deviceId);
}

async function getOwnerIdentity(deviceId) {
  const scopedDeviceId = requireDeviceId(deviceId);
  if (!supabase) {
    const stored = await SecureStore.getItemAsync(`aquasense.admin.ble.active.${scopedDeviceId}`);
    if (!stored) throw new Error('Sign in with the Owner account authorized for cycle controls.');
    const record = JSON.parse(stored);
    if (typeof record.user_id !== 'string') throw new Error('Saved device authorization identity is invalid.');
    return record.user_id;
  }
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  if (!data.session?.user?.id) throw new Error('Sign in with the Owner account authorized for cycle controls.');
  return data.session.user.id;
}

async function getAdminCertificate(deviceId, userId, alias, challenge) {
  const key = cacheKey(deviceId, userId);
  const cached = parseCachedCertificate(await SecureStore.getItemAsync(key), userId);
  if (!supabase) {
    if (!cached) throw new Error('Device authorization must be enrolled while online before offline cycle control.');
    return { certificate: cached, trustUpdate: null };
  }

  const invokeAuthorizationBundle = async (challenge, publicKeyHex) => {
    const body = { device_id: deviceId, challenge };
    if (publicKeyHex) body.public_key_hex = publicKeyHex;
    const { data, error } = await supabase.functions.invoke('authorize-ble-admin', { body });
    if (error) throw error;
    return data;
  };
  const makeTrustUpdate = (data, challenge) => {
    const timeProof = data?.time_proof;
    const policy = data?.policy;
    const issuedAt = Number(timeProof?.issued_at);
    const version = String(policy?.version || '');
    const timeSignature = String(timeProof?.signature_hex || '').toLowerCase();
    const policySignature = String(policy?.signature_hex || '').toLowerCase();
    if (!Number.isSafeInteger(issuedAt) || issuedAt < 1 ||
        !/^[1-9][0-9]{0,18}$/.test(version) ||
        !/^[0-9a-f]{128}$/.test(timeSignature) ||
        !/^[0-9a-f]{128}$/.test(policySignature)) {
      throw new Error('The server returned an invalid device authorization time or policy proof.');
    }
    if (policy?.format === 'v2') {
      const entries = Array.isArray(policy.admin_keys) ? policy.admin_keys : [];
      if (entries.length < 2 || entries.length > 16) {
        throw new Error('The server returned an invalid device authorization policy size.');
      }
      const normalized = entries.map((entry) => ({
        user_id: String(entry?.user_id || '').toLowerCase(),
        public_key_hex: String(entry?.public_key_hex || '').toLowerCase(),
      })).sort((left, right) => left.user_id.localeCompare(right.user_id));
      const userIds = normalized.map((entry) => entry.user_id);
      if (new Set(userIds).size !== normalized.length ||
          normalized.some((entry) =>
            !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(entry.user_id) ||
            !/^[0-9a-f]{128}$/.test(entry.public_key_hex)
          )) {
        throw new Error('The server returned an invalid device authorization policy entry.');
      }
      const encodedEntries = normalized
        .map((entry) => `${entry.user_id}:${entry.public_key_hex}`)
        .join(',');
      return `TRUST_SYNC_V2|${challenge.toLowerCase()}|${issuedAt}|${timeSignature}|${version}|${encodedEntries}|${policySignature}`;
    }

    const userIdValue = String(policy?.admin_user_id || '').toLowerCase();
    const publicKeyValue = String(policy?.admin_public_key_hex || '').toLowerCase();
    if (policy?.format !== 'v1' ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(userIdValue) ||
        !/^[0-9a-f]{128}$/.test(publicKeyValue)) {
      throw new Error('The server returned an invalid Owner authorization policy.');
    }
    return `TRUST_SYNC|${challenge.toLowerCase()}|${issuedAt}|${timeSignature}|${version}|${userIdValue}|${publicKeyValue}|${policySignature}`;
  };
  const isDefinitiveClientError = (error) => {
    const status = Number(error?.context?.status);
    return status >= 400 && status < 500 && status !== 404;
  };

  let initialData;
  try {
    initialData = await invokeAuthorizationBundle(challenge);
  } catch (error) {
    if (isDefinitiveClientError(error) || !cached) {
      if (isDefinitiveClientError(error)) {
        await clearCachedCertificate(deviceId, userId, key);
      }
      let serverMessage = '';
            if (error?.context && typeof error.context.clone === 'function') {
              try {
                const payload = await error.context.clone().json();
                const code = String(payload?.code || '');
                serverMessage = ADMIN_CERT_ERROR_MESSAGES[code] || payload?.error || '';
              } catch {
                serverMessage = '';
              }
            }
            throw new Error(serverMessage || error?.message || 'Device authorization could not be refreshed.');
    }
    return { certificate: cached, trustUpdate: null };
  }

  const initialTrustUpdate = makeTrustUpdate(initialData, challenge);
  if (initialData?.role !== 'owner') {
    await clearCachedCertificate(deviceId, userId, key);
    return { certificate: null, trustUpdate: initialTrustUpdate };
  }

  const publicKeyHex = await getCryptoModule().getOrCreatePublicKey(alias);
  let issuedData;
  try {
    issuedData = await invokeAuthorizationBundle(challenge, publicKeyHex);
  } catch (error) {
    if (isDefinitiveClientError(error)) {
      await clearCachedCertificate(deviceId, userId, key);
      return { certificate: null, trustUpdate: initialTrustUpdate };
    }
    return { certificate: cached, trustUpdate: initialTrustUpdate };
  }

  const trustUpdate = makeTrustUpdate(issuedData, challenge);
  if (typeof issuedData?.certificate !== 'string' || !issuedData.certificate.length) {
    await clearCachedCertificate(deviceId, userId, key);
    return { certificate: null, trustUpdate };
  }
  const record = JSON.stringify({ user_id: userId, certificate: issuedData.certificate });
  await SecureStore.setItemAsync(key, record);
  await SecureStore.setItemAsync(
    `aquasense.admin.ble.active.${deviceId}`,
    JSON.stringify({ user_id: userId }),
  );
  return { certificate: issuedData.certificate, trustUpdate };
}

export async function makeCycleAuthorization(command, challenge, deviceId) {
  const scopedDeviceId = requireDeviceId(deviceId);
  if (!/^([0-9a-f]{32})$/i.test(challenge)) throw new Error('The ESP32 returned an invalid device authorization challenge.');

  const userId = await getOwnerIdentity(scopedDeviceId);
  const alias = `admin-${scopedDeviceId}-${userId}`;
  const { certificate, trustUpdate } = await getAdminCertificate(
    scopedDeviceId,
    userId,
    alias,
    challenge,
  );
  if (!certificate) return { authorization: null, trustUpdate };
  const module = getCryptoModule();
  const commandHash = await module.sha256Hex(command);
  const message = `AQUASENSE-CYCLE-V1|${scopedDeviceId}|${challenge.toLowerCase()}|${commandHash}`;
  const signature = derSignatureToRawHex(await module.signMessage(alias, message));
  return {
    authorization: `CYCLE_AUTH|${challenge.toLowerCase()}|${commandHash}|${signature}|${certificate}`,
    trustUpdate,
  };
}

export async function makeAdminSessionAuthorization(challenge, deviceId) {
  const scopedDeviceId = requireDeviceId(deviceId);
  if (!/^([0-9a-f]{32})$/i.test(challenge)) throw new Error('The ESP32 returned an invalid device authorization challenge.');

  const userId = await getOwnerIdentity(scopedDeviceId);
  const alias = `admin-${scopedDeviceId}-${userId}`;
  const { certificate, trustUpdate } = await getAdminCertificate(
    scopedDeviceId,
    userId,
    alias,
    challenge,
  );
  if (!certificate) return { authorization: null, trustUpdate };
  const message = `AQUASENSE-ADMIN-SESSION-V1|${scopedDeviceId}|${challenge.toLowerCase()}`;
  const signature = derSignatureToRawHex(await getCryptoModule().signMessage(alias, message));
  return {
    authorization: `SESSION_AUTH|${challenge.toLowerCase()}|${signature}|${certificate}`,
    trustUpdate,
  };
}
