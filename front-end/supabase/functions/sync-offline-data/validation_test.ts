import {
  applyAcknowledgements,
  isValidCycle,
  isValidReading,
  partitionBatch,
  prepareReadingForSync,
} from "./validation.ts";

const readingId = "c0894a42-4674-4a2d-b6ad-85d33db7fe39";
const secondReadingId = "2eb8c96e-6cc4-4c86-afc1-df2865fd3ec6";
const startOperationId = "8d04d01f-71a2-4caa-a0b0-6a1cbfb5f9ae";
const completionOperationId = "4fb21392-e811-49ed-8a8e-17e1889195f7";
const deviceId = crypto.randomUUID();
const timestamp = "2026-12-05T02:00:00.000Z";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function reading(id: string, value = 123) {
  return {
    device_id: deviceId,
    device_reading_id: id,
    turbidity_value: value,
    water_status: "Uncalibrated",
    created_at: timestamp,
  };
}

Deno.test("malformed reading is isolated from valid records in the same batch", () => {
  const { results, validItems } = partitionBatch(
    [reading(readingId), reading(secondReadingId, 4096)],
    isValidReading,
    "device_reading_id",
    "invalid_reading",
  );
  assert(validItems.length === 1, "only the valid record should be sent to SQL");
  assert(results[0].reason === "not_confirmed", "valid record awaits server confirmation");
  assert(results[1].reason === "invalid_reading", "bad ADC value should be rejected independently");
});

Deno.test("offline sync preserves ADC and strips unapproved NTU values", () => {
  const withNtu = {
    ...reading(readingId),
    sensor_voltage: 3.78,
    ntu_value: 125.4,
    ntu_calibrated: true,
    clarity_percentage: 72.5,
  };
  assert(isValidReading(withNtu), "bounded calibrated NTU and voltage should pass");
  const legacy = reading(secondReadingId);
  assert(isValidReading(legacy), "legacy ADC-only queue records remain syncable");
  const preparedLegacy = prepareReadingForSync(legacy);
  assert(preparedLegacy.turbidity_value === 123, "the original ADC must be sent to Supabase");
  assert(preparedLegacy.ntu_value === null && preparedLegacy.ntu_calibrated === false, "legacy records must not be treated as calibrated NTU");
  const preparedUncalibrated = prepareReadingForSync({
    ...legacy,
    sensor_voltage: 3.78,
    ntu_value: 125.4,
  });
  assert(preparedUncalibrated.ntu_value === null, "formula-derived NTU without calibration provenance must be discarded");
  const preparedCalibrated = prepareReadingForSync(withNtu);
  assert(preparedCalibrated.turbidity_value === 123, "calibrated metadata must not replace the original ADC");
  assert(
    preparedCalibrated.ntu_value === null && preparedCalibrated.ntu_calibrated === false,
    "client-reported calibration must not enable offline NTU storage",
  );
  assert(preparedCalibrated.clarity_percentage === 72.5, "separate clarity data must be preserved");
  assert(!isValidReading({ ...withNtu, ntu_value: 3001 }), "NTU above range must be rejected");
  assert(!isValidReading({ ...withNtu, clarity_percentage: 101 }), "clarity above range must be rejected");
  assert(!isValidReading({ ...withNtu, sensor_voltage: 5.1 }), "sensor voltage above range must be rejected");
  assert(!isValidReading({ ...withNtu, sensor_voltage: null }), "NTU without a source voltage must be rejected");
  assert(!isValidReading({ ...legacy, turbidity_value: null }), "a missing ADC must not be sent to a NOT NULL column");
  assert(!isValidReading({ ...legacy, turbidity_value: 4096 }), "out-of-range ADC must be rejected");
  assert(isValidReading({ ...legacy, turbidity_value: 0 }), "ADC zero must remain syncable");
});

Deno.test("cycle cannot reuse its start operation ID as a completion", () => {
  const cycle = {
    device_id: deviceId,
    start_operation_id: startOperationId,
    completion_operation_id: startOperationId,
    cancellation_operation_id: null,
    status: "completed",
    started_at: timestamp,
    completed_at: "2026-12-05T02:10:00.000Z",
    cancelled_at: null,
    initial_turbidity: 123,
    final_turbidity: 100,
  };
  assert(!isValidCycle(cycle), "reused operation IDs must be rejected");

  const validCycle = {
    device_id: deviceId,
    start_operation_id: startOperationId,
    completion_operation_id: completionOperationId,
    cancellation_operation_id: null,
    status: "completed",
    started_at: timestamp,
    completed_at: "2026-12-05T02:10:00.000Z",
    cancelled_at: null,
    initial_turbidity: 123,
    final_turbidity: 100,
  };
  assert(isValidCycle(validCycle), "distinct valid operation IDs should pass");
});

Deno.test("partial or conflicting acknowledgements never mark failed records synced", () => {
  const input = [reading(readingId), reading(secondReadingId)];
  const { results, validItems } = partitionBatch(input, isValidReading, "device_reading_id", "invalid_reading");
  applyAcknowledgements(
    results,
    validItems,
    [
      { device_reading_id: readingId, synced: true },
      { device_reading_id: secondReadingId, synced: false },
    ],
    "device_reading_id",
    (item) => item.device_reading_id,
  );
  assert(results[0].synced, "confirmed record should be acknowledged");
  assert(!results[1].synced, "rejected record must remain pending");
});

Deno.test("retry requires a matching server acknowledgement", () => {
  const input = [reading(readingId)];
  const { results, validItems } = partitionBatch(input, isValidReading, "device_reading_id", "invalid_reading");
  applyAcknowledgements(
    results,
    validItems,
    [{ device_reading_id: secondReadingId, synced: true }],
    "device_reading_id",
    (item) => item.device_reading_id,
  );
  assert(!results[0].synced, "an acknowledgement for a different ID must not clear the queue");

  const retry = partitionBatch(input, isValidReading, "device_reading_id", "invalid_reading");
  applyAcknowledgements(
    retry.results,
    retry.validItems,
    [{ device_reading_id: readingId, synced: true }],
    "device_reading_id",
    (item) => item.device_reading_id,
  );
  assert(retry.results[0].synced, "a confirmed idempotent retry should be acknowledged");
});
