import React, { useMemo } from 'react';
import { Text, View } from 'react-native';
import Badge from './Badge';
import Icon from './Icon';
import TurbidityChart from './TurbidityChart';
import { getColors, shadow, useTheme } from '../constants/theme';

function isNonNegativeNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function formatTime(value) {
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? new Date(timestamp).toLocaleString() : 'Time unavailable';
}

function getDigitalEvents(readings) {
  const ordered = readings
    .filter((reading) => (
      reading.mode === 'digital'
      && (reading.digital_state === 0 || reading.digital_state === 1)
      && Number.isFinite(Date.parse(reading.created_at))
    ))
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  const events = [];
  let previousState = null;

  ordered.forEach((reading) => {
    if (previousState !== null && reading.digital_state !== previousState) {
      events.push({
        id: reading.id,
        state: reading.digital_state,
        createdAt: reading.created_at,
      });
    }
    previousState = reading.digital_state;
  });

  return events.slice(-10).reverse();
}

export default function SensorModePanel({ mode, latest, readings }) {
  const { dark } = useTheme();
  const palette = getColors(dark);
  const ntu = isNonNegativeNumber(latest?.ntu) ? latest.ntu : null;
  const voltage = isNonNegativeNumber(latest?.voltage) ? latest.voltage : null;

  const ntuReadings = useMemo(() => readings
    .filter((reading) => (
      reading.mode === 'analog'
      && isNonNegativeNumber(reading.ntu)
      && Number.isFinite(Date.parse(reading.created_at))
    ))
    .map((reading) => ({
      id: reading.id,
      timestamp: reading.created_at,
      label: new Date(reading.created_at).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }),
      value: reading.ntu,
    })), [readings]);
  const digitalEvents = useMemo(() => getDigitalEvents(readings), [readings]);
  const chartMax = Math.max(500, Math.ceil(Math.max(0, ...ntuReadings.map((reading) => reading.value)) / 100) * 100);

  if (mode !== 'analog' && mode !== 'digital') return null;

  const clarity = ntu === null
    ? {
      label: 'NTU unavailable',
      background: dark ? '#38434D' : '#E5E7EB',
      color: dark ? '#CBD5E1' : '#4B5563',
    }
    : ntu <= 50
      ? { label: 'CLEAR', background: palette.successBg, color: palette.success }
      : ntu <= 500
        ? {
          label: 'CLOUDY',
          background: dark ? '#4A3A1D' : '#FEF3C7',
          color: dark ? '#FCD34D' : '#A16207',
        }
        : { label: 'DIRTY / TURBID', background: palette.dangerBg, color: palette.danger };
  const gaugeWidth = ntu === null ? '0%' : `${Math.min((ntu / 500) * 100, 100)}%`;
  const digitalState = latest?.digital_state === 0 || latest?.digital_state === 1
    ? latest.digital_state
    : null;
  const digitalCard = digitalState === 1
    ? {
      title: 'Water Status: CLEAN',
      subtitle: "Turbidity is below the sensor's hardware threshold.",
      icon: 'checkCircle',
      background: palette.successBg,
      color: palette.success,
    }
    : digitalState === 0
      ? {
        title: 'Water Status: DIRTY / TURBID',
        subtitle: "Turbidity has exceeded the sensor's hardware threshold.",
        icon: 'alertTriangle',
        background: palette.dangerBg,
        color: palette.danger,
      }
      : {
        title: 'Water Status: UNKNOWN',
        subtitle: 'Waiting for a valid digital threshold signal.',
        icon: 'info',
        background: dark ? '#38434D' : '#E5E7EB',
        color: dark ? '#CBD5E1' : '#4B5563',
      };

  return (
    <View>
      <View style={{ marginHorizontal: 12, marginBottom: 8, alignSelf: 'flex-start' }}>
        <Badge
          text={mode === 'analog' ? 'Mode: Analog (raw ADC)' : 'Mode: Digital (Threshold)'}
          tone={mode === 'analog' ? 'green' : 'yellow'}
          style={{ paddingHorizontal: 12, paddingVertical: 5 }}
        />
      </View>

      {mode === 'analog' ? (
        <>
          <View style={[styles.card, shadow, { backgroundColor: palette.card }]}>
            <Text style={[styles.title, { color: palette.textStrong }]}>Turbidity</Text>
            <Text style={[styles.primaryValue, { color: palette.value }]}>
              {ntu === null ? '-- NTU' : `${ntu.toFixed(1)} NTU`}
            </Text>

            <View style={styles.voltageRow}>
              <Text style={[styles.label, { color: palette.mutedText }]}>Sensor voltage</Text>
              <Text style={[styles.voltage, { color: palette.textStrong }]}>
                {voltage === null ? '-- V' : `${voltage.toFixed(2)} V`}
              </Text>
            </View>

            <View style={styles.clarityHeader}>
              <Text style={[styles.label, { color: palette.textStrong }]}>Clarity status</Text>
              <Text style={[styles.clarity, { color: clarity.color }]}>{clarity.label}</Text>
            </View>
            <View
              accessibilityRole="progressbar"
              accessibilityLabel={ntu === null ? 'NTU unavailable' : `${ntu.toFixed(1)} NTU`}
              style={[styles.gaugeTrack, { backgroundColor: palette.divider }]}
            >
              <View style={[styles.gaugeFill, { width: gaugeWidth, backgroundColor: clarity.color }]} />
            </View>
            <Text style={[styles.thresholds, { color: palette.mutedText }]}>
              0-50 Clear · 51-500 Cloudy · &gt;500 Dirty / Turbid NTU
            </Text>
            {ntu === null ? (
              <Text style={[styles.note, { color: palette.mutedText }]}>
                NTU requires a calibrated value in the ESP32 payload. SEN0189 does not provide an NTU value by itself.
              </Text>
            ) : null}
          </View>

          <View style={[styles.card, shadow, { backgroundColor: palette.card }]}>
            <Text style={[styles.title, { color: palette.textStrong }]}>Recent NTU trend</Text>
            {ntuReadings.length ? (
              <TurbidityChart data={ntuReadings} unit="NTU" maxValue={chartMax} />
            ) : (
              <Text style={[styles.empty, { color: palette.mutedText }]}>
                Waiting for calibrated NTU readings.
              </Text>
            )}
          </View>
        </>
      ) : (
        <>
          <View
            accessibilityLabel={digitalCard.title}
            style={[styles.digitalCard, shadow, { backgroundColor: digitalCard.background }]}
          >
            <Icon name={digitalCard.icon} size={38} color={digitalCard.color} />
            <Text style={[styles.digitalTitle, { color: digitalCard.color }]}>{digitalCard.title}</Text>
            <Text style={[styles.digitalSubtitle, { color: palette.text }]}>{digitalCard.subtitle}</Text>
            <Text style={[styles.digitalTimestamp, { color: palette.mutedText }]}>
              {latest?.created_at ? `Updated ${formatTime(latest.created_at)}` : ''}
            </Text>
          </View>

          <View style={[styles.card, shadow, { backgroundColor: palette.card }]}>
            <Text style={[styles.title, { color: palette.textStrong }]}>Digital threshold events</Text>
            {digitalEvents.length ? digitalEvents.map((event) => (
              <View key={event.id} style={[styles.eventRow, { borderBottomColor: palette.divider }]}>
                <View style={[styles.eventDot, { backgroundColor: event.state === 1 ? palette.success : palette.danger }]} />
                <Text style={[styles.eventText, { color: palette.textStrong }]}>
                  {event.state === 1 ? 'Changed to Clean' : 'Changed to Dirty / Turbid'}
                </Text>
                <Text style={[styles.eventTime, { color: palette.mutedText }]}>{formatTime(event.createdAt)}</Text>
              </View>
            )) : (
              <Text style={[styles.empty, { color: palette.mutedText }]}>No threshold changes recorded yet.</Text>
            )}
          </View>
        </>
      )}
    </View>
  );
}

