export function getBleReconnectDelay(attempt) {
  if (!Number.isInteger(attempt) || attempt < 0) return null;
  return Math.min(15000, 2000 * (2 ** Math.min(attempt, 3)));
}

export function getBleReconnectStatus({
  autoReconnect,
  manualDisconnect,
  adapterPoweredOn,
  attempts,
}) {
  if (!autoReconnect || manualDisconnect || !adapterPoweredOn) return 'disconnected';
  if (!Number.isInteger(attempts) || attempts < 0) return 'error';
  return 'reconnecting';
}
