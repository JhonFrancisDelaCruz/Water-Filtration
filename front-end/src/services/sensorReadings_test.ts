import {
  isSensorReadingStale,
  isValidSensorReading,
  mergeSensorReadings,
  selectLatestSensorReading,
  selectRepresentativeSensorReadings,
  selectRepresentativeNtuReadings,
} from "./sensorReadings.js";
import { normalizeCalibratedNtuValue } from "./ntuMeasurements.js";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

Deno.test("latest sensor selection uses the newest valid physical ADC reading", () => {
  const now = Date.parse("2026-01-01T00:02:00Z");
  const older = {
    id: "older",
    data_source: "physical_sensor",
    turbidity_value: 1800,
    created_at: "2026-01-01T00:00:00Z",
  };
  const latest = {
    id: "latest",
    data_source: "physical_sensor",
    turbidity_value: 2200,
    created_at: "2026-01-01T00:01:00Z",
  };
  const invalid = {
    id: "invalid",
    data_source: "physical_sensor",
    turbidity_value: 5000,
    created_at: "2026-01-01T00:01:30Z",
  };

  assert(selectLatestSensorReading([latest, invalid, older], now)?.id === "latest", "a newer invalid ADC must not override the newest valid reading");
  assert(isValidSensorReading(latest, now), "a physical ADC reading in range should be valid");
  assert(!isValidSensorReading({ ...latest, data_source: "unverified" }, now), "unverified history must not be used as live sensor data");
});

Deno.test("realtime inserts merge with the last snapshot reading and become latest", () => {
  const snapshot = {
    id: "snapshot-row",
    device_reading_id: "reading-1",
    device_id: "device-1",
    data_source: "physical_sensor",
    turbidity_value: 1800,
    created_at: "2026-01-01T00:00:00Z",
  };
  const realtime = {
    id: "snapshot-row-2",
    device_reading_id: "reading-2",
    device_id: "device-1",
    data_source: "physical_sensor",
    turbidity_value: 2200,
    created_at: "2026-01-01T00:01:00Z",
  };

  const merged = mergeSensorReadings([snapshot], [realtime]);
  assert(merged.length === 2, "the current snapshot and new realtime row should both be retained");
  assert(selectLatestSensorReading(merged, Date.parse("2026-01-01T00:02:00Z"))?.device_reading_id === "reading-2", "the inserted row should drive the latest display");
  assert(mergeSensorReadings([snapshot], [{ ...snapshot }]).length === 1, "the same database row arriving from snapshot and realtime should be deduplicated");
});

Deno.test("out-of-order duplicates keep the newest physical reading", () => {
  const newest = {
    id: "latest-row",
    device_reading_id: "same-reading",
    data_source: "physical_sensor",
    turbidity_value: 500,
    created_at: "2026-01-01T00:02:00Z",
  };
  const older = {
    id: "stale-row",
    device_reading_id: "same-reading",
    data_source: "physical_sensor",
    turbidity_value: 970,
    created_at: "2026-01-01T00:01:00Z",
  };
  const merged = mergeSensorReadings([newest], [older]);

  assert(merged.length === 1, "records with the same sensor reading identity must not plot twice");
  assert(merged[0].id === "latest-row", "an older asynchronous response must not replace the newer reading");
  assert(selectLatestSensorReading(merged, Date.parse("2026-01-01T00:03:00Z"))?.turbidity_value === 500, "the newest real ADC value must remain latest");
});

Deno.test("physical ADC sequence retains zero readings and advances to the newest sample", () => {
  const values = [975, 980, 0, 0, 5, 500, 975];
  const readings = values.map((value, index) => ({
    id: `reading-${index}`,
    device_reading_id: `reading-${index}`,
    data_source: "physical_sensor",
    turbidity_value: value,
    created_at: new Date(Date.parse("2026-01-01T00:00:00Z") + index * 1000).toISOString(),
  }));
  const merged = mergeSensorReadings([], readings);
  const latest = selectLatestSensorReading(merged, Date.parse("2026-01-01T00:01:00Z"));

  assert(merged.length === values.length, "each distinct physical sample must be retained");
  assert(merged.some((reading) => reading.turbidity_value === 0), "ADC zero must not be discarded as missing");
  assert(latest?.turbidity_value === 975, "the final sensor sample must remain latest");
});

Deno.test("representative offline graph samples retain real extrema and chronological history", () => {
  const cachedReadings = Array.from({ length: 100 }, (_, index) => ({
    id: `cached-${index}`,
    device_reading_id: `cached-${index}`,
    data_source: "physical_sensor",
    turbidity_value: index === 25 ? 500 : index === 60 ? 4095 : 975,
    created_at: new Date(Date.parse("2026-01-01T00:00:00Z") + index * 60000).toISOString(),
    synced: true,
  }));
  const selected = selectRepresentativeSensorReadings(cachedReadings, 10);

  assert(selected.length <= 10, "history graph sampling must respect its visual point limit");
  assert(selected.some((reading) => reading.turbidity_value === 500), "a real low outlier must remain visible");
  assert(selected.some((reading) => reading.turbidity_value === 4095), "a real high outlier must remain visible");
  assert(selected.every((reading, index) => (
    index === 0 || Date.parse(selected[index - 1].created_at) <= Date.parse(reading.created_at)
  )), "selected cached readings must remain chronological");
  assert(selectRepresentativeSensorReadings([], 10).length === 0, "empty cached history must remain empty");
});

Deno.test("sensor reading freshness distinguishes current, stale, and invalid timestamps", () => {
  const now = Date.parse("2026-01-01T00:03:00Z");
  const recent = {
    turbidity_value: 1800,
    created_at: "2026-01-01T00:02:00Z",
  };
  const stale = {
    turbidity_value: 1800,
    created_at: "2026-01-01T00:00:00Z",
  };

  assert(!isSensorReadingStale(recent, now), "a recent sensor reading should not be stale");
  assert(isSensorReadingStale(stale, now), "a reading older than two minutes should be marked stale");
  assert(isSensorReadingStale({ ...recent, created_at: "invalid" }, now), "invalid timestamps should be stale");
});

Deno.test("readings without legacy ADC remain visible while uncalibrated NTU stays unavailable", () => {
  const uncalibrated = {
    id: "new-reading",
    device_reading_id: "new-reading",
    data_source: "physical_sensor",
    turbidity_value: null,
    sensor_voltage: 3.72,
    ntu_value: 125,
    ntu_calibrated: false,
    created_at: "2026-01-01T00:01:00Z",
  };
  assert(isValidSensorReading(uncalibrated), "a valid new sensor event must not require ADC storage");
  assert(selectLatestSensorReading([uncalibrated], Date.parse("2026-01-01T00:02:00Z"))?.id === "new-reading", "new events without ADC should drive latest-reading status");
  assert(normalizeCalibratedNtuValue(uncalibrated) === null, "unvalidated formula values must not display as NTU");
  assert(selectRepresentativeNtuReadings([uncalibrated]).length === 0, "uncalibrated values must be excluded from NTU graphs");

  const calibrated = { ...uncalibrated, ntu_calibrated: true };
  assert(normalizeCalibratedNtuValue(calibrated) === null, "client calibration claims remain unavailable without approved reference solutions");
  assert(selectRepresentativeNtuReadings([calibrated]).length === 0, "unapproved NTU values must remain out of graphs");
});
