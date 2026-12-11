import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Button from './Button';
import Icon from './Icon';
import { getColors, useTheme } from '../constants/theme';
import {
  formatNtuValue,
  normalizeCalibratedNtuValue,
} from '../services/ntuMeasurements';

export default function SensorMeasurementCards({ reading, onOpenCalibration }) {
  const { dark } = useTheme();
  const palette = getColors(dark);
  const ntu = normalizeCalibratedNtuValue(reading);

  return (
    <View style={styles.stack}>
      <View style={[styles.card, { backgroundColor: palette.card, borderColor: palette.border }]}>
        <View style={styles.heading}>
          <View style={[styles.iconWrap, { backgroundColor: palette.softSurface }]}>
            <Icon name="activity" size={18} color={palette.textStrong} strokeWidth={1.8} />
          </View>
          <View style={styles.headingCopy}>
            <Text style={[styles.title, { color: palette.textStrong }]}>Turbidity</Text>
            <Text style={[styles.unit, { color: palette.mutedText }]}>NTU</Text>
          </View>
        </View>
        <Text
          accessibilityLabel={ntu === null ? 'Turbidity unavailable' : formatNtuValue(ntu)}
          style={[styles.ntuValue, { color: ntu === null ? palette.mutedText : palette.textStrong }]}
        >
          {formatNtuValue(ntu)}
        </Text>
        <Text style={[styles.caption, { color: palette.mutedText }]}>
          {ntu === null
            ? 'Waiting for a valid NTU value from the ESP32'
            : 'Calculated by the ESP32 firmware.'}
        </Text>
        {ntu === null && onOpenCalibration ? (
          <Button
            title="Calibration guide"
            icon="sliders"
            variant="ghost"
            height={40}
            style={styles.calibrationButton}
            onPress={onOpenCalibration}
          />
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: 10, marginHorizontal: 12 },
  card: { borderWidth: 1, borderRadius: 16, padding: 16 },
  heading: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  iconWrap: { width: 34, height: 34, alignItems: 'center', justifyContent: 'center', borderRadius: 11 },
  headingCopy: { flex: 1, gap: 2 },
  title: { fontSize: 14, fontWeight: '700' },
  unit: { fontSize: 9, fontWeight: '600', letterSpacing: 0.8 },
  ntuValue: { fontSize: 28, lineHeight: 36, fontWeight: '700', marginTop: 16, fontVariant: ['tabular-nums'] },
  caption: { fontSize: 11, lineHeight: 16, marginTop: 8 },
  calibrationButton: { marginTop: 10 },
});
