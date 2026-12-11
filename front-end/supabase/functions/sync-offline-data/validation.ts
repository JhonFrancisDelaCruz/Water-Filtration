import { NTU_REFERENCE_CALIBRATION_APPROVED } from "../_shared/ntuMeasurement.ts";

export type JsonRecord = Record<string, unknown>;

export type ValidReading = JsonRecord & {
  device_id: string;
  device_reading_id: string;
  turbidity_value?: number | null;
  sensor_voltage?: number | null;
  ntu_value?: number | null;
  ntu_calibrated?: boolean;
  clarity_percentage?: number | null;
  water_status: string;
  created_at: string;
};

export type ValidCycle = JsonRecord & {
  device_id: string;
  start_operation_id: string;
  completion_operation_id: string | null;
  cancellation_operation_id: string | null;
  status: string;
  started_at: string;
};

export type ValidAlert = JsonRecord & {
  device_id: string;
  event_type: string;
  event_key: string;
  message: string;
  severity: string;
  created_at: string;
};

export type RecordOutcome = { id: string; synced: boolean; reason?: string };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_TIMESTAMP_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;
const WATER_STATUSES = new Set(["Good", "Warning", "Poor", "Uncalibrated"]);
const ALERT_TYPES = new Set([
  "device_offline",
  "device_online",
  "sensor_disconnected",
  "sensor_uncalibrated",
  "cloud_sync_successful",
  "cloud_sync_failed",
  "filtration_cycle_started",
  "filtration_cycle_completed",
]);
const ALERT_SEVERITIES = new Set(["critical", "warning", "info"]);

