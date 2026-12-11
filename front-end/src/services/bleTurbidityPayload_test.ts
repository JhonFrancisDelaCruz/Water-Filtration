import { parseBleTurbidityPayload } from "./bleTurbidityPayload.js";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const readingId = "c0894a42-4674-4a2d-b6ad-85d33db7fe39";

Deno.test("T2 BLE payload preserves appended raw ADC for offline readings", () => {
  const parsed = parseBleTurbidityPayload(
    `T2|U|1|4|1764900000|${readingId}|1|3.720|null|0|62.5|0`,
  );
  assert(parsed?.valid, "valid T2 events should remain available");
  assert(parsed.adc === 0, "ADC zero must be preserved from the BLE payload");
  assert(parsed.sensorVoltage === 3.72, "sensor voltage remains separate");
  assert(parsed.ntuValue === null && parsed.ntuCalibrated === false, "uncalibrated NTU remains unavailable");
});

Deno.test("legacy T2 payload remains readable but has no syncable ADC", () => {
  const parsed = parseBleTurbidityPayload(
    `T2|U|1|4|1764900000|${readingId}|1|3.720|null|0|62.5`,
  );
  assert(parsed?.valid, "legacy T2 events remain available for live status");
  assert(parsed.adc === null, "missing ADC must not be reconstructed from voltage");
});

Deno.test("T2 payload rejects malformed and out-of-range ADC", () => {
  assert(
    parseBleTurbidityPayload(`T2|U|1|4|1764900000|${readingId}|1|3.720|null|0|62.5|4096`) === null,
    "ADC above the 12-bit range must be rejected",
  );
  assert(
    parseBleTurbidityPayload(`T2|U|1|4|1764900000|${readingId}|1|3.720|null|0|62.5|1.5`) === null,
    "fractional ADC must be rejected",
  );
});
