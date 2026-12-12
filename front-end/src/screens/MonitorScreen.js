import React, { useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import Badge from '../components/Badge';
import ConnectionBanner from '../components/ConnectionBanner';
import FiltrationCycleSection from '../components/FiltrationCycleSection';
import NoDeviceState from '../components/NoDeviceState';
import SensorMeasurementCards from '../components/SensorMeasurementCards';
import TurbidityChart from '../components/TurbidityChart';
import { useSafeTopInset } from '../components/Header';
import { getColors, shadow, useTheme } from '../constants/theme';
import { useAquasense } from '../services/useAquasense';
import { normalizeCalibratedNtuValue } from '../services/ntuMeasurements';
import { isValidSensorReading, selectLatestSensorReading } from '../services/sensorReadings';

export default function MonitorScreen({ onOpenCalibration }) {
  const { dark } = useTheme();
  const palette = getColors(dark);
  const topInset = useSafeTopInset();
  const {
    activeReadings,
    activeDeviceId,
    wifiApStatus,
    wifiApSensorValid,
    wifiApError,
    loading,
  } = useAquasense();
  const [nowMs, setNowMs] = useState(0);

  useEffect(() => {
    const initial = setTimeout(() => setNowMs(Date.now()), 0);
    const timer = setInterval(() => setNowMs(Date.now()), 2000);
    return () => { clearTimeout(initial); clearInterval(timer); };
  }, []);

  const latest = activeDeviceId ? selectLatestSensorReading(activeReadings, nowMs) : null;
  const ntuValue = normalizeCalibratedNtuValue(latest);
  const chartUnit = ntuValue === null ? 'ADC' : 'NTU';
  const chartMaxValue = ntuValue === null ? 4095 : 3000;
  const chartData = useMemo(() => {
    const useNtu = ntuValue !== null;
    return activeReadings
      .filter((reading) => {
        const timestamp = Date.parse(reading.created_at);
        if (!Number.isFinite(timestamp) || timestamp > nowMs + 60000 || !isValidSensorReading(reading, nowMs)) return false;
        if (useNtu) return normalizeCalibratedNtuValue(reading) !== null;
        const adc = Number(reading.turbidity_value ?? reading.raw_adc);
        return Number.isInteger(adc) && adc >= 0 && adc <= 4095;
      })
      .slice()
      .reverse()
      .map((reading) => ({
        id: reading.device_reading_id || reading.id,
        timestamp: reading.created_at,
        value: useNtu
          ? normalizeCalibratedNtuValue(reading)
          : Number(reading.turbidity_value ?? reading.raw_adc),
      }));
  }, [activeReadings, nowMs, ntuValue]);

  const connected = wifiApStatus === 'connected';

  if (!activeDeviceId) {
    return (
      <ScrollView
        style={[styles.screen, { backgroundColor: palette.background }]}
        contentContainerStyle={[styles.content, { paddingTop: topInset + 24 }]}
      >
        <Text style={[styles.title, { color: palette.textStrong }]}>Monitoring</Text>
        <NoDeviceState />
      </ScrollView>
    );
  }

  return (
    <ScrollView
      style={[styles.screen, { backgroundColor: palette.background }]}
      contentContainerStyle={[styles.content, { paddingTop: topInset + 20 }]}
      showsVerticalScrollIndicator={false}
    >
      <View style={styles.header}>
        <View>
          <Text style={[styles.title, { color: palette.textStrong }]}>Monitoring</Text>
          <Text style={[styles.subtitle, { color: palette.mutedText }]}>Live ESP32 sensor readings</Text>
        </View>
        <Badge text={connected ? 'Connected' : loading || wifiApStatus === 'connecting' ? 'Connecting' : 'Disconnected'} tone={connected ? 'green' : 'yellow'} />
      </View>

      <ConnectionBanner />
      <SensorMeasurementCards reading={latest} onOpenCalibration={onOpenCalibration} />

      <View style={[styles.card, !dark && shadow, { backgroundColor: palette.card, borderColor: palette.border }]}>
        <Text style={[styles.cardTitle, { color: palette.textStrong }]}>Turbidity Trend ({chartUnit})</Text>
        <Text style={[styles.caption, { color: palette.mutedText }]}>
          {chartData.length} readings
        </Text>
        {chartData.length ? (
          <TurbidityChart data={chartData} unit={chartUnit} maxValue={chartMaxValue} />
        ) : (
          <Text style={[styles.empty, { color: palette.mutedText }]}>
            {wifiApError || 'Waiting for sensor readings…'}
          </Text>
        )}
      </View>

      <View style={[styles.infoRow, { backgroundColor: palette.card, borderColor: palette.border }]}>
        <View style={styles.flex}>
          <Text style={[styles.infoLabel, { color: palette.mutedText }]}>Sensor Status</Text>
          <Text style={[styles.infoValue, { color: palette.textStrong }]}>
            {wifiApSensorValid ? 'Working' : connected ? 'Check sensor' : 'Not connected'}
          </Text>
        </View>
        <View style={styles.flex}>
          <Text style={[styles.infoLabel, { color: palette.mutedText }]}>Last Reading</Text>
          <Text style={[styles.infoValue, { color: palette.textStrong }]}>
            {latest ? new Date(latest.created_at).toLocaleTimeString() : '--'}
          </Text>
        </View>
      </View>

      <View style={{ marginHorizontal: 12, marginTop: 12 }}>
        <FiltrationCycleSection />
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { paddingBottom: 100 },
  header: { marginHorizontal: 14, marginBottom: 10, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { fontSize: 24, fontWeight: '700' },
  subtitle: { fontSize: 11, marginTop: 3 },
  card: { marginHorizontal: 12, marginTop: 12, padding: 14, borderRadius: 14, borderWidth: 1 },
  cardTitle: { fontSize: 14, fontWeight: '700' },
  caption: { fontSize: 10, marginTop: 3, marginBottom: 8 },
  empty: { fontSize: 12, paddingVertical: 18, lineHeight: 18 },
  infoRow: { marginHorizontal: 12, marginTop: 12, padding: 14, borderRadius: 13, borderWidth: 1, flexDirection: 'row', gap: 12 },
  flex: { flex: 1 },
  infoLabel: { fontSize: 10 },
  infoValue: { fontSize: 13, fontWeight: '700', marginTop: 4 },
});
