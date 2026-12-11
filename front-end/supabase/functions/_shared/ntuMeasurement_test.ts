import {
  parseClarityMeasurement,
  parseNtuMeasurement,
} from "./ntuMeasurement.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

Deno.test("uncalibrated and legacy formula values remain unavailable", () => {
  const result = parseNtuMeasurement(null, 4.12, false);
  assert(result?.ntuValue === null, "uncalibrated readings must not receive an NTU value");
  assert(result?.sensorVoltage === 4.12, "valid sensor voltage should remain available");
  assert(result?.ntuCalibrated === false, "uncalibrated readings must be marked false");
  assert(
    parseNtuMeasurement(125, 3.78, undefined)?.ntuValue === null,
    "legacy payloads without NTU fields remain compatible",
  );
});

Deno.test("keeps claimed NTU unavailable until reference calibration is approved", () => {
  const result = parseNtuMeasurement(125.4, 3.78, true);
  assert(result?.ntuValue === null, "client-reported NTU must remain unavailable without approved calibration");
  assert(result?.sensorVoltage === 3.78, "firmware voltage must be stored as received");
  assert(result?.ntuCalibrated === false, "client calibration claims must not establish calibration provenance");
});

Deno.test("rejects malformed calibrated measurements and invalid voltage", () => {
  assert(parseNtuMeasurement(-1, 3.8, true) === null, "negative NTU is invalid");
  assert(parseNtuMeasurement(3000.1, 3.8, true) === null, "NTU above the firmware cap is invalid");
  assert(parseNtuMeasurement("125", 3.8, true) === null, "string NTU must not be coerced");
  assert(parseNtuMeasurement(125, null, true) === null, "NTU without source voltage is invalid");
  assert(parseNtuMeasurement(125, 5.01, false) === null, "voltage above the sensor range is invalid");
  assert(parseNtuMeasurement(null, Number.NaN, false) === null, "non-finite voltage is invalid");
  assert(parseNtuMeasurement(125, 3.8, "true") === null, "calibration provenance must be boolean");
});

Deno.test("keeps relative clarity distinct and range-checked", () => {
  assert(parseClarityMeasurement(65.5)?.clarityPercentage === 65.5, "a separate clarity percentage should be preserved");
  assert(parseClarityMeasurement(null)?.clarityPercentage === null, "missing clarity must remain unavailable");
  assert(parseClarityMeasurement(101) === null, "clarity above 100 percent must be rejected");
});
