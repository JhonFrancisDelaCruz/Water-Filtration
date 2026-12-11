
import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, ScrollView, StyleSheet } from 'react-native';
import Button from '../components/Button';
import { useSafeTopInset } from '../components/Header';
import Badge from '../components/Badge';
import SensorMeasurementCards from '../components/SensorMeasurementCards';
import TurbidityChart from '../components/TurbidityChart';
import FiltrationCycleSection from '../components/FiltrationCycleSection';
import NoDeviceState from '../components/NoDeviceState';
import { getColors, shadow, useTheme } from '../constants/theme';
import { useAquasense } from '../services/useAquasense';
import { useMqtt } from '../services/useMqtt';
import { isBackendConfigured } from '../services/supabase';
import { normalizeCalibratedNtuValue } from '../services/ntuMeasurements';
import { normalizeAdcValue } from '../services/sensorCalibrationMath';
import {
  isSensorReadingStale,
  isValidSensorReading,
  mergeSensorReadings,
  selectLatestSensorReading,
} from '../services/sensorReadings';
function sensorState(latest, isFresh, isBleMode, bleSensorValid, bleSensorFault, nowMs) {
  if (isBleMode && !bleSensorValid && bleSensorFault) return bleSensorFault;
  if (!latest) return 'Waiting for sensor data';
  if (isBleMode && !isFresh) return 'Notifications stale';
  if (isSensorReadingStale(latest, nowMs)) return 'Stale reading';
  return isFresh ? 'Connected' : 'Device Offline';
}

