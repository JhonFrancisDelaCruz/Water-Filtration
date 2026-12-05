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
    wifiOnline,
    bleStatus,
    bleError,
    suggestBluetooth,
    dismissBleSuggestion,
    connectBle,
    disconnectBle,
    unsyncedCount,
    syncStatus,
    syncError,
    syncOfflineData,
    isAdmin,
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

  const pill = (() => {
    if (syncStatus === 'syncing') {
      return { text: 'Synchronizing Data', tone: 'blue' };
    }
    if (connectionMode === 'bluetooth_offline') {
      return { text: 'Bluetooth Connected', tone: 'blue' };
    }
    if (connectionMode === 'wifi_online') {
      return { text: wifiOnline ? 'Wi-Fi Connected' : 'Wi-Fi Online', tone: 'green' };
    }
    return { text: 'Disconnected', tone: 'red' };
  })();

  const modeLabel = connectionMode === 'bluetooth_offline'
    ? 'Offline Mode · ESP32 BLE'
    : connectionMode === 'wifi_online'
      ? (wifiOnline ? 'Online Mode · Wi-Fi / Cloud' : 'Cloud Ready · ESP32 Idle')
      : 'Offline Mode · No Active Link';

  return (
    <View style={[styles.card, shadow, { backgroundColor: palette.card }]}>
      <View style={styles.topRow}>
        <View style={styles.left}>
          <View style={[styles.iconWrap, { backgroundColor: palette.softBlue }]}>
            <Icon
              name={connectionMode === 'bluetooth_offline' ? 'bluetooth' : connectionMode === 'wifi_online' ? 'wifi' : 'wifiOff'}
              size={16}
              color={palette.accent}
            />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={[styles.modeTitle, { color: palette.textStrong }]}>{modeLabel}</Text>
            <Text style={[styles.modeSub, { color: palette.mutedText }]}>
              {unsyncedCount > 0
                ? isAdmin
                  ? `${unsyncedCount} offline record${unsyncedCount === 1 ? '' : 's'} waiting to sync`
                  : `${unsyncedCount} offline record${unsyncedCount === 1 ? '' : 's'} saved locally`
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

      {syncError ? (
        <Text style={[styles.errorText, { color: palette.danger }]}>{syncError}</Text>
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
            disabled={busy || bleStatus === 'connecting'}
            accessibilityRole="button"
            style={[styles.actionBtn, { backgroundColor: palette.softBlue, borderColor: palette.accent }]}
          >
            <Icon name="bluetooth" size={14} color={palette.link} />
            <Text style={[styles.actionText, { color: palette.link }]}>
              {busy || bleStatus === 'connecting'
                ? 'Connecting Bluetooth…'
                : suggestBluetooth
                  ? 'Wi-Fi Unavailable · Connect Bluetooth'
                  : 'Connect Bluetooth'}
            </Text>
          </Pressable>
        )}

        {isAdmin && unsyncedCount > 0 && syncStatus !== 'syncing' ? (
          <Pressable
            onPress={() => { void syncOfflineData(); }}
            accessibilityRole="button"
            style={[styles.actionBtn, { backgroundColor: palette.surface, borderColor: palette.border }]}
          >
            <Icon name="refresh" size={14} color={palette.link} />
            <Text style={[styles.actionText, { color: palette.link }]}>Sync ({unsyncedCount})</Text>
          </Pressable>
        ) : null}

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
