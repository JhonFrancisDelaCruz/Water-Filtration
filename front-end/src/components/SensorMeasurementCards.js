import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Button from './Button';
import Icon from './Icon';
import { getColors, useTheme } from '../constants/theme';
import {
  formatNtuValue,
  normalizeCalibratedNtuValue,
} from '../services/ntuMeasurements';
import { calculateClarityResult } from '../services/sensorCalibrationMath';

export default function SensorMeasurementCards({ reading, onOpenCalibration }) {
  const { dark } = useTheme();
  const palette = getColors(dark);
  const ntu = normalizeCalibratedNtuValue(reading);
  // turbidity_value is the ADC reading received and stored for this physical sensor.
  // Calculate the display locally; do not depend on a precomputed clarity_percentage.
  const rawAdc = reading?.turbidity_value ?? reading?.raw_adc ?? reading?.adc;
  const clarityResult = calculateClarityResult(rawAdc);
  const displayClarity = clarityResult.percentage;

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
      <View style={[styles.card, { backgroundColor: palette.card, borderColor: palette.border }]}>
        <View style={styles.heading}>
          <View style={[styles.iconWrap, { backgroundColor: palette.softSurface }]}>
            <Icon name="droplet" size={18} color={palette.textStrong} strokeWidth={1.8} />
          </View>
          <View style={styles.headingCopy}>
            <Text style={[styles.title, { color: palette.textStrong }]}>Water Clarity</Text>
            <Text style={[styles.unit, { color: palette.mutedText }]}>RELATIVE REFERENCE SCALE</Text>
          </View>
          <Text
            accessibilityLabel={displayClarity === null ? 'Water clarity unavailable' : `Water clarity ${displayClarity} percent`}
            style={[styles.clarityValue, { color: displayClarity === null ? palette.mutedText : palette.textStrong }]}
          >
            {displayClarity === null ? '--%' : `${displayClarity.toFixed(2)}%`}
          </Text>
        </View>
        <View
          accessibilityRole="progressbar"
          accessibilityLabel="Relative water clarity"
          accessibilityValue={displayClarity === null
            ? { min: 0, max: 100 }
            : { min: 0, max: 100, now: displayClarity }}
          style={[styles.clarityTrack, { backgroundColor: palette.divider }]}
        >
          <View
            style={[
              styles.clarityFill,
              {
                width: displayClarity === null ? '0%' : `${displayClarity}%`,
                backgroundColor: palette.success,
              },
            ]}
          />
        </View>
        <Text style={[styles.caption, { color: palette.mutedText }]}>
          {displayClarity === null
            ? 'Waiting for a valid ADC sensor reading.'
            : 'Calculated from the received ADC reading using the app reference scale; not a certified water-quality measurement.'}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: 10, marginHorizontal: 12 },
  card: { borderWidth: 1, borderRadius: 10, padding: 16 },
  heading: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  iconWrap: { width: 34, height: 34, alignItems: 'center', justifyContent: 'center', borderRadius: 8 },
  headingCopy: { flex: 1, gap: 2 },
  title: { fontSize: 14, fontWeight: '700' },
  unit: { fontSize: 9, fontWeight: '600', letterSpacing: 0.8 },
  ntuValue: { fontSize: 28, lineHeight: 36, fontWeight: '700', marginTop: 16, fontVariant: ['tabular-nums'] },
  clarityValue: { fontSize: 20, fontWeight: '800', fontVariant: ['tabular-nums'] },
  clarityTrack: { height: 9, borderRadius: 2, overflow: 'hidden', marginTop: 18 },
  clarityFill: { height: '100%', borderRadius: 2 },
  caption: { fontSize: 11, lineHeight: 16, marginTop: 8 },
  calibrationButton: { marginTop: 10 },
});
