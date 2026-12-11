import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, ScrollView, StyleSheet } from 'react-native';
import Icon from '../components/Icon';
import Button from '../components/Button';
import Header from '../components/Header';
import Badge from '../components/Badge';
import ConnectionBanner from '../components/ConnectionBanner';
import NoDeviceState from '../components/NoDeviceState';
import SensorMeasurementCards from '../components/SensorMeasurementCards';
import TurbidityChart from '../components/TurbidityChart';
import { getColors, shadow, useTheme } from '../constants/theme';
import { useAquasense } from '../services/useAquasense';
import { useMqtt } from '../services/useMqtt';
import { isBackendConfigured } from '../services/supabase';
import { normalizeAdcValue } from '../services/sensorCalibrationMath';
import {
  isSensorReadingStale,
  isValidSensorReading,
  mergeSensorReadings,
  selectLatestSensorReading,
} from '../services/sensorReadings';

function SummaryCard({ icon, label, value, badge, tone }) {
  const { dark } = useTheme();
  const palette = getColors(dark);
  return (
    <View style={[styles.summaryCard, !dark && shadow, { backgroundColor: palette.card, borderColor: palette.border, borderWidth: 1 }]}>
      <Icon name={icon} size={18} color={palette.neutralText} />
      <Text style={[styles.summaryLabel, { color: palette.text }]}>{label}</Text>
      <Text style={[styles.summaryValue, { color: palette.value }]}>{value}</Text>
      <Badge text={badge} tone={tone} style={styles.smallBadge} />
    </View>
  );
}

