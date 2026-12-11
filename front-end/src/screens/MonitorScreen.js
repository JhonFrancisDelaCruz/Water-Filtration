
import React, { useEffect, useMemo, useState } from 'react';
import { Animated, View, Text, ScrollView, StyleSheet, Pressable } from 'react-native';
import Icon from '../components/Icon';
import Button from '../components/Button';
import { useSafeTopInset } from '../components/Header';
import Badge from '../components/Badge';
import TurbidityChart from '../components/TurbidityChart';
import FiltrationCycleSection from '../components/FiltrationCycleSection';
import NoDeviceState from '../components/NoDeviceState';
import { getColors, shadow, useTheme } from '../constants/theme';
import { useAquasense } from '../services/useAquasense';
import { useMqtt } from '../services/useMqtt';
import { isBackendConfigured } from '../services/supabase';
import {
  formatNtuValue,
  getTurbidityProgressWidth,
  normalizeNtuValue,
} from '../services/ntuMeasurements';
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
    bleStatus,
    wifiOnline,
    bleSensorValid,
    bleSensorFault,
    loading,
    error,
    activeDeviceId,
    refresh,
    connectBle,
    disconnectBle,
  } = useAquasense();
  const { readings: mqttReadings } = useMqtt();
  const [nowMs, setNowMs] = useState(0);
  const [bleBusy, setBleBusy] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const currentTimeMs = nowMs;
  const isBleMode = connectionMode === 'bluetooth_offline';
  const useCachedData = offlineModeEnabled || connectionMode !== 'wifi_online';
  const readings = useMemo(() => {
    if (!activeDeviceId) return [];
    if (connectionMode !== 'wifi_online' || offlineModeEnabled) return storedReadings;
    return mergeSensorReadings(storedReadings, mqttReadings);
  }, [activeDeviceId, connectionMode, offlineModeEnabled, storedReadings, mqttReadings]);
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
  }, [nowMs, readings]);

  const ntuValue = normalizeNtuValue(latest?.ntu_value);
  const [progressTrackWidth, setProgressTrackWidth] = useState(0);
  const progressWidth = getTurbidityProgressWidth(progressTrackWidth, ntuValue);
  const [animatedProgressWidth] = useState(() => new Animated.Value(0));
  useEffect(() => {
    const animation = Animated.timing(animatedProgressWidth, {
      toValue: progressWidth,
      duration: 220,
      useNativeDriver: false,
    });
    animation.start();
    return () => animation.stop();
  }, [animatedProgressWidth, progressWidth]);
  const measurementColors = {
    background: palette.softSurface,
    text: palette.neutralText,
    bar: palette.neutralIndicator,
  };

  const isCloudOnline = !offlineModeEnabled
    && connectionMode === 'wifi_online'
    && activity.isOnline
    && wifiOnline;
  const bleConnected = bleStatus === 'connected';
  const measurementStatus = ntuValue === null
    ? 'NTU unavailable · calibration required or reading invalid'
    : 'Firmware-reported NTU';

  const retryReading = async () => {
    if (retrying) return;
    setRetrying(true);
    try {
      await refresh();
    } finally {
      setRetrying(false);
    }
  };

  const toggleBluetooth = async () => {
    if (bleBusy) return;
    setBleBusy(true);
    try {
      if (bleConnected) await disconnectBle();
      else await connectBle();
    } finally {
      setBleBusy(false);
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
              {isCloudOnline ? 'Online Mode' : 'Offline Mode'}
            </Text>
          </View>
        </View>
        <Pressable
          accessibilityRole="button"
          disabled={bleBusy || bleStatus === 'connecting' || bleStatus === 'reconnecting'}
          onPress={() => { void toggleBluetooth(); }}
          style={[styles.headerBleButton, { backgroundColor: palette.softSurface, borderColor: palette.border }]}
        >
          <Icon
            name="bluetooth"
            size={16}
            color={palette.link}
            strokeWidth={2}
          />
          <Text style={[styles.headerBleText, { color: palette.link }]}>
            {bleStatus === 'reconnecting'
              ? 'Reconnecting…'
              : bleBusy || bleStatus === 'connecting'
              ? bleConnected ? 'Disconnecting…' : 'Connecting…'
              : bleConnected
                ? 'Disconnect Bluetooth'
                : 'Connect Bluetooth'}
          </Text>
        </Pressable>
      </View>

      <View style={[styles.mainCard, !dark && shadow, { backgroundColor: palette.card, borderColor: palette.border, borderWidth: dark ? StyleSheet.hairlineWidth : 0 }]}>
        <View style={styles.statusHeader}>
          <View style={[styles.mainIcon, { backgroundColor: measurementColors.background }]}>
            <Icon name="droplets" size={22} color={measurementColors.text} strokeWidth={1.8} />
          </View>
          <View style={styles.mainTitleBlock}>
            <Text style={[styles.mainLabel, { color: palette.textStrong }]}>
              Turbidity
            </Text>
            <Text style={[styles.statusReadingLabel, { color: palette.mutedText }]}>
              Calculated by the ESP32 firmware
            </Text>
          </View>
          <View style={[
            styles.calibrationBadge,
            {
              backgroundColor: ntuValue === null
                  ? palette.neutralBg
                : palette.successBg,
            },
          ]}>
            <Text style={[
              styles.calibrationBadgeText,
              {
                color: ntuValue === null ? palette.mutedText : palette.success,
              },
            ]}>
              {ntuValue === null ? 'NTU unavailable' : 'Measured'}
            </Text>
          </View>
        </View>

        <Text style={[styles.mainValue, { color: ntuValue === null ? palette.mutedText : palette.value }]}>
          {formatNtuValue(ntuValue)}
        </Text>

        <View style={[styles.statusRow, { marginTop: 2 }]}>
          <Text style={[styles.statusLabel, { color: measurementColors.text }]}>
            {measurementStatus}
          </Text>
          {latest ? (
            <Text style={[styles.timestampInline, { color: palette.mutedText }]}>
              {latest.source_mode === 'ble_offline' ? 'Bluetooth' : useCachedData ? 'Cached' : 'Live'} · {new Date(latest.created_at).toLocaleTimeString([], {
                hour: '2-digit',
                minute: '2-digit',
              })}
            </Text>
          ) : null}
        </View>
        {ntuValue === null && onOpenCalibration ? (
          <Button
            title="Calibration guide"
            icon="sliders"
            variant="ghost"
            height={40}
            style={styles.calibrationButton}
            onPress={onOpenCalibration}
          />
        ) : null}

        <View
          accessibilityRole="progressbar"
          accessibilityLabel="Turbidity in NTU"
          accessibilityValue={ntuValue === null
            ? { min: 0, max: 3000 }
            : { min: 0, max: 3000, now: ntuValue }}
          onLayout={(event) => {
            const nextWidth = event.nativeEvent.layout.width;
            setProgressTrackWidth((current) => current === nextWidth ? current : nextWidth);
          }}
          style={[styles.progressTrack, { backgroundColor: palette.trackBg }]}
        >
          <Animated.View
            style={[
              styles.progressFill,
              {
                width: animatedProgressWidth,
                backgroundColor: measurementColors.bar,
              },
            ]}
          />
        </View>
        <View style={styles.progressLabels}>
          <Text style={[styles.progressReference, { color: palette.mutedText }]}>0 NTU</Text>
          <Text style={[styles.progressReference, { color: palette.mutedText }]}>3000 NTU</Text>
        </View>
        <Text style={[styles.infoCardSub, { color: palette.mutedText }]}>
          Scale indicator only; NTU does not certify drinking-water safety.
        </Text>
      </View>

      <View style={[styles.card, !dark && shadow, { backgroundColor: palette.card, borderColor: palette.border, borderWidth: dark ? StyleSheet.hairlineWidth : 0 }]}>
        <View style={styles.titleRow}>
          <View style={{ flex: 1 }}>
            <Text style={[styles.cardTitle, { color: palette.textStrong }]}>
              {useCachedData && !isBleMode ? 'Cached turbidity graph' : 'Live turbidity graph'}
            </Text>

            <Text style={[styles.cardSub, { color: palette.mutedText }]}>
              {isBleMode
                ? `Bluetooth NTU readings · ${chartData.length} points`
                : useCachedData
                    ? `Cached NTU readings · ${chartData.length} points`
                : error ||
                  (!isBackendConfigured
                    ? 'Configure Supabase to identify sensor data.'
                    : !activeDeviceId
                      ? 'Select an authorized device to view sensor data.'
                      : `Firmware-reported NTU · ${chartData.length} points`)}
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
              unit="NTU"
              maxValue={3000}
              maxGapMs={30000}
            />
          ) : (
            <Text style={[styles.cardSub, styles.empty, { color: palette.mutedText }]}>
              {isBleMode
                ? 'Listening for Bluetooth NTU notifications...'
                : useCachedData
                  ? 'No cached NTU readings are available. Older readings without NTU are not converted.'
                : loading
                  ? 'Loading recent sensor readings...'
                  : error
                    ? 'Could not load recent readings.'
                    : !isBackendConfigured
                      ? 'Configure Supabase to view live sensor readings.'
                      : !activeDeviceId
                        ? 'Select an authorized device to view live sensor readings.'
                        : 'No firmware-reported NTU readings are available. Older readings without NTU are not converted.'}
            </Text>
          )}
        </View>
      </View>

      <View style={{ marginHorizontal: 12, marginTop: 12 }}>
        <FiltrationCycleSection />
      </View>

      <View style={styles.twoColumnRow}>
        <View style={[styles.infoCard, !dark && shadow, { backgroundColor: palette.card, borderColor: palette.border, borderWidth: dark ? StyleSheet.hairlineWidth : 0 }]}>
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
            {ntuValue === null ? 'Check firmware V_CLEAR calibration and latest reading' : 'Received from ESP32 firmware'}
          </Text>
        </View>
        <View style={[styles.infoCard, !dark && shadow, { backgroundColor: palette.card, borderColor: palette.border, borderWidth: dark ? StyleSheet.hairlineWidth : 0 }]}>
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
  headerBleButton: {
    alignSelf: 'flex-start',
    marginTop: 10,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  headerBleText: { fontSize: 11, fontWeight: '700' },
  mainCard: { marginHorizontal: 12, borderRadius: 18, paddingHorizontal: 16, paddingTop: 14, paddingBottom: 16 },
  statusHeader: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  mainIcon: { width: 42, height: 42, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  mainTitleBlock: { flex: 1, minWidth: 120 },
  mainLabel: { fontSize: 14, fontWeight: '700' },
  statusReadingLabel: { marginTop: 3, fontSize: 10, lineHeight: 14 },
  calibrationBadge: { borderRadius: 12, paddingHorizontal: 8, paddingVertical: 5, maxWidth: 116 },
  calibrationBadgeText: { fontSize: 9, fontWeight: '700', textAlign: 'center' },
  mainValue: { fontSize: 52, lineHeight: 58, fontWeight: '800', marginTop: 14, letterSpacing: -1 },
  statusRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 6 },
  statusLabel: { flexShrink: 1, minWidth: 0, fontSize: 13, fontWeight: '700' },
  timestampInline: { flexShrink: 1, maxWidth: '100%', fontSize: 10, textAlign: 'right' },
  calibrationButton: { alignSelf: 'flex-start', marginTop: 10, paddingHorizontal: 12 },
  progressTrack: {
    width: '100%',
    alignSelf: 'stretch',
    flexDirection: 'row',
    height: 10,
    borderRadius: 5,
    overflow: 'hidden',
    marginTop: 14,
  },
  progressFill: { maxWidth: '100%', height: '100%', borderRadius: 5 },
  progressLabels: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 7 },
  progressReference: { fontSize: 9 },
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
  infoCardValue: { fontSize: 22, lineHeight: 30, fontWeight: '800', marginTop: 8 },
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
