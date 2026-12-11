import React from 'react';
import { StyleSheet, Text } from 'react-native';
import Card from './Card';
import { getColors, useTheme } from '../constants/theme';
import { useAquasense } from '../services/useAquasense';
import { useMqtt } from '../services/useMqtt';
import { useDevice } from '../services/deviceContext';
import { formatNtuValue, normalizeNtuValue } from '../services/ntuMeasurements';
import { selectLatestSensorReading } from '../services/sensorReadings';

export default function SensorCalibrationSection() {
  const {
    activeLatest,
    connectionMode,
    offlineModeEnabled,
  } = useAquasense();
  const { latest: mqttLatest, now } = useMqtt();
  const { isOwner } = useDevice();
  const { dark } = useTheme();
  const palette = getColors(dark);
  const latest = selectLatestSensorReading(
    connectionMode === 'wifi_online' && !offlineModeEnabled
      ? [activeLatest, mqttLatest]
      : [activeLatest],
    now,
  );
  const ntu = normalizeNtuValue(latest?.ntu_value);

  if (!isOwner) return null;

  return (
    <Card title="Turbidity Calibration" icon="sliders" style={styles.card}>
      <Text style={[styles.label, { color: palette.mutedText }]}>LATEST FIRMWARE MEASUREMENT</Text>
      <Text style={[styles.reading, { color: ntu === null ? palette.mutedText : palette.textStrong }]}>
        {formatNtuValue(ntu)}
      </Text>
      <Text style={[styles.body, { color: palette.mutedText, marginTop: 8 }]}>
        The app displays NTU received from the ESP32 without recalculating it. Historical readings
        without an NTU value remain unavailable.
      </Text>
      <Text style={[styles.instructions, { color: palette.text }]}>
        To enable NTU, measure the SEN0189 AO-to-GND output with a multimeter while the probe is
        stable in clean or distilled water. Set TURBIDITY_V_CLEAR_VOLTS in
        Aquasense_ESP32/config.h to that measured value and compile the firmware. The current source
        reference is 3.72 V; verify it against the assembled sensor. TURBIDITY_CALIBRATED controls
        Good/Poor status classification, not the NTU polynomial.
      </Text>
      <Text style={[styles.disclaimer, { color: palette.mutedText }]}>
        No sample voltage is assumed for your sensor. NTU values describe turbidity and do not
        certify drinking-water safety.
      </Text>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { paddingBottom: 14 },
  label: { fontSize: 10, fontWeight: '700', letterSpacing: 0.7, marginTop: 4 },
  reading: { fontSize: 24, fontWeight: '700', marginTop: 4 },
  body: { fontSize: 12, lineHeight: 17, marginTop: 4 },
  instructions: { fontSize: 12, lineHeight: 18, marginTop: 12 },
  disclaimer: { fontSize: 10, lineHeight: 15, marginTop: 8 },
});
