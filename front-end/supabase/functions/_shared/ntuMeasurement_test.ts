import { parseNtuMeasurement } from "./ntuMeasurement.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

Deno.test("accepts nullable NTU for older or uncalibrated sensor events", () => {
  const result = parseNtuMeasurement(null, 4.12);
  assert(result?.ntuValue === null, "uncalibrated readings must not receive an NTU value");
  assert(result?.sensorVoltage === 4.12, "valid sensor voltage should remain available");
  assert(
    parseNtuMeasurement(undefined, undefined)?.ntuValue === null,
    "legacy payloads without NTU fields remain compatible",
  );
});

Deno.test("accepts actual bounded NTU and voltage without recalculating them", () => {
  const result = parseNtuMeasurement(125.4, 3.78);
  assert(result?.ntuValue === 125.4, "firmware NTU must be stored as received");
  assert(result?.sensorVoltage === 3.78, "firmware voltage must be stored as received");
});

Deno.test("rejects malformed, out-of-range, or unsupported NTU measurements", () => {
  assert(parseNtuMeasurement(-1, 3.8) === null, "negative NTU is invalid");
  assert(parseNtuMeasurement(3000.1, 3.8) === null, "NTU above the firmware cap is invalid");
  assert(parseNtuMeasurement("125", 3.8) === null, "string NTU must not be coerced");
  assert(parseNtuMeasurement(125, null) === null, "NTU without source voltage is invalid");
  assert(parseNtuMeasurement(125, 5.01) === null, "voltage above the sensor range is invalid");
  assert(parseNtuMeasurement(null, Number.NaN) === null, "non-finite voltage is invalid");
});
