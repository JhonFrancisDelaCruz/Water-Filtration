import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Icon from './Icon';
import StatusPill from './StatusPill';
import { getColors, shadow, useTheme } from '../constants/theme';
import { useAquasense } from '../services/useAquasense';

export default function ConnectionBanner() {
  const { dark } = useTheme();
  const palette = getColors(dark);
  const {
    connectionMode,
    offlineModeEnabled,
    wifiOnline,
    bleStatus,
    bleError,
    suggestBluetooth,
    dismissBleSuggestion,
    connectBle,
    disconnectBle,
    activeDeviceId,
  } = useAquasense();
  const [busy, setBusy] = useState(false);

  const handleConnectBle = async () => {
    setBusy(true);
    try {
      await connectBle();
    } catch {
      // bleError state displays the failure reason.
    } finally {
      setBusy(false);
    }
  };

  const handleDisconnectBle = async () => {
    setBusy(true);
    try {
      await disconnectBle();
    } finally {
      setBusy(false);
    }
  };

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

  const modeLabel = offlineModeEnabled && connectionMode !== 'bluetooth_offline'
    ? 'Offline Mode · Cached Data'
    : connectionMode === 'bluetooth_offline'
    ? 'Offline Mode · ESP32 BLE'
    : connectionMode === 'wifi_online'
      ? (wifiOnline ? 'Online Mode · Wi-Fi / Cloud' : 'Cloud Ready · ESP32 Idle')
      : 'Offline Mode · No Active Link';

  if (!activeDeviceId) return null;

  return (
    <View style={[styles.card, !dark && shadow, { backgroundColor: palette.card, borderColor: palette.border, borderWidth: dark ? StyleSheet.hairlineWidth : 0 }]}>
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
                ? 'Showing locally cached sensor and cycle data'
                : connectionMode === 'bluetooth_offline'
                ? 'Receiving live turbidity directly via BLE'
                : connectionMode === 'wifi_online'
                  ? 'Monitoring via Wi-Fi, MQTT & Supabase'
                  : 'Connect via Bluetooth when Wi-Fi is unavailable'}
            </Text>
          </View>
        </View>
        <StatusPill text={pill.text} tone={pill.tone} />
      </View>

      {(bleError && bleStatus !== 'connected') ? (
        <Text style={[styles.errorText, { color: palette.danger }]}>{bleError}</Text>
      ) : null}

      <View style={styles.actions}>
        {bleStatus === 'connected' ? (
          <Pressable
            onPress={handleDisconnectBle}
            disabled={busy}
            accessibilityRole="button"
            style={[styles.actionBtn, { backgroundColor: palette.surface, borderColor: palette.border }]}
          >
            <Icon name="bluetooth" size={14} color={palette.danger} />
            <Text style={[styles.actionText, { color: palette.danger }]}>
              {busy ? 'Disconnecting…' : 'Disconnect Bluetooth'}
            </Text>
          </Pressable>
        ) : (
          <Pressable
            onPress={handleConnectBle}
            disabled={busy || bleStatus === 'connecting' || bleStatus === 'reconnecting'}
            accessibilityRole="button"
            style={[styles.actionBtn, { backgroundColor: palette.softSurface, borderColor: palette.accent }]}
          >
            <Icon name="bluetooth" size={14} color={palette.link} />
            <Text style={[styles.actionText, { color: palette.link }]}>
              {bleStatus === 'reconnecting'
                ? 'Reconnecting Bluetooth…'
                : busy || bleStatus === 'connecting'
                ? 'Connecting Bluetooth…'
                : suggestBluetooth
                  ? 'Wi-Fi Unavailable · Connect Bluetooth'
                  : 'Connect Bluetooth'}
            </Text>
          </Pressable>
        )}

        {suggestBluetooth && bleStatus !== 'connected' ? (
          <Pressable onPress={dismissBleSuggestion} accessibilityRole="button" style={styles.dismissBtn}>
            <Text style={[styles.dismissText, { color: palette.mutedText }]}>Dismiss</Text>
          </Pressable>
        ) : null}
      </View>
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
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
    marginTop: 10,
  },
  actionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  actionText: {
    fontSize: 11,
    fontWeight: '600',
  },
  dismissBtn: {
    paddingHorizontal: 6,
    paddingVertical: 6,
  },
  dismissText: {
    fontSize: 11,
    fontWeight: '500',
  },
});
