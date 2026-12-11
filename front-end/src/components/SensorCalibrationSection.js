import React from 'react';
import { StyleSheet, Text } from 'react-native';
import Card from './Card';
import { getColors, useTheme } from '../constants/theme';
import { useAquasense } from '../services/useAquasense';
import { useMqtt } from '../services/useMqtt';
import { useDevice } from '../services/deviceContext';
import { formatNtuValue, normalizeCalibratedNtuValue } from '../services/ntuMeasurements';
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
  const ntu = normalizeCalibratedNtuValue(latest);

  if (!isOwner) return null;

  return (
    <Card title="Turbidity Calibration" icon="sliders" style={styles.card}>
      <Text style={[styles.label, { color: palette.mutedText }]}>LATEST TURBIDITY STATUS</Text>
      <Text style={[styles.reading, { color: ntu === null ? palette.mutedText : palette.textStrong }]}>
        {formatNtuValue(ntu)}
      </Text>
      <Text style={[styles.body, { color: palette.mutedText, marginTop: 8 }]}>
        {ntu === null
          ? 'Calibration required. The firmware does not currently report a calibrated turbidity status.'
          : 'Firmware-reported NTU is displayed without recalculation; reference-solution accuracy is unverified.'}
      </Text>
      <Text style={[styles.instructions, { color: palette.text }]}>
        Verify the clean-water voltage reference against the assembled sensor before enabling NTU
        reporting. The app does not calculate NTU from raw sensor counts or convert historical
        readings. Known NTU reference solutions are required to validate measurement accuracy.
      </Text>
      <Text style={[styles.disclaimer, { color: palette.mutedText }]}>
        Turbidity is a sensor measurement and does not establish drinking-water safety.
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