export default function MonitorScreen({ onRegisterDevice, onOpenCalibration }) {
  const { dark } = useTheme();
  const palette = getColors(dark);
  const topInset = useSafeTopInset();
  const {
    activeReadings: storedReadings,
    activeActivity: activity,
    connectionMode,
    offlineModeEnabled,
    wifiOnline,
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
  const currentTimeMs = nowMs;
  const isBleMode = connectionMode === 'bluetooth_offline';
  const useCachedData = offlineModeEnabled || (connectionMode !== 'wifi_online' && mqttStatus !== 'connected');
  const readings = useMemo(() => {
    if (!activeDeviceId) return [];
    if (isBleMode || offlineModeEnabled) return storedReadings;
    return mergeSensorReadings(storedReadings, mqttReadings);
  }, [activeDeviceId, isBleMode, offlineModeEnabled, storedReadings, mqttReadings]);
  const latest = activeDeviceId
    ? selectLatestSensorReading(readings, currentTimeMs)
    : null;
  const sensor = sensorState(
    latest,
    activity.isOnline,
    isBleMode,
    bleSensorValid,
    bleSensorFault,
    currentTimeMs,
  );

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
  }, [nowMs, readings]);

  const ntuValue = normalizeCalibratedNtuValue(latest);
  // Realtime may be connected before the snapshot poll has refreshed device.last_seen.
  // Treat the cloud as online when either the snapshot API or Realtime is connected;
  // device activity is shown separately by the sensor status badge.
  const isCloudOnline = !offlineModeEnabled
    && (connectionMode === 'wifi_online' || mqttStatus === 'connected');
  const measurementStatus = ntuValue === null
    ? 'Calibration required'
    : 'Firmware-reported NTU · accuracy unverified';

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
        contentContainerStyle={[styles.content, { paddingTop: topInset + 28 }]}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.header}>
          <View style={styles.headerText}>
            <Text style={[styles.headerTitle, { color: palette.textStrong }]}>Monitoring</Text>
            <Text style={[styles.headerSubtitle, { color: palette.mutedText }]}>
              Register a device to begin monitoring
            </Text>
          </View>
        </View>
        <NoDeviceState
          description={error || undefined}
          onRegisterDevice={onRegisterDevice}
        />
      </ScrollView>
    );
  }

  return (
    <ScrollView
      style={[styles.screen, { backgroundColor: palette.background }]}
      contentContainerStyle={[styles.content, { paddingTop: topInset + 28 }]}
      showsVerticalScrollIndicator={false}
    >
      <View style={styles.header}>
        <View style={styles.headerTopRow}>
          <View style={styles.headerText}>
            <Text style={[styles.headerTitle, { color: palette.textStrong }]}>Monitoring</Text>
            <Text style={[styles.headerSubtitle, { color: palette.mutedText }]}>
              {useCachedData && !isBleMode
                ? 'Cached sensor readings and device status'
                : 'Live turbidity and device status'}
            </Text>
          </View>
          <View style={[
            styles.modeBadge,
            { backgroundColor: isCloudOnline ? palette.successBg : palette.neutralBg },
          ]}>
            <View style={[
              styles.modeDot,
              { backgroundColor: isCloudOnline ? palette.success : palette.inactive },
            ]} />
            <Text style={[styles.modeText, { color: isCloudOnline ? palette.success : palette.neutralText }]}>
              {offlineModeEnabled ? 'Offline Mode' : isCloudOnline ? 'Online Mode' : loading ? 'Connecting…' : 'Waiting for Connection'}
            </Text>
          </View>
        </View>
      </View>

      <SensorMeasurementCards reading={latest} onOpenCalibration={onOpenCalibration} />

      <View style={[styles.card, !dark && shadow, { backgroundColor: palette.card, borderColor: palette.border, borderWidth: 1 }]}>
        <View style={styles.titleRow}>
          <View style={{ flex: 1 }}>
            <Text style={[styles.cardTitle, { color: palette.textStrong }]}>
              {useCachedData && !isBleMode ? 'Cached sensor signal' : 'Live sensor signal'}
            </Text>

            <Text style={[styles.cardSub, { color: palette.mutedText }]}>
              {isBleMode
                ? `Bluetooth sensor signal readings · ${chartData.length} points`
                : useCachedData
                    ? `Cached sensor signal readings · ${chartData.length} points`
                : error ||
                  (!isBackendConfigured
                    ? 'Configure Supabase to identify sensor data.'
                    : !activeDeviceId
                      ? 'Select an authorized device to view sensor data.'
                      : `Relative sensor signal · ${chartData.length} points`)}
            </Text>
          </View>

          <Badge
            text={sensor}
            tone={sensor === 'Stale reading'
              ? 'yellow'
              : (isBleMode && bleSensorValid) || activity.isOnline ? 'green' : (isBleMode && bleSensorFault) ? 'yellow' : latest ? 'red' : 'info'}
            style={styles.liveBadge}
          />
        </View>
        {error && !isBleMode ? (
          <Button
            title="Retry sensor data"
            icon="refresh"
            variant="ghost"
            height={40}
            style={styles.retryButton}
            loading={retrying}
            disabled={retrying || loading}
            onPress={() => { void retryReading(); }}
          />
        ) : null}

        <View style={{ marginTop: 10 }}>
          {chartData.length > 0 ? (
            <TurbidityChart
              key={activeDeviceId}
              data={chartData}
              unit="Signal"
              maxValue={4095}
              maxGapMs={30000}
            />
          ) : (
            <Text style={[styles.cardSub, styles.empty, { color: palette.mutedText }]}>
              {isBleMode
                ? 'Listening for Bluetooth sensor readings...'
                : useCachedData
                  ? 'No cached sensor signal readings are available.'
                : loading
                  ? 'Loading recent sensor readings...'
                  : error
                    ? 'Could not load recent readings.'
                    : !isBackendConfigured
                      ? 'Configure Supabase to view live sensor readings.'
                      : !activeDeviceId
                        ? 'Select an authorized device to view live sensor readings.'
                        : 'No sensor signal readings are available yet.'}
            </Text>
          )}
        </View>
      </View>

      <View style={{ marginHorizontal: 12, marginTop: 12 }}>
        <FiltrationCycleSection />
      </View>

      <View style={styles.twoColumnRow}>
        <View style={[styles.infoCard, !dark && shadow, { backgroundColor: palette.card, borderColor: palette.border, borderWidth: 1 }]}>
          <Text style={[styles.infoCardLabel, { color: palette.mutedText }]}>NTU status</Text>
          <Text style={[
            styles.infoCardValue,
            {
              color: ntuValue === null ? palette.mutedText : palette.textStrong,
              fontSize: 16,
              lineHeight: 22,
            },
          ]}>
            {measurementStatus}
          </Text>
          <Text style={[styles.infoCardSub, { color: palette.mutedText }]}>
            {ntuValue === null ? 'The device has not reported a calibrated NTU status.' : 'Reference-solution accuracy is unverified.'}
          </Text>
        </View>
        <View style={[styles.infoCard, !dark && shadow, { backgroundColor: palette.card, borderColor: palette.border, borderWidth: 1 }]}>
          <Text style={[styles.infoCardLabel, { color: palette.mutedText }]}>Last Reading</Text>
          <Text style={[styles.infoCardValue, { color: palette.textStrong, fontSize: 16, lineHeight: 22 }]}>
            {latest
              ? new Date(latest.created_at).toLocaleString([], {
                month: 'short',
                day: 'numeric',
                hour: '2-digit',
                minute: '2-digit',
              })
              : '--'}
          </Text>
          <Text style={[styles.infoCardSub, { color: palette.mutedText }]}>Sensor timestamp</Text>
        </View>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { paddingBottom: 96 },
  header: {
    marginHorizontal: 12,
    marginBottom: 10,
  },
  headerTopRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  headerText: { flex: 1 },
  headerTitle: { fontSize: 24, fontWeight: '700', letterSpacing: -0.5 },
  headerSubtitle: { fontSize: 12, marginTop: 3 },
  modeBadge: { height: 28, borderRadius: 14, paddingHorizontal: 10, flexDirection: 'row', alignItems: 'center', gap: 6 },
  modeDot: { width: 7, height: 7, borderRadius: 4 },
  modeText: { fontSize: 10, fontWeight: '700' },
  twoColumnRow: { marginHorizontal: 12, marginTop: 12, flexDirection: 'row', gap: 8 },
  infoCard: {
    flex: 1,
    minWidth: 0,
    minHeight: 112,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 14,
  },
  infoCardLabel: { fontSize: 10, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.4 },
  infoCardValue: { fontSize: 22, lineHeight: 30, fontWeight: '800', marginTop: 8, fontVariant: ['tabular-nums'] },
  infoCardSub: { fontSize: 9, lineHeight: 13, marginTop: 4 },
  card: { marginHorizontal: 12, marginTop: 12, borderRadius: 14, padding: 14 },
  titleRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10 },
  cardTitle: { fontSize: 14, fontWeight: '600' },
  cardSub: { fontSize: 10, marginTop: 3, lineHeight: 15 },
  liveBadge: { paddingVertical: 2, flexShrink: 0 },
  retryButton: { alignSelf: 'flex-start', marginTop: 8, paddingHorizontal: 12 },
  infoRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginTop: 14 },
  infoLabel: { flex: 1, fontSize: 12 },
  infoValue: { flexShrink: 1, fontSize: 12, textAlign: 'right' },
  empty: { paddingVertical: 16 },
  disclaimer: { marginHorizontal: 18, marginTop: 14, marginBottom: 10, fontSize: 11, lineHeight: 16, textAlign: 'center' },
});
