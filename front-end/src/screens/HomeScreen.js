import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, ScrollView, StyleSheet } from 'react-native';
import Icon from '../components/Icon';
import Button from '../components/Button';
import Header from '../components/Header';
import Badge from '../components/Badge';
import ConnectionBanner from '../components/ConnectionBanner';
import NoDeviceState from '../components/NoDeviceState';
import TurbidityChart from '../components/TurbidityChart';
import { getColors, shadow, useTheme } from '../constants/theme';
import { useAquasense } from '../services/useAquasense';
import { useMqtt } from '../services/useMqtt';
import { isBackendConfigured } from '../services/supabase';
import {
  formatNtuValue,
  normalizeNtuValue,
} from '../services/ntuMeasurements';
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
    <View style={[styles.summaryCard, !dark && shadow, { backgroundColor: palette.card, borderColor: palette.border, borderWidth: dark ? StyleSheet.hairlineWidth : 0 }]}>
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
  const { readings: mqttReadings } = useMqtt();
  const [nowMs, setNowMs] = useState(0);
  const [retrying, setRetrying] = useState(false);
  const isBleMode = connectionMode === 'bluetooth_offline';
  const useCachedData = offlineModeEnabled || connectionMode !== 'wifi_online';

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
    if (isBleMode || useCachedData) return storedReadings;
    return mergeSensorReadings(storedReadings, mqttReadings);
  }, [activeDeviceId, isBleMode, useCachedData, storedReadings, mqttReadings]);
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
      .filter((reading) => normalizeNtuValue(reading.ntu_value) !== null)
      .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))
      .map((reading) => ({
        id: reading.device_reading_id || reading.id,
        device_reading_id: reading.device_reading_id,
        timestamp: reading.created_at,
        value: normalizeNtuValue(reading.ntu_value),
        water_status: reading.water_status,
      }));
    return actualPoints;
  }, [readings, nowMs]);
  const ntuValue = normalizeNtuValue(latest?.ntu_value);
  const status = ntuValue !== null
    ? 'Firmware-reported NTU'
    : isBleMode && !bleSensorValid && bleSensorFault
      ? bleSensorFault
      : latest ? 'NTU unavailable · calibration required or reading invalid' : 'Waiting for sensor data';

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
      <View style={[styles.mainCard, !dark && shadow, { backgroundColor: palette.mintCard, borderColor: palette.border, borderWidth: dark ? StyleSheet.hairlineWidth : 0 }]}>
        <Icon name="droplets" size={30} color={palette.accent} strokeWidth={1.8} />
        <Text style={[styles.mainLabel, { color: palette.text }]}>
          {latest ? 'Current turbidity' : 'Waiting for sensor data'}
        </Text>
        <Text style={[styles.mainValue, { color: ntuValue === null ? palette.mutedText : palette.value }]}>
          {formatNtuValue(ntuValue)}
        </Text>
        <Badge text={status} tone={ntuValue === null ? 'yellow' : 'info'} style={styles.mainBadge} />
        {ntuValue === null && onOpenCalibration ? (
          <Button
            title="Calibration guide"
            icon="sliders"
            variant="ghost"
            height={40}
            style={styles.actionButton}
            onPress={onOpenCalibration}
          />
        ) : null}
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
      <View style={[styles.chartCard, !dark && shadow, { backgroundColor: palette.card, borderColor: palette.border, borderWidth: dark ? StyleSheet.hairlineWidth : 0 }]}>
        <Text style={[styles.chartTitle, { color: palette.textStrong }]}>Recent Turbidity (NTU)</Text>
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
              unit="NTU"
              maxValue={3000}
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
                      : 'No firmware-reported NTU readings are available. Older readings without NTU are not converted.'}
            </Text>
          )}
        </View>
      </View>
      <Text style={[styles.chartSub, { color: palette.mutedText, textAlign: 'center', marginHorizontal: 18, marginTop: 10 }]}>
        NTU values are calculated by the ESP32 firmware; older readings without NTU remain unavailable.
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { paddingBottom: 96 },
  mainCard: { marginHorizontal: 12, borderRadius: 18, paddingHorizontal: 22, paddingTop: 14, paddingBottom: 18 },
  mainLabel: { marginTop: 14, fontSize: 13 },
  mainValue: { fontSize: 38, fontWeight: '700', marginTop: 4 },
  mainBadge: { alignSelf: 'flex-start', marginTop: 8, paddingHorizontal: 12, paddingVertical: 3 },
  actionButton: { alignSelf: 'flex-start', marginTop: 10, paddingHorizontal: 12 },
  timestamp: { fontSize: 11, marginTop: 8, lineHeight: 16 },
  row: { flexDirection: 'row', gap: 12, marginHorizontal: 12, marginTop: 12 },
  summaryCard: { flex: 1, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 12 },
  summaryLabel: { marginTop: 8, fontSize: 10 },
  summaryValue: { fontSize: 15, fontWeight: '700', marginTop: 1 },
  smallBadge: { alignSelf: 'flex-start', marginTop: 4 },
  chartCard: { marginHorizontal: 12, marginTop: 12, borderRadius: 14, padding: 14 },
  chartTitle: { fontSize: 12, fontWeight: '600' },
  chartSub: { fontSize: 10, marginTop: 2, lineHeight: 15 },
});
