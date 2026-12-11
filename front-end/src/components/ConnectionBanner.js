import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Icon from './Icon';
import StatusPill from './StatusPill';
import { getColors, shadow, useTheme } from '../constants/theme';
import { useAquasense } from '../services/useAquasense';
import { useMqtt } from '../services/useMqtt';

export default function ConnectionBanner() {
  const { dark } = useTheme();
  const palette = getColors(dark);
  const { status: mqttStatus } = useMqtt();
  const {
    connectionMode,
    offlineModeEnabled,
    wifiOnline,
    bleStatus,
    bleError,
    activeDeviceId,
  } = useAquasense();

  const pill = bleStatus === 'reconnecting'
    ? { text: 'Bluetooth Reconnecting', tone: 'yellow' }
    : bleStatus === 'connected'
    ? { text: 'Bluetooth Connected', tone: dark ? 'green' : 'info' }
    : connectionMode === 'wifi_online'
      ? { text: wifiOnline ? 'Wi-Fi Connected' : 'Wi-Fi Online', tone: 'green' }
      : { text: 'Disconnected', tone: 'red' };
  const connectionColor = bleStatus === 'connected' || wifiOnline
    ? palette.success
    : bleError
      ? palette.danger
      : palette.neutralText;

  const cloudConnected = connectionMode === 'wifi_online' || mqttStatus === 'connected';
  const modeLabel = offlineModeEnabled && connectionMode !== 'bluetooth_offline'
    ? 'Offline Mode · Connecting to ESP32'
    : connectionMode === 'bluetooth_offline'
      ? 'Offline Mode · ESP32 BLE'
      : cloudConnected
        ? 'Online Mode · Wi-Fi / Cloud'
        : 'Waiting for Connection';

  if (!activeDeviceId) return null;

  return (
    <View style={[styles.card, !dark && shadow, { backgroundColor: palette.card, borderColor: palette.border, borderWidth: 1 }]}>
      <View style={styles.topRow}>
        <View style={styles.left}>
          <View style={[styles.iconWrap, { backgroundColor: palette.softSurface }]}>
            <Icon
              name={connectionMode === 'bluetooth_offline' ? 'bluetooth' : connectionMode === 'wifi_online' ? 'wifi' : 'wifiOff'}
              size={16}
              color={connectionColor}
            />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={[styles.modeTitle, { color: palette.textStrong }]}>{modeLabel}</Text>
            <Text style={[styles.modeSub, { color: palette.mutedText }]}>
              {offlineModeEnabled && connectionMode !== 'bluetooth_offline'
                ? 'Waiting for a Bluetooth connection; saved local data remains available'
                : connectionMode === 'bluetooth_offline'
                  ? 'Receiving live turbidity directly via BLE'
                  : cloudConnected
                    ? 'Monitoring via Wi-Fi, MQTT & Supabase'
                    : 'Cloud connection is not confirmed yet; waiting for the network'}
            </Text>
          </View>
        </View>
        <StatusPill text={pill.text} tone={pill.tone} />
      </View>

      {(bleError && bleStatus !== 'connected') ? (
        <Text style={[styles.errorText, { color: palette.danger }]}>{bleError}</Text>
      ) : null}

    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    marginHorizontal: 12,
    marginBottom: 10,
    borderRadius: 16,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  left: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  iconWrap: {
    width: 32,
    height: 32,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modeTitle: {
    fontSize: 12,
    fontWeight: '700',
  },
  modeSub: {
    fontSize: 10,
    marginTop: 1,
  },
  errorText: {
    fontSize: 11,
    marginTop: 8,
    lineHeight: 15,
  },
});