const styles = {
  card: { marginHorizontal: 12, marginTop: 4, marginBottom: 8, borderRadius: 16, padding: 14 },
  title: { fontSize: 14, fontWeight: '700' },
  primaryValue: { fontSize: 38, fontWeight: '700', marginTop: 6 },
  voltageRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 6 },
  label: { fontSize: 12 },
  voltage: { fontSize: 16, fontWeight: '600' },
  clarityHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 16 },
  clarity: { fontSize: 12, fontWeight: '700' },
  gaugeTrack: { height: 12, borderRadius: 6, overflow: 'hidden', marginTop: 8 },
  gaugeFill: { height: '100%', borderRadius: 6 },
  thresholds: { fontSize: 10, marginTop: 7 },
  note: { fontSize: 10, lineHeight: 15, marginTop: 8 },
  empty: { fontSize: 11, lineHeight: 16, paddingVertical: 12 },
  digitalCard: { marginHorizontal: 12, marginTop: 4, marginBottom: 8, borderRadius: 18, padding: 22, alignItems: 'center' },
  digitalTitle: { fontSize: 20, fontWeight: '800', textAlign: 'center', marginTop: 10 },
  digitalSubtitle: { fontSize: 12, textAlign: 'center', lineHeight: 18, marginTop: 6 },
  digitalTimestamp: { fontSize: 10, textAlign: 'center', marginTop: 10 },
  eventRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 10, borderBottomWidth: 1 },
  eventDot: { width: 8, height: 8, borderRadius: 4 },
  eventText: { flex: 1, fontSize: 11, fontWeight: '600' },
  eventTime: { fontSize: 9, textAlign: 'right' },
};
