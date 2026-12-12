import React, { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import Badge from '../components/Badge';
import ConnectionBanner from '../components/ConnectionBanner';
import FiltrationCycleSection from '../components/FiltrationCycleSection';
import NoDeviceState from '../components/NoDeviceState';
import SensorMeasurementCards from '../components/SensorMeasurementCards';
import { useSafeTopInset } from '../components/Header';
import { getColors, useTheme } from '../constants/theme';
import { useAquasense } from '../services/useAquasense';
import { normalizeCalibratedNtuValue } from '../services/ntuMeasurements';
import { selectLatestSensorReading } from '../services/sensorReadings';

export default function MonitorScreen({ onOpenCalibration }) {
  const { dark } = useTheme();
  const palette = getColors(dark);
  const topInset = useSafeTopInset();
  const {
    activeReadings,
    activeDeviceId,
    wifiApStatus,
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
});
