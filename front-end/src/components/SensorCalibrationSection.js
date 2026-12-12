import React from 'react';
import { StyleSheet, Text } from 'react-native';
import Card from './Card';
import { getColors, useTheme } from '../constants/theme';
import { useAquasense } from '../services/useAquasense';
import { useDevice } from '../services/deviceContext';
import { formatNtuValue, normalizeCalibratedNtuValue } from '../services/ntuMeasurements';

export default function SensorCalibrationSection() {
  const { activeLatest } = useAquasense();
  const { isOwner } = useDevice();
  const { dark } = useTheme();
  const palette = getColors(dark);
  const ntu = normalizeCalibratedNtuValue(activeLatest);

  if (!isOwner) return null;

  return (
    <Card title="NTU Reading" icon="activity" style={styles.card}>
      <Text style={[styles.label, { color: palette.mutedText }]}>LATEST VALUE</Text>
      <Text style={[styles.reading, { color: ntu === null ? palette.mutedText : palette.textStrong }]}>
        {formatNtuValue(ntu)}
      </Text>
      <Text style={[styles.body, { color: palette.mutedText }]}>
        {ntu === null
          ? 'A calibrated NTU value is not available yet.'
          : 'Live NTU value received from the ESP32.'}
      </Text>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { paddingBottom: 14 },
  label: { fontSize: 10, fontWeight: '700', letterSpacing: 0.7, marginTop: 4 },
  reading: { fontSize: 24, fontWeight: '700', marginTop: 4 },
  body: { fontSize: 11, lineHeight: 16, marginTop: 8 },
});
