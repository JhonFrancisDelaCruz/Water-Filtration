import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Button from './Button';
import Icon from './Icon';
import { getColors, useTheme } from '../constants/theme';
import {
  formatNtuValue,
  normalizeClarityPercentage,
  normalizeCalibratedNtuValue,
} from '../services/ntuMeasurements';

function MeasurementCard({ children, style, palette }) {
  return (
    <View style={[
      styles.card,
      style,
      { backgroundColor: palette.card, borderColor: palette.border },
    ]}>
      {children}
    </View>
  );
}

export default function SensorMeasurementCards({ reading, onOpenCalibration }) {
  const { dark } = useTheme();
  const palette = getColors(dark);
  const clarity = normalizeClarityPercentage(reading?.clarity_percentage);
  const displayClarity = clarity === null ? null : Math.max(1, clarity);
  const ntu = normalizeCalibratedNtuValue(reading);

  return (
    <View style={styles.stack}>
      <MeasurementCard palette={palette}>
        <View style={styles.heading}>
          <View style={[styles.iconWrap, { backgroundColor: palette.softSurface }]}>
            <Icon name="droplets" size={18} color={palette.textStrong} strokeWidth={1.8} />
          </View>
          <View style={styles.headingCopy}>
            <Text style={[styles.title, { color: palette.textStrong }]}>Water Clarity</Text>
            <Text style={[styles.unit, { color: palette.mutedText }]}>RELATIVE REFERENCE SCALE</Text>
          </View>
        </View>
        <Text
          accessibilityLabel={clarity === null
            ? 'Water clarity unavailable'
            : `Water clarity ${displayClarity.toFixed(0)}%`}
          style={[styles.clarityValue, { color: clarity === null ? palette.mutedText : palette.textStrong }]}
        >
          {displayClarity === null ? '--%' : `${displayClarity.toFixed(0)}%`}
        </Text>
        <View
          accessibilityRole="progressbar"
          accessibilityLabel="Relative water clarity"
          accessibilityValue={clarity === null
            ? { min: 1, max: 100 }
            : { min: 1, max: 100, now: displayClarity }}
          style={[styles.track, { backgroundColor: palette.trackBg }]}
        >
          {clarity !== null ? (
            <View
              style={[
                styles.fill,
                {
                  width: `${displayClarity}%`,
                  backgroundColor: palette.primary,
                },
              ]}
            />
          ) : null}
        </View>
        <Text style={[styles.caption, { color: palette.mutedText }]}>
          {clarity === null
            ? 'Waiting for a valid sensor reading'
            : 'Firmware-reported relative clarity; not an NTU conversion or safety assessment.'}
        </Text>
      </MeasurementCard>

      <MeasurementCard palette={palette}>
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
          accessibilityLabel={ntu === null ? 'Turbidity unavailable; calibration required' : `${formatNtuValue(ntu)}, firmware-reported`}
          style={[styles.ntuValue, { color: ntu === null ? palette.mutedText : palette.textStrong }]}
        >
          {formatNtuValue(ntu)}
        </Text>
        <Text style={[styles.caption, { color: palette.mutedText }]}>
          {ntu === null
            ? 'Calibration required'
            : 'Firmware-reported; reference-solution accuracy is unverified.'}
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
      </MeasurementCard>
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
  clarityValue: { fontSize: 34, lineHeight: 40, fontWeight: '700', marginTop: 16, fontVariant: ['tabular-nums'] },
  ntuValue: { fontSize: 28, lineHeight: 36, fontWeight: '700', marginTop: 16, fontVariant: ['tabular-nums'] },
  track: { height: 5, borderRadius: 3, overflow: 'hidden', marginTop: 10 },
  fill: { height: '100%', borderRadius: 3 },
  caption: { fontSize: 11, lineHeight: 16, marginTop: 8 },
  calibrationButton: { marginTop: 10 },
});
