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
    wifiApStatus,
    wifiApError,
    activeDeviceId,
  } = useAquasense();

  const pill = wifiApStatus === 'connecting'
    ? { text: 'Connecting to ESP32', tone: 'yellow' }
    : wifiApStatus === 'connected'
      ? { text: 'Direct Wi-Fi Connected', tone: dark ? 'green' : 'info' }
      : connectionMode === 'wifi_online'
        ? { text: wifiOnline ? 'Cloud Connected' : 'Wi-Fi Online', tone: 'green' }
        : { text: 'Disconnected', tone: 'red' };
  const connectionColor = wifiApStatus === 'connected' || wifiOnline
    ? palette.success
    : wifiApError
      ? palette.danger
      : palette.neutralText;

  const cloudConnected = connectionMode === 'wifi_online' || mqttStatus === 'connected';
  const modeLabel = offlineModeEnabled
    ? connectionMode === 'wifi_ap_offline'
      ? 'Offline Mode · Direct ESP32 Wi-Fi'
      : 'Offline Mode · Connecting to ESP32'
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
              name="wifi"
              size={16}
              color={connectionColor}
            />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={[styles.modeTitle, { color: palette.textStrong }]}>{modeLabel}</Text>
            <Text style={[styles.modeSub, { color: palette.mutedText }]}>
              {connectionMode === 'wifi_ap_offline'
                ? 'Receiving real sensor readings directly from AquaSense. No router or internet required.'
                : offlineModeEnabled
                  ? 'Approve the Android Wi-Fi prompt and connect to AquaSense-ESP32.'
                  : cloudConnected
                    ? 'Monitoring via Wi-Fi, MQTT & Supabase'
                    : 'Cloud connection is not confirmed yet; waiting for the network'}
            </Text>
          </View>
        </View>
        <StatusPill text={pill.text} tone={pill.tone} />
      </View>

      {(wifiApError && wifiApStatus !== 'connected') ? (
        <Text style={[styles.errorText, { color: palette.danger }]}>{wifiApError}</Text>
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