export function isRecord(value: unknown): value is JsonRecord {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

function isIsoTimestamp(value: unknown): value is string {
  return typeof value === "string"
    && ISO_TIMESTAMP_RE.test(value)
    && Number.isFinite(Date.parse(value));
}

export function isValidReading(value: unknown): value is ValidReading {
  if (!isRecord(value)) return false;
  if (!isUuid(value.device_id)
      || !isUuid(value.device_reading_id)
      || typeof value.water_status !== "string"
      || !WATER_STATUSES.has(value.water_status)
      || !isIsoTimestamp(value.created_at)) {
    return false;
  }

  const turbidityValue = value.turbidity_value;
  const sensorVoltage = value.sensor_voltage;
  const ntuValue = value.ntu_value;
  const ntuCalibrated = value.ntu_calibrated;
  const clarityPercentage = value.clarity_percentage;
  const validLegacyAdc = turbidityValue === undefined || turbidityValue === null
    || (typeof turbidityValue === "number"
      && Number.isInteger(turbidityValue)
      && turbidityValue >= 0
      && turbidityValue <= 4095);
  const validVoltage = sensorVoltage === undefined || sensorVoltage === null
    || (typeof sensorVoltage === "number"
      && Number.isFinite(sensorVoltage)
      && sensorVoltage >= 0
      && sensorVoltage <= 5);
  const validNtu = ntuValue === undefined || ntuValue === null
    || (typeof ntuValue === "number"
      && Number.isFinite(ntuValue)
      && ntuValue >= 0
      && ntuValue <= 3000);
  const validCalibrationFlag = ntuCalibrated === undefined
    || typeof ntuCalibrated === "boolean";
  const validClarity = clarityPercentage === undefined || clarityPercentage === null
    || (typeof clarityPercentage === "number"
      && Number.isFinite(clarityPercentage)
      && clarityPercentage >= 0
      && clarityPercentage <= 100);
  return validLegacyAdc
    && validVoltage
    && validNtu
    && validCalibrationFlag
    && validClarity
    && !(ntuCalibrated === true
      && (typeof ntuValue !== "number" || typeof sensorVoltage !== "number"));
}

export function prepareReadingForSync(reading: ValidReading): ValidReading {
  const ntuCalibrated = NTU_REFERENCE_CALIBRATION_APPROVED
    && reading.ntu_calibrated === true
    && typeof reading.ntu_value === "number"
    && typeof reading.sensor_voltage === "number";
  return {
    ...reading,
    turbidity_value: null,
    ntu_value: ntuCalibrated ? reading.ntu_value : null,
    ntu_calibrated: ntuCalibrated,
    clarity_percentage: reading.clarity_percentage ?? null,
  };
}

function isNullableAdc(value: unknown) {
  return value === null || (
    typeof value === "number"
    && Number.isInteger(value)
    && value >= 0
    && value <= 4095
  );
}

export function isValidCycle(value: unknown): value is ValidCycle {
  if (!isRecord(value)
      || !isUuid(value.device_id)
      || !isUuid(value.start_operation_id)
      || !(value.completion_operation_id === null || isUuid(value.completion_operation_id))
      || !(value.cancellation_operation_id === null || isUuid(value.cancellation_operation_id))
      || !isIsoTimestamp(value.started_at)
      || !isNullableAdc(value.initial_turbidity)
      || !isNullableAdc(value.final_turbidity)
      || (value.completion_operation_id !== null
        && value.completion_operation_id === value.start_operation_id)
      || (value.cancellation_operation_id !== null
        && value.cancellation_operation_id === value.start_operation_id)
      || (value.completion_operation_id !== null
        && value.completion_operation_id === value.cancellation_operation_id)) {
    return false;
  }

  const completedAt = value.completed_at;
  const cancelledAt = value.cancelled_at;
  if (!(completedAt === null || isIsoTimestamp(completedAt))
      || !(cancelledAt === null || isIsoTimestamp(cancelledAt))) {
    return false;
  }

  if (value.status === "in_progress") {
    return value.completion_operation_id === null
      && value.cancellation_operation_id === null
      && completedAt === null
      && cancelledAt === null
      && value.final_turbidity === null;
  }
  if (value.status === "completed") {
    return typeof value.completion_operation_id === "string"
      && value.cancellation_operation_id === null
      && typeof completedAt === "string"
      && cancelledAt === null
      && Date.parse(completedAt) >= Date.parse(value.started_at);
  }
  if (value.status === "cancelled") {
    return typeof value.cancellation_operation_id === "string"
      && value.completion_operation_id === null
      && typeof cancelledAt === "string"
      && completedAt === null
      && value.final_turbidity === null
      && Date.parse(cancelledAt) >= Date.parse(value.started_at);
  }
  return false;
}

export function isValidAlert(value: unknown): value is ValidAlert {
  return isRecord(value)
    && isUuid(value.device_id)
    && typeof value.event_type === "string"
    && ALERT_TYPES.has(value.event_type)
    && typeof value.event_key === "string"
    && value.event_key.length > 0
    && value.event_key.length <= 200
    && typeof value.message === "string"
    && value.message.length > 0
    && value.message.length <= 500
    && typeof value.severity === "string"
    && ALERT_SEVERITIES.has(value.severity)
    && isIsoTimestamp(value.created_at);
}

export function partitionBatch<T>(
  input: unknown[],
  validator: (item: unknown) => item is T,
  idKey: string,
  invalidReason: string,
) {
  const results: RecordOutcome[] = input.map((item) => ({
    id: isRecord(item) && typeof item[idKey] === "string" ? item[idKey] : "",
    synced: false,
    reason: validator(item) ? "not_confirmed" : invalidReason,
  }));
  const validItems: Array<{ item: T; index: number }> = [];
  input.forEach((item, index) => {
    if (validator(item)) validItems.push({ item, index });
  });
  return { results, validItems };
}

export function applyAcknowledgements<T>(
  results: RecordOutcome[],
  validItems: Array<{ item: T; index: number }>,
  acknowledgements: unknown[],
  idKey: string,
  getId: (item: T) => string,
  caseInsensitiveId = false,
) {
  validItems.forEach(({ item, index }, acknowledgementIndex) => {
    const acknowledgement = acknowledgements[acknowledgementIndex];
    const acknowledgementId = isRecord(acknowledgement) ? String(acknowledgement[idKey]) : "";
    const expectedId = getId(item);
    if (isRecord(acknowledgement)
        && acknowledgement.synced === true
        && (caseInsensitiveId
          ? acknowledgementId.toLowerCase() === expectedId.toLowerCase()
          : acknowledgementId === expectedId)) {
      results[index] = { id: expectedId, synced: true };
    } else {
      results[index].reason = "not_confirmed";
    }
  });
  return results;
}
