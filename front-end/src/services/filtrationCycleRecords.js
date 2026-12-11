import { normalizeDeviceId } from './deviceScope.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isValidCycleIdentity(cycle, deviceId) {
  const startedAt = Date.parse(cycle?.started_at || '');
  return Boolean(
    cycle
    && normalizeDeviceId(cycle.device_id) === deviceId
    && typeof cycle.id === 'string'
    && cycle.id.trim()
    && UUID_RE.test(cycle.start_operation_id || '')
    && Number.isSafeInteger(cycle.cycle_number)
    && cycle.cycle_number > 0
    && Number.isFinite(startedAt),
  );
}

function uniqueCycles(cycles, isValid, deviceId) {
  if (!Array.isArray(cycles) || !deviceId) return [];

  const seen = new Set();
  return cycles
    .filter((cycle) => isValid(cycle, deviceId))
    .sort((left, right) => (
      left.cycle_number - right.cycle_number
      || Date.parse(left.started_at) - Date.parse(right.started_at)
    ))
    .filter((cycle) => {
      const keys = [
        `id:${cycle.id.toLowerCase()}`,
        `operation:${cycle.start_operation_id.toLowerCase()}`,
        `number:${cycle.cycle_number}`,
      ];
      if (cycle.completion_operation_id) {
        keys.push(`operation:${cycle.completion_operation_id.toLowerCase()}`);
      }
      if (keys.some((key) => seen.has(key))) return false;
      keys.forEach((key) => seen.add(key));
      return true;
    });
}

export function getValidCompletedCycles(cycles, deviceId) {
  const scopedDeviceId = normalizeDeviceId(deviceId);
  return uniqueCycles(cycles, (cycle, scopedId) => {
    const startedAt = Date.parse(cycle?.started_at || '');
    const completedAt = Date.parse(cycle?.completed_at || '');
    const startOperationId = String(cycle?.start_operation_id || '');
    const completionOperationId = String(cycle?.completion_operation_id || '');
    return isValidCycleIdentity(cycle, scopedId)
      && cycle.status === 'completed'
      && cycle.cancelled_at == null
      && cycle.cancellation_operation_id == null
      && UUID_RE.test(completionOperationId)
      && completionOperationId.toLowerCase() !== startOperationId.toLowerCase()
      && Number.isFinite(completedAt)
      && completedAt >= startedAt;
  }, scopedDeviceId);
}

export function getValidInProgressCycles(cycles, deviceId) {
  const scopedDeviceId = normalizeDeviceId(deviceId);
  return uniqueCycles(cycles, (cycle, scopedId) => (
    isValidCycleIdentity(cycle, scopedId)
    && cycle.status === 'in_progress'
    && cycle.completed_at == null
    && cycle.cancelled_at == null
    && cycle.completion_operation_id == null
    && cycle.cancellation_operation_id == null
  ), scopedDeviceId);
}

export function calculateRemainingCycles(requiredCycleCount, completedCycleCount) {
  if (!Number.isSafeInteger(requiredCycleCount)
      || requiredCycleCount < 0
      || !Number.isSafeInteger(completedCycleCount)
      || completedCycleCount < 0) {
    return null;
  }
  return Math.max(0, requiredCycleCount - completedCycleCount);
}

export function calculateCycleProgress(completedCycleCount, estimatedTargetCycles) {
  if (!Number.isSafeInteger(completedCycleCount)
      || completedCycleCount < 0
      || !Number.isSafeInteger(estimatedTargetCycles)
      || estimatedTargetCycles <= 0) {
    return null;
  }
  return Math.max(0, Math.min(100, Math.round(
    (completedCycleCount / estimatedTargetCycles) * 100,
  )));
}
