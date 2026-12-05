import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, ScrollView, StyleSheet } from 'react-native';
import Icon from '../components/Icon';
import Header from '../components/Header';
import Badge from '../components/Badge';
import ConnectionBanner from '../components/ConnectionBanner';
import SensorModePanel from '../components/SensorModePanel';
import TurbidityChart from '../components/TurbidityChart';
import { colors, getColors, shadow, useTheme } from '../constants/theme';
import { useAquasense } from '../services/useAquasense';
import { useMqtt } from '../services/useMqtt';
import { formatReading, isBackendConfigured } from '../services/supabase';
import { useAuth } from '../services/auth';

const statusTone = (status) => status === 'Good' ? 'green' : status === 'Warning' ? 'yellow' : status === 'Poor' ? 'red' : 'blue';

function SummaryCard({ icon, label, value, badge, tone }) {
  const { dark } = useTheme();
  const palette = getColors(dark);
  return (
    <View style={[styles.summaryCard, shadow, { backgroundColor: palette.card }]}>
      <Icon name={icon} size={18} color={palette.accent} />
      <Text style={[styles.summaryLabel, { color: palette.text }]}>{label}</Text>
      <Text style={[styles.summaryValue, { color: palette.value }]}>{value}</Text>
      <Badge text={badge} tone={tone} style={styles.smallBadge} />
    </View>
  );
}

export default function HomeScreen() {
  const { dark } = useTheme();
  const { isAdmin } = useAuth();
  const palette = getColors(dark);
  const {
    device,
    activeReadings: readings,
    activeLatest: latest,
    activeActivity: activity,
    connectionMode,
    bleSensorValid,
    bleSensorFault,
    loading,
    error,
  } = useAquasense();
  const { latest: mqttLatest, readings: mqttReadings } = useMqtt();
  const [nowMs, setNowMs] = useState(0);
  const isBleMode = connectionMode === 'bluetooth_offline';
  const reportedMode = mqttLatest?.mode === 'analog' || mqttLatest?.mode === 'digital'
    ? mqttLatest.mode
    : null;

  useEffect(() => {
    const updateTime = () => setNowMs(Date.now());
    const initial = setTimeout(updateTime, 0);
    const timer = setInterval(updateTime, 5000);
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
          && timestamp <= nowMs + 60000
          && Number.isFinite(value)
          && value >= 0
          && value <= 4095;
      })
      .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))
      .map((reading) => ({
        id: reading.id,
        label: new Date(reading.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        timestamp: reading.created_at,
        value: Number(reading.turbidity_value),
        water_status: reading.water_status,
      }));
  }, [readings, nowMs]);
  const status = isBleMode && !bleSensorValid && bleSensorFault
    ? bleSensorFault
    : latest?.water_status || (latest ? 'No status' : 'Waiting for sensor data');

  const deviceBadgeText = isBleMode
    ? (bleSensorValid || !bleSensorFault ? 'BLE Connected' : bleSensorFault)
    : activity.isOnline
      ? 'Connected'
      : latest
        ? 'Device Offline'
        : 'Waiting for data';

  return (
    <ScrollView style={[styles.screen, { backgroundColor: palette.background }]} contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
      <Header subtitle="Water Filtration Monitoring" accessMode={isAdmin ? 'Admin' : 'Viewer'} />
      <ConnectionBanner />
      {reportedMode ? (
        <SensorModePanel mode={reportedMode} latest={mqttLatest} readings={mqttReadings} />
      ) : (
        <>
      <View style={[styles.mainCard, shadow, { backgroundColor: palette.mintCard }]}>
        <Icon name="droplets" size={30} color={palette.accent} strokeWidth={1.8} />
        <Text style={[styles.mainLabel, { color: palette.text }]}>
          {isBleMode ? 'Live BLE turbidity reading (raw ADC)' : 'Latest turbidity reading (raw ADC)'}
        </Text>
        <Text style={[styles.mainValue, { color: palette.value }]}>{latest ? formatReading(latest.turbidity_value) : '--'}</Text>
        <Badge text={status} tone={statusTone(status)} style={styles.mainBadge} />
        <Text style={[styles.timestamp, { color: palette.mutedText }]}>
          {latest
            ? `Last sensor reading: ${new Date(latest.created_at).toLocaleString()}`
            : isBleMode
              ? 'Waiting for BLE sensor notification...'
              : loading
                ? 'Loading sensor readings...'
                : error
                  ? 'Could not load sensor readings.'
                  : 'No sensor reading received yet'}
        </Text>
      </View>
      <View style={styles.row}>
        <SummaryCard
          icon="trend"
          label="Device"
          value={device?.device_name || 'Aquasense'}
          badge={deviceBadgeText}
          tone={isBleMode ? (bleSensorFault ? 'yellow' : 'blue') : activity.isOnline ? 'green' : latest ? 'red' : 'blue'}
        />
        <SummaryCard icon="clock" label="Last Reading" value={latest ? new Date(latest.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : loading ? 'Loading' : '--'} badge={latest ? new Date(latest.created_at).toLocaleDateString() : 'No reading'} tone={latest ? 'blue' : 'red'} />
      </View>
      <View style={[styles.chartCard, shadow, { backgroundColor: palette.card }]}>
        <Text style={[styles.chartTitle, { color: palette.textStrong }]}>Recent Turbidity Readings</Text>
        <Text style={[styles.chartSub, { color: palette.mutedText }]}>
          {isBleMode
            ? `${chartData.length} Bluetooth BLE readings in the last five minutes`
            : error || (!isBackendConfigured ? 'Set the Supabase device ID to identify the sensor' : `${chartData.length} Supabase readings in the last five minutes`)}
        </Text>
        <View style={{ marginTop: 10 }}>
          {chartData.length ? (
            <TurbidityChart data={chartData} />
          ) : (
            <Text style={[styles.chartSub, { color: palette.mutedText }]}>
              {isBleMode
                ? 'Waiting for Bluetooth readings from ESP32-S3...'
                : loading
                  ? 'Loading recent readings...'
                  : error
                    ? 'Could not load recent readings.'
                    : !isBackendConfigured
                      ? 'Configure Supabase to view live readings.'
                      : 'No sensor readings in the last five minutes.'}
            </Text>
          )}
        </View>
      </View>
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { paddingBottom: 96 },
  mainCard: { marginHorizontal: 12, borderRadius: 20, paddingHorizontal: 22, paddingTop: 14, paddingBottom: 18 },
  mainLabel: { marginTop: 14, fontSize: 13 },
  mainValue: { fontSize: 38, fontWeight: '700', marginTop: 4 },
  mainBadge: { alignSelf: 'flex-start', marginTop: 8, paddingHorizontal: 12, paddingVertical: 3 },
  timestamp: { fontSize: 11, marginTop: 8, lineHeight: 16 },
  row: { flexDirection: 'row', gap: 12, marginHorizontal: 12, marginTop: 12 },
  summaryCard: { flex: 1, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 12 },
  summaryLabel: { marginTop: 8, fontSize: 10 },
  summaryValue: { fontSize: 15, fontWeight: '700', marginTop: 1 },
  smallBadge: { alignSelf: 'flex-start', marginTop: 4 },
  chartCard: { marginHorizontal: 12, marginTop: 12, borderRadius: 16, padding: 14 },
  chartTitle: { fontSize: 12, fontWeight: '600' },
  chartSub: { fontSize: 10, marginTop: 2, lineHeight: 15 },
});
