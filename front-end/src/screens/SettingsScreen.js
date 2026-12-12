import React, { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Button from '../components/Button';
import Icon from '../components/Icon';
import SensorCalibrationSection from '../components/SensorCalibrationSection';
import { useSafeTopInset } from '../components/Header';
import { getColors, useTheme } from '../constants/theme';
import { useAquasense } from '../services/useAquasense';
import { useDevice } from '../services/deviceContext';

export default function SettingsScreen({ onOpenAbout, openCalibrationRequest = 0 }) {
  const { dark, themeMode, setThemeMode } = useTheme();
  const palette = getColors(dark);
  const topInset = useSafeTopInset();
  const { activeDevice, connectLocalDevice } = useDevice();
  const {
    wifiApStatus,
    wifiApError,
    connectWifiAp,
    activeLatest,
    sensorCalibrationError,
  } = useAquasense();
  const [connecting, setConnecting] = useState(false);
  const [actionError, setActionError] = useState('');

  const reconnect = async () => {
    if (connecting) return;
    setConnecting(true);
    setActionError('');
    try {
      if (!activeDevice) await connectLocalDevice();
      else await connectWifiAp();
    } catch (error) {
      setActionError(error?.message || 'Could not connect to AquaSense.');
    } finally {
      setConnecting(false);
    }
  };

  const connectionText = wifiApStatus === 'connected'
    ? 'Connected'
    : wifiApStatus === 'connecting' || connecting
      ? 'Connecting'
      : wifiApStatus === 'error'
        ? 'Disconnected'
        : 'Not connected';

  return (
    <ScrollView
      style={[styles.screen, { backgroundColor: palette.background }]}
      contentContainerStyle={[styles.content, { paddingTop: topInset + 22 }]}
      showsVerticalScrollIndicator={false}
    >
      <View style={styles.header}>
        <Text style={[styles.title, { color: palette.textStrong }]}>Settings</Text>
        <Text style={[styles.subtitle, { color: palette.mutedText }]}>AquaSense device and app settings</Text>
      </View>

      <View style={[styles.card, { backgroundColor: palette.card, borderColor: palette.border }]}>
        <View style={styles.row}>
          <View style={[styles.iconWrap, { backgroundColor: palette.softSurface }]}>
            <Icon name="wifi" size={19} color={palette.primary} />
          </View>
          <View style={styles.flex}>
            <Text style={[styles.cardTitle, { color: palette.textStrong }]}>ESP32 Connection</Text>
            <Text style={[styles.description, { color: palette.mutedText }]}>
              {activeDevice?.device_name || 'AquaSense ESP32'} · {connectionText}
            </Text>
          </View>
          <View style={[styles.dot, { backgroundColor: wifiApStatus === 'connected' ? palette.success : palette.danger }]} />
        </View>
        <Text style={[styles.description, { color: palette.mutedText, marginTop: 10 }]}>
          Connect directly to the ESP32. No router or internet is needed.
        </Text>
        <Button
          title={connecting ? 'Connecting…' : activeDevice ? 'Reconnect' : 'Connect to ESP32'}
          icon="wifi"
          loading={connecting}
          disabled={connecting}
          onPress={() => { void reconnect(); }}
          style={styles.action}
        />
        {(actionError || wifiApError) ? (
          <Text accessibilityRole="alert" style={[styles.error, { color: palette.danger }]}>
            {actionError || wifiApError}
          </Text>
        ) : null}
      </View>

      <View style={[styles.card, { backgroundColor: palette.card, borderColor: palette.border }]}>
        <Text style={[styles.cardTitle, { color: palette.textStrong }]}>Sensor Calibration</Text>
        <Text style={[styles.description, { color: palette.mutedText }]}>
          Set clear and cloudy reference readings. NTU is shown only when the sensor has a valid NTU calibration.
        </Text>
        {sensorCalibrationError ? (
          <Text style={[styles.error, { color: palette.danger }]}>{sensorCalibrationError}</Text>
        ) : null}
        <SensorCalibrationSection />
      </View>

      <View style={[styles.card, { backgroundColor: palette.card, borderColor: palette.border }]}>
        <Text style={[styles.cardTitle, { color: palette.textStrong }]}>Appearance</Text>
        <View style={styles.themeRow}>
          {['system', 'light', 'dark'].map((mode) => {
            const selected = themeMode === mode;
            return (
              <Pressable
                key={mode}
                onPress={() => setThemeMode(mode)}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                style={[
                  styles.themeOption,
                  { backgroundColor: selected ? palette.buttonBg : palette.surface, borderColor: selected ? palette.primary : palette.border },
                ]}
              >
                <Text style={[styles.themeText, { color: selected ? palette.accentText : palette.text }]}>
                  {mode[0].toUpperCase() + mode.slice(1)}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      <Pressable
        onPress={onOpenAbout}
        accessibilityRole="button"
        style={[styles.aboutRow, { borderColor: palette.border }]}
      >
        <View style={styles.flex}>
          <Text style={[styles.cardTitle, { color: palette.textStrong }]}>About AquaSense</Text>
          <Text style={[styles.description, { color: palette.mutedText }]}>App information</Text>
        </View>
        <Icon name="chevron-right" size={18} color={palette.mutedText} />
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { paddingBottom: 110 },
  header: { marginHorizontal: 16, marginBottom: 14 },
  title: { fontSize: 25, fontWeight: '700' },
  subtitle: { fontSize: 12, marginTop: 3 },
  card: { marginHorizontal: 12, marginTop: 10, padding: 15, borderRadius: 15, borderWidth: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 11 },
  iconWrap: { width: 38, height: 38, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  flex: { flex: 1 },
  cardTitle: { fontSize: 14, fontWeight: '700' },
  description: { fontSize: 11, lineHeight: 16, marginTop: 3 },
  dot: { width: 9, height: 9, borderRadius: 5 },
  action: { marginTop: 13 },
  error: { fontSize: 11, marginTop: 9, lineHeight: 16 },
  themeRow: { flexDirection: 'row', gap: 8, marginTop: 12 },
  themeOption: { flex: 1, paddingVertical: 10, alignItems: 'center', borderRadius: 10, borderWidth: 1 },
  themeText: { fontSize: 12, fontWeight: '600' },
  aboutRow: { marginHorizontal: 12, marginTop: 12, padding: 15, borderRadius: 14, borderWidth: 1, flexDirection: 'row', alignItems: 'center' },
});
