
import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, ScrollView, StyleSheet } from 'react-native';
import Icon from '../components/Icon';
import Header from '../components/Header';
import Badge from '../components/Badge';
import TurbidityChart from '../components/TurbidityChart';
import FiltrationCycleSection from '../components/FiltrationCycleSection';
import { colors, getColors, shadow, useTheme } from '../constants/theme';
import { useAquasense } from '../services/useAquasense';
import { formatReading, getDeviceActivity, isBackendConfigured } from '../services/supabase';

function sensorState(latest, isFresh) {
  if (!latest) return 'Waiting for sensor data';
  return isFresh ? 'Connected' : 'Device Offline';
}

function displayWaterStatus(status) {
  switch (String(status || '').trim().toLowerCase()) {
    case 'good':
      return 'Good';
    case 'warning':
    case 'moderate':
      return 'Moderate';
    case 'poor':
      return 'Poor';
    default:
      return 'Uncalibrated';
  }
}

export default function MonitorScreen() {
  const { dark } = useTheme();
  const palette = getColors(dark);
  const { readings, loading, error, lastSyncedAt, backendStatus } = useAquasense();
  const [nowMs, setNowMs] = useState(0);
  const latest = readings[0] || null;
  const activity = getDeviceActivity(null, latest, nowMs);
  const sensor = sensorState(latest, activity.isOnline);

  useEffect(() => {
    const updateTime = () => setNowMs(Date.now());
    const initial = setTimeout(updateTime, 0);
    const timer = setInterval(updateTime, 15000);
    return () => {
      clearTimeout(initial);
      clearInterval(timer);
    };
  }, []);

  const chartData = useMemo(() => {
    if (!nowMs || !readings.length) return [];
    const cutoff = nowMs - 5 * 60 * 1000;

    return readings
      .filter((reading) => {
        const timestamp = Date.parse(reading.created_at);
        const value = Number(reading.turbidity_value);
        return Number.isFinite(timestamp)
          && timestamp >= cutoff
          && timestamp <= nowMs
          && Number.isFinite(value)
          && value >= 0
          && value <= 4095;
      })
      .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))
      .map((reading) => ({
        label: new Date(reading.created_at).toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        }),
        timestamp: reading.created_at,
        value: Number(reading.turbidity_value),
      }));
  }, [nowMs, readings]);

  const waterStatus = displayWaterStatus(latest?.water_status);
  const waterStatusColors = waterStatus === 'Good'
    ? {
      background: dark ? '#214C38' : '#D3F0DF',
      text: dark ? '#8FE2AE' : '#17703F',
    }
    : waterStatus === 'Moderate'
      ? {
        background: dark ? '#4A3A1D' : '#FEF3C7',
        text: dark ? '#FCD34D' : '#A16207',
      }
      : waterStatus === 'Poor'
        ? { background: palette.dangerBg, text: palette.danger }
        : {
          background: dark ? '#38434D' : '#E5E7EB',
          text: dark ? '#CBD5E1' : '#4B5563',
        };

  return (
    <ScrollView
      style={[styles.screen, { backgroundColor: palette.background }]}
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}
    >
      <Header subtitle="Real-time turbidity sensor monitoring" />

      <View style={[styles.mainCard, shadow, { backgroundColor: palette.mintCard }]}>
        <View style={styles.statusHeader}>
          <Icon name="droplets" size={24} color={palette.accent} strokeWidth={1.8} />
          <Text style={[styles.mainLabel, { color: palette.textStrong }]}>
            Water Quality Status
          </Text>
          <View style={[styles.statusBadge, { backgroundColor: waterStatusColors.background }]}>
            <Text style={[styles.statusBadgeText, { color: waterStatusColors.text }]}>
              {waterStatus}
            </Text>
          </View>
        </View>

        <Text style={[styles.statusReadingLabel, { color: palette.mutedText }]}>
          Latest turbidity reading - raw ADC
        </Text>
        <Text style={[styles.mainValue, { color: palette.value }]}>
          {latest ? formatReading(latest.turbidity_value) : '-- ADC'}
        </Text>

        <Text style={[styles.timestamp, { color: palette.mutedText }]}>
          {latest
            ? `Last sensor reading: ${new Date(latest.created_at).toLocaleString()}`
            : 'No sensor reading received yet'}
        </Text>
      </View>

      <View style={[styles.card, shadow, { backgroundColor: palette.card }]}>
        <View style={styles.titleRow}>
          <View style={{ flex: 1 }}>
            <Text style={[styles.cardTitle, { color: palette.textStrong }]}>
              Live turbidity graph
            </Text>

            <Text style={[styles.cardSub, { color: palette.mutedText }]}>
              {error ||
                (isBackendConfigured
                  ? `Last five minutes - ${chartData.length} sensor readings`
                  : 'Configure the Supabase device ID to identify the sensor.')}
            </Text>
          </View>

          <Badge
            text={sensor}
            tone={activity.isOnline ? 'green' : latest ? 'red' : 'blue'}
            style={styles.liveBadge}
          />
        </View>

        <View style={{ marginTop: 10 }}>
          {chartData.length > 0 ? (
            <TurbidityChart data={chartData} />
          ) : (
            <Text style={[styles.cardSub, styles.empty, { color: palette.mutedText }]}>
              {loading
                ? 'Loading recent sensor readings...'
                : error
                  ? 'Could not load recent readings.'
                  : !isBackendConfigured
                    ? 'Configure Supabase to view live sensor readings.'
                    : 'No sensor readings in the last five minutes.'}
            </Text>
          )}
        </View>
      </View>

      <View style={{ marginTop: 12 }}>
        <FiltrationCycleSection />
      </View>

      <View style={[styles.card, shadow, { backgroundColor: palette.card }]}>
        <Text style={[styles.cardTitle, { color: palette.textStrong }]}>
          Connection details
        </Text>

        <View style={styles.infoRow}>
          <Text style={[styles.infoLabel, { color: palette.text }]}>
            Sensor data
          </Text>
          <Text style={[styles.infoValue, { color: activity.isOnline ? palette.success : palette.danger }]}>
            {sensor}
          </Text>
        </View>

        <View style={styles.infoRow}>
          <Text style={[styles.infoLabel, { color: palette.text }]}>
            Supabase connection
          </Text>
          <Text style={[styles.infoValue, { color: palette.text }]}>
            {backendStatus}
          </Text>
        </View>

        <View style={styles.infoRow}>
          <Text style={[styles.infoLabel, { color: palette.text }]}>
            Last sensor reading
          </Text>
          <Text style={[styles.infoValue, { color: palette.text }]}>
            {activity.lastSeen
              ? activity.lastSeen.toLocaleString()
              : 'Waiting for first reading'}
          </Text>
        </View>

        <View style={styles.infoRow}>
          <Text style={[styles.infoLabel, { color: palette.text }]}>
            App sync
          </Text>
          <Text style={[styles.infoValue, { color: palette.text }]}>
            {lastSyncedAt
              ? lastSyncedAt.toLocaleTimeString()
              : 'Not connected'}
          </Text>
        </View>
      </View>

      <Text style={[styles.disclaimer, { color: palette.mutedText }]}>
        Readings are raw ADC values, not NTU. Turbidity alone does not determine whether water is safe to drink.
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { paddingBottom: 96 },
  mainCard: { marginHorizontal: 12, borderRadius: 20, paddingHorizontal: 16, paddingTop: 14, paddingBottom: 18 },
  statusHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  mainLabel: { flex: 1, minWidth: 120, fontSize: 14, fontWeight: '600' },
  statusBadge: { borderRadius: 20, paddingHorizontal: 12, paddingVertical: 5 },
  statusBadgeText: { fontSize: 12, fontWeight: '700' },
  statusReadingLabel: { marginTop: 14, fontSize: 11 },
  mainValue: { fontSize: 36, fontWeight: '700', marginTop: 2 },
  timestamp: { fontSize: 11, marginTop: 8, textAlign: 'center', paddingHorizontal: 10 },
  card: { marginHorizontal: 12, marginTop: 12, borderRadius: 16, padding: 14 },
  titleRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10 },
  cardTitle: { fontSize: 14, fontWeight: '600' },
  cardSub: { fontSize: 10, marginTop: 3, lineHeight: 15 },
  liveBadge: { paddingVertical: 2, flexShrink: 0 },
  infoRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginTop: 14 },
  infoLabel: { flex: 1, fontSize: 12 },
  infoValue: { flexShrink: 1, fontSize: 12, textAlign: 'right' },
  empty: { paddingVertical: 16 },
  disclaimer: { marginHorizontal: 18, marginTop: 14, marginBottom: 10, fontSize: 11, lineHeight: 16, textAlign: 'center' },
});
