
import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, ScrollView, StyleSheet } from 'react-native';
import Icon from '../components/Icon';
import Header from '../components/Header';
import Badge from '../components/Badge';
import ConnectionBanner from '../components/ConnectionBanner';
import SensorModePanel from '../components/SensorModePanel';
import TurbidityChart from '../components/TurbidityChart';
import FiltrationCycleSection from '../components/FiltrationCycleSection';
import { colors, getColors, shadow, useTheme } from '../constants/theme';
import { useAquasense } from '../services/useAquasense';
import { useMqtt } from '../services/useMqtt';
import { formatReading, isBackendConfigured } from '../services/supabase';
import { useAuth } from '../services/auth';

function sensorState(latest, isFresh, isBleMode, bleSensorValid, bleSensorFault) {
  if (isBleMode && !bleSensorValid && bleSensorFault) return bleSensorFault;
  if (!latest) return 'Waiting for sensor data';
  if (isBleMode && !isFresh) return 'Notifications stale';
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
    case 'uncalibrated':
      return 'Uncalibrated';
    default:
      return null;
  }
}

export default function MonitorScreen() {
  const { dark } = useTheme();
  const { isAdmin } = useAuth();
  const palette = getColors(dark);
  const {
    activeReadings: readings,
    activeLatest: latest,
    activeActivity: activity,
    connectionMode,
    bleStatus,
    bleError,
    deviceLinkState,
    bleSensorValid,
    bleSensorFault,
    unsyncedCount,
    syncStatus,
    loading,
    error,
    lastSyncedAt,
    backendStatus,
  } = useAquasense();
  const { latest: mqttLatest, readings: mqttReadings } = useMqtt();
  const [nowMs, setNowMs] = useState(0);
  const isBleMode = connectionMode === 'bluetooth_offline';
  const reportedMode = mqttLatest?.mode === 'analog' || mqttLatest?.mode === 'digital'
    ? mqttLatest.mode
    : null;
  const activeMode = isBleMode ? 'analog' : reportedMode;
  const sensor = sensorState(latest, activity.isOnline, isBleMode, bleSensorValid, bleSensorFault);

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
        label: new Date(reading.created_at).toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        }),
        timestamp: reading.created_at,
        value: Number(reading.turbidity_value),
        water_status: reading.water_status,
      }));
  }, [nowMs, readings]);

  const waterStatus = latest ? displayWaterStatus(latest.water_status) : null;
  const statusLabel = waterStatus || (loading && !latest ? 'Loading...' : latest ? 'Status unavailable' : 'No reading');
  const rawAdc = Number(latest?.turbidity_value);
  const hasRawAdc = Number.isInteger(rawAdc) && rawAdc >= 0 && rawAdc <= 4095;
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
      <Header subtitle="Real-time turbidity sensor monitoring" accessMode={isAdmin ? 'Admin' : 'Viewer'} />
      <ConnectionBanner />

      <View style={[styles.mainCard, shadow, { backgroundColor: palette.mintCard }]}>
        <View style={styles.statusHeader}>
          <Icon name="droplets" size={24} color={palette.accent} strokeWidth={1.8} />
          <Text style={[styles.mainLabel, { color: palette.textStrong }]}>
            Water Quality Status
          </Text>
          <View style={[styles.statusBadge, { backgroundColor: waterStatusColors.background }]}>
            <Text style={[styles.statusBadgeText, { color: waterStatusColors.text }]}>
              {statusLabel}
            </Text>
          </View>
        </View>

        <Text style={[styles.statusReadingLabel, { color: palette.mutedText }]}>
          {isBleMode
            ? (activity.isOnline ? 'Live BLE turbidity reading - raw ADC' : 'Stale BLE turbidity reading - raw ADC')
            : 'Latest turbidity reading - raw ADC'}
        </Text>
        <Text style={[styles.mainValue, { color: palette.value }]}>
          {hasRawAdc ? formatReading(rawAdc) : '-- ADC'}
        </Text>

        <Text style={[styles.timestamp, { color: palette.mutedText }]}>
          {latest
            ? `Last sensor reading: ${new Date(latest.created_at).toLocaleString()}`
            : isBleMode
              ? 'Waiting for BLE sensor notification...'
              : loading
                ? 'Loading latest sensor reading...'
                : 'No sensor reading received yet'}
        </Text>
      </View>

      {reportedMode && !isBleMode ? (
        <SensorModePanel mode={reportedMode} latest={mqttLatest} readings={mqttReadings} />
      ) : (
        <>
      <View style={[styles.card, shadow, { backgroundColor: palette.card }]}>
        <View style={styles.titleRow}>
          <View style={{ flex: 1 }}>
            <Text style={[styles.cardTitle, { color: palette.textStrong }]}>
              Live turbidity graph
            </Text>

            <Text style={[styles.cardSub, { color: palette.mutedText }]}>
              {isBleMode
                ? `Bluetooth Offline Mode - ${chartData.length} BLE readings (last 5 min)`
                : error ||
                  (isBackendConfigured
                    ? `Last five minutes - ${chartData.length} sensor readings`
                    : 'Configure the Supabase device ID to identify the sensor.')}
            </Text>
          </View>

          <Badge
            text={sensor}
            tone={activity.isOnline ? 'green' : (isBleMode && bleSensorFault) ? 'yellow' : latest ? 'red' : 'blue'}
            style={styles.liveBadge}
          />
        </View>

        <View style={{ marginTop: 10 }}>
          {chartData.length > 0 ? (
            <TurbidityChart data={chartData} />
          ) : (
            <Text style={[styles.cardSub, styles.empty, { color: palette.mutedText }]}>
              {isBleMode
                ? 'Listening for Bluetooth turbidity notifications...'
                : loading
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
        </>
      )}

      <View style={{ marginTop: 12 }}>
        <FiltrationCycleSection />
      </View>

      <View style={[styles.card, shadow, { backgroundColor: palette.card }]}>
        <Text style={[styles.cardTitle, { color: palette.textStrong }]}>
          Connection details
        </Text>

        <View style={styles.infoRow}>
          <Text style={[styles.infoLabel, { color: palette.text }]}>
            Active mode
          </Text>
          <Text style={[styles.infoValue, { color: connectionMode === 'disconnected' ? palette.danger : palette.accent }]}>
            {connectionMode === 'bluetooth_offline'
              ? 'Bluetooth Offline'
              : connectionMode === 'wifi_online'
                ? 'Wi-Fi Online'
                : 'Disconnected'}
          </Text>
        </View>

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
            Sensor output mode
          </Text>
          <Text style={[styles.infoValue, { color: palette.mutedText }]}>
            {activeMode === 'analog'
              ? 'Analog (raw ADC)'
              : activeMode === 'digital'
                ? 'Digital (Threshold)'
                : 'Unknown - sensor mode not reported'}
          </Text>
        </View>

        <View style={styles.infoRow}>
          <Text style={[styles.infoLabel, { color: palette.text }]}>
            Bluetooth connection
          </Text>
          <Text style={[styles.infoValue, { color: palette.text }]}>
            {bleStatus}
          </Text>
        </View>

        {isBleMode ? (
          <View style={styles.infoRow}>
            <Text style={[styles.infoLabel, { color: palette.text }]}>
              Sensor validity
            </Text>
            <Text style={[styles.infoValue, { color: bleSensorValid ? palette.success : palette.danger }]}>
              {bleSensorValid ? 'Valid' : (bleSensorFault || 'Invalid')}
            </Text>
          </View>
        ) : null}

        {bleError && bleStatus !== 'connected' ? (
          <View style={styles.infoRow}>
            <Text style={[styles.infoLabel, { color: palette.text }]}>
              Bluetooth error
            </Text>
            <Text style={[styles.infoValue, { color: palette.danger }]}>
              {bleError}
            </Text>
          </View>
        ) : null}

        <View style={styles.infoRow}>
          <Text style={[styles.infoLabel, { color: palette.text }]}>
            ESP32 Wi-Fi
          </Text>
          <Text style={[styles.infoValue, {
            color: !deviceLinkState
              ? palette.mutedText
              : deviceLinkState.wifi ? palette.success : palette.danger,
          }]}>
            {!deviceLinkState ? 'Unknown' : deviceLinkState.wifi ? 'Connected' : 'Disconnected'}
          </Text>
        </View>

        <View style={styles.infoRow}>
          <Text style={[styles.infoLabel, { color: palette.text }]}>
            ESP32 MQTT
          </Text>
          <Text style={[styles.infoValue, {
            color: !deviceLinkState
              ? palette.mutedText
              : deviceLinkState.mqtt ? palette.success : palette.danger,
          }]}>
            {!deviceLinkState ? 'Unknown' : deviceLinkState.mqtt ? 'Connected' : 'Disconnected'}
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
            Offline sync queue
          </Text>
          <Text style={[styles.infoValue, { color: palette.text }]}>
            {syncStatus === 'syncing'
              ? 'Synchronizing Data...'
              : unsyncedCount > 0
                ? `${unsyncedCount} pending`
                : 'All synced'}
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
        {reportedMode || waterStatus
          ? 'Turbidity thresholds are indicators only; the sensor requires calibration and does not by itself establish drinking-water safety.'
          : 'Readings are raw ADC values, not NTU. Turbidity alone does not determine whether water is safe to drink.'}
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