export default function HomeScreen({ onRegisterDevice, onOpenCalibration }) {
  const { dark } = useTheme();
  const palette = getColors(dark);
  const {
    device,
    activeReadings: storedReadings,
    activeActivity: activity,
    connectionMode,
    offlineModeEnabled,
    bleSensorValid,
    bleSensorFault,
    loading,
    error,
    activeDeviceId,
    refresh,
  } = useAquasense();
  const { readings: mqttReadings, status: mqttStatus } = useMqtt();
  const [nowMs, setNowMs] = useState(0);
  const [retrying, setRetrying] = useState(false);
  const isBleMode = connectionMode === 'bluetooth_offline';
  const useCachedData = offlineModeEnabled || (connectionMode !== 'wifi_online' && mqttStatus !== 'connected');

  useEffect(() => {
    const updateTime = () => setNowMs(Date.now());
    const initial = setTimeout(updateTime, 0);
    const timer = setInterval(updateTime, 5000);
    return () => {
      clearTimeout(initial);
      clearInterval(timer);
    };
  }, []);

  const readings = useMemo(() => {
    if (!activeDeviceId) return [];
    if (isBleMode || offlineModeEnabled) return storedReadings;
    return mergeSensorReadings(storedReadings, mqttReadings);
  }, [activeDeviceId, isBleMode, offlineModeEnabled, storedReadings, mqttReadings]);
  const latest = activeDeviceId && nowMs > 0
    ? selectLatestSensorReading(readings, nowMs)
    : null;

  const chartData = useMemo(() => {
    if (!nowMs || !readings.length) return [];
    const actualPoints = readings
      .filter((reading) => {
        const timestamp = Date.parse(reading.created_at);
        return Number.isFinite(timestamp)
          && isValidSensorReading(reading, nowMs)
          && timestamp <= nowMs + 60000;
      })
      .filter((reading) => normalizeAdcValue(reading.turbidity_value) !== null)
      .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))
      .map((reading) => ({
        id: reading.device_reading_id || reading.id,
        device_reading_id: reading.device_reading_id,
        timestamp: reading.created_at,
        value: normalizeAdcValue(reading.turbidity_value),
        water_status: reading.water_status,
      }));
    return actualPoints;
  }, [readings, nowMs]);
  const deviceBadgeText = isBleMode
    ? (bleSensorValid || !bleSensorFault ? 'BLE Connected' : bleSensorFault)
    : activity.isOnline
      ? 'Connected'
      : latest
        ? 'Device Offline'
        : 'Waiting for data';
  const graphReadingAge = latest && isSensorReadingStale(latest, nowMs)
    ? `Stale ${isBleMode ? 'Bluetooth' : useCachedData ? 'cached' : 'live'}`
    : isBleMode ? 'Bluetooth' : useCachedData ? 'Cached' : 'Live';
  const retryReading = async () => {
    if (retrying) return;
    setRetrying(true);
    try {
      await refresh();
    } finally {
      setRetrying(false);
    }
  };

  if (!activeDeviceId) {
    return (
      <ScrollView
        style={[styles.screen, { backgroundColor: palette.background }]}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
        <Header subtitle="Water Filtration Monitoring" />
        <NoDeviceState onRegisterDevice={onRegisterDevice} />
      </ScrollView>
    );
  }

  return (
    <ScrollView style={[styles.screen, { backgroundColor: palette.background }]} contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
      <Header subtitle="Water Filtration Monitoring" />
      <ConnectionBanner />
      <SensorMeasurementCards reading={latest} onOpenCalibration={onOpenCalibration} />
      <View style={styles.readingMeta}>
        <Text style={[styles.timestamp, { color: palette.mutedText }]}>
          {latest
            ? `Last updated · ${isBleMode ? 'Bluetooth' : useCachedData ? 'Cached' : 'Live'}: ${new Date(latest.created_at).toLocaleString()}`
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
          tone={isBleMode ? (bleSensorFault ? 'yellow' : 'green') : activity.isOnline ? 'green' : latest ? 'red' : 'info'}
        />
        <SummaryCard icon="clock" label="Last Reading" value={latest ? new Date(latest.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : loading ? 'Loading' : '--'} badge={latest ? new Date(latest.created_at).toLocaleDateString() : 'No reading'} tone={latest ? 'info' : 'red'} />
      </View>
      <View style={[styles.chartCard, !dark && shadow, { backgroundColor: palette.card, borderColor: palette.border, borderWidth: 1 }]}>
        <Text style={[styles.chartTitle, { color: palette.textStrong }]}>Recent Sensor Signal</Text>
        <Text style={[styles.chartSub, { color: palette.mutedText }]}>
          {isBleMode
            ? `${graphReadingAge} sensor readings · ${chartData.length} points`
            : error || (!isBackendConfigured
              ? 'Configure Supabase to connect to sensor data'
              : !activeDeviceId
                ? 'Select an authorized device to view sensor data'
              : `${graphReadingAge} sensor readings · ${chartData.length} points`)}
        </Text>
        {error && !isBleMode ? (
          <Button
            title="Retry sensor data"
            icon="refresh"
            variant="ghost"
            height={40}
            style={styles.actionButton}
            loading={retrying}
            disabled={retrying || loading}
            onPress={() => { void retryReading(); }}
          />
        ) : null}
        <View style={{ marginTop: 10 }}>
          {chartData.length ? (
            <TurbidityChart
              key={activeDeviceId}
              data={chartData}
              unit="Signal"
              maxValue={4095}
              maxGapMs={30000}
            />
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
                      : 'Waiting for valid sensor signal readings.'}
            </Text>
          )}
        </View>
      </View>
      <Text style={[styles.chartSub, { color: palette.mutedText, textAlign: 'center', marginHorizontal: 18, marginTop: 10 }]}>
        NTU is shown only when the firmware reports a calibrated status. Reference-solution accuracy is not established.
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { paddingBottom: 96 },
  readingMeta: { marginHorizontal: 12, marginTop: 2 },
  timestamp: { fontSize: 11, marginTop: 2, lineHeight: 16, fontVariant: ['tabular-nums'] },
  row: { flexDirection: 'row', gap: 12, marginHorizontal: 12, marginTop: 12 },
  summaryCard: { flex: 1, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 12, borderWidth: 1 },
  summaryLabel: { marginTop: 8, fontSize: 10 },
  summaryValue: { fontSize: 15, fontWeight: '700', marginTop: 1 },
  smallBadge: { alignSelf: 'flex-start', marginTop: 4 },
  chartCard: { marginHorizontal: 12, marginTop: 12, borderRadius: 14, padding: 14, borderWidth: 1 },
  chartTitle: { fontSize: 12, fontWeight: '600' },
  chartSub: { fontSize: 10, marginTop: 2, lineHeight: 15 },
});
