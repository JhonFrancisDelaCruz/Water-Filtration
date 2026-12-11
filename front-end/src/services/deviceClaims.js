import { supabase } from './supabase';
import { normalizeDeviceId, requireDeviceId } from './deviceScope';

const CLAIM_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function invokeClaim(body) {
  if (!supabase) throw new Error('Supabase is not configured for device registration.');
  const { data, error } = await supabase.functions.invoke('claim-device', { body });
  if (error) {
    let message = '';
    const status = Number(error?.context?.status || 0);
    if (error.context && typeof error.context.clone === 'function') {
      try {
        message = (await error.context.clone().json())?.error || '';
      } catch {
        message = '';
      }
    }
    if (status === 404 || /function was not found|requested function was not found/i.test(message)) {
      throw new Error('The claim service is not deployed on Supabase. Registration cannot continue until the claim service is updated.');
    }
    if (status === 401) {
      throw new Error('Your Supabase sign-in session is missing or expired. Sign in again and retry.');
    }
    if (status === 503) {
      throw new Error(message || 'Supabase device registration is temporarily unavailable.');
    }
    throw new Error(message || error.message || 'Device registration could not be completed.');
  }
  if (!data || typeof data !== 'object' || typeof data.error === 'string') {
    throw new Error(data?.error || 'The server returned an invalid device registration response.');
  }
  return data;
}

export async function claimDeviceByQr(deviceId, claimToken, deviceName) {
  const id = requireDeviceId(deviceId);
  const token = typeof claimToken === 'string' ? claimToken.trim().toLowerCase() : '';
  const name = typeof deviceName === 'string' ? deviceName.trim() : '';
  if (!/^[0-9a-f]{64}$/i.test(token)) {
    throw new Error('This QR code has an invalid or missing claim credential.');
  }
  if (!name || name.length > 80) {
    throw new Error('A valid device name is required.');
  }
  const data = await invokeClaim({
    action: 'qr_claim',
    device_id: id,
    claim_token: token,
    device_name: name,
  });
  const claimedId = normalizeDeviceId(data.device_id);
  if (claimedId !== id) {
    throw new Error('The server did not confirm the QR device registration.');
  }
  return {
    deviceId: claimedId,
    deviceName: typeof data.device_name === 'string' && data.device_name.trim()
      ? data.device_name.trim()
      : name,
  };
}

export async function lookupProvisionedDevice(deviceId) {
  const id = requireDeviceId(deviceId);
  const data = await invokeClaim({
    action: 'lookup',
    device_id: id,
  });
  return {
    deviceId: normalizeDeviceId(data.device_id),
    deviceName: typeof data.device_name === 'string' ? data.device_name : '',
    active: data.active === true,
    owned: data.owned === true,
    ownedByCurrentUser: data.owned_by_current_user === true,
  };
}

export async function beginDeviceClaim(deviceId, bleSessionChallenge) {
  const id = requireDeviceId(deviceId);
  if (!/^[0-9a-f]{32}$/i.test(bleSessionChallenge || '')) {
    throw new Error('The active Bluetooth pairing session could not be verified.');
  }
  const data = await invokeClaim({
    action: 'start',
    device_id: id,
    ble_session_challenge: bleSessionChallenge.toLowerCase(),
  });
  if (!CLAIM_ID_RE.test(data.claim_id || '') ||
      !/^[0-9a-f]{64}$/i.test(data.challenge || '') ||
      !Number.isFinite(Date.parse(data.expires_at))) {
    throw new Error('The server returned an invalid device verification challenge.');
  }
  return {
    claimId: data.claim_id.toLowerCase(),
    challenge: data.challenge.toLowerCase(),
    expiresAt: Date.parse(data.expires_at),
  };
}

export async function completeDeviceClaim(deviceId, claimId, deviceName) {
  const id = requireDeviceId(deviceId);
  const trimmedName = typeof deviceName === 'string' ? deviceName.trim() : '';
  if (!CLAIM_ID_RE.test(claimId || '') || !trimmedName || trimmedName.length > 80) {
    throw new Error('A valid device name and verified pairing challenge are required.');
  }
  const data = await invokeClaim({
    action: 'claim',
    claim_id: claimId.toLowerCase(),
    device_id: id,
    device_name: trimmedName,
  });
  const claimedId = normalizeDeviceId(data.device_id);
  if (claimedId !== id || data.device_name !== trimmedName) {
    throw new Error('The server did not confirm the requested device registration.');
  }
  return { deviceId: claimedId, deviceName: data.device_name };
}
