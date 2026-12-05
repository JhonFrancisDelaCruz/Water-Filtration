import React, { useEffect, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Alert, View, Text, ScrollView, Switch, Pressable, StyleSheet } from 'react-native';
import Card from '../components/Card';
import Row, { ValueText } from '../components/Row';
import Button from '../components/Button';
import Icon from '../components/Icon';
import StatusPill from '../components/StatusPill';
import { TOP } from '../components/Header';
import { colors, getColors, useTheme } from '../constants/theme';
import { useAquasense } from '../services/useAquasense';
import { useMqtt } from '../services/useMqtt';
import { getDeviceActivity, isBackendConfigured } from '../services/supabase';
import { useAuth } from '../services/auth';

const NOTIFICATIONS = [
  { key: 'turbidity', label: 'High turbidity alerts', sub: 'When readings pass the warning level' },
  { key: 'disconnected', label: 'Device disconnected alerts', sub: 'If the ESP32-S3 stops reporting' },
  { key: 'sensor', label: 'Sensor error alerts', sub: 'If the turbidity sensor fails' },
  { key: 'restored', label: 'Normal condition restored', sub: 'When water returns to normal' },
];

export default function SettingsScreen({ onOpenWifi, onOpenAbout, onOpenAdminSignIn, onSignOut }) {
  const {
    device,
    error,
    connectionMode,
    activeLatest,
    activeActivity,
    bleStatus,
    bleError,
    connectBle,
    disconnectBle,
    unsyncedCount,
    syncStatus,
    syncError,
    syncOfflineData,
  } = useAquasense();
  const { latest: mqttLatest, now } = useMqtt();
  const latest = connectionMode === 'bluetooth_offline' ? activeLatest : (mqttLatest || activeLatest);
  const activity = connectionMode === 'bluetooth_offline' ? activeActivity : getDeviceActivity(device, latest, now);
  const [bleBusy, setBleBusy] = useState(false);
  const [alerts, setAlerts] = useState({ turbidity: true, disconnected: true, sensor: true, restored: false });
  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const saved = await AsyncStorage.getItem('aquasense.notification.preferences');
        if (active && saved) setAlerts((current) => ({ ...current, ...JSON.parse(saved) }));
      } catch { /* Keep the default notification preferences. */ }
    };
    const timer = setTimeout(() => { void load(); }, 0);
    return () => { active = false; clearTimeout(timer); };
  }, []);
  const { dark, setDark } = useTheme();
  const { user, isAdmin, accessRole } = useAuth();
  const palette = getColors(dark);
  const accessLabel = isAdmin
    ? 'Admin'
    : accessRole === 'viewer'
      ? 'Viewer'
      : user
        ? 'Checking'
        : 'Viewer';

  const toggle = async (key) => {
    const next = { ...alerts, [key]: !alerts[key] };
    setAlerts(next);
    try { await AsyncStorage.setItem('aquasense.notification.preferences', JSON.stringify(next)); }
    catch { /* Keep this session's choice if local storage is unavailable. */ }
  };

  const handleToggleBle = async () => {
    setBleBusy(true);
    try {
      if (bleStatus === 'connected') await disconnectBle();
      else await connectBle();
    } catch {
      // bleError displays any failure message.
    } finally {
      setBleBusy(false);
    }
  };

  const handleSignOut = async () => {
    let disconnectError = null;
    let signOutError = null;
    if (isAdmin) {
      try {
        await disconnectBle();
      } catch (error) {
        disconnectError = error;
      }
    }
    try {
      await onSignOut?.();
    } catch (error) {
      signOutError = error;
    }
    if (signOutError || disconnectError) {
      Alert.alert(
        signOutError ? 'Sign out failed' : 'Bluetooth disconnect warning',
        signOutError?.message || disconnectError?.message || 'Admin access could not be cleared.',
      );
    }
  };

  return (
    <ScrollView
      style={[styles.screen, { backgroundColor: palette.surface }]}
      contentContainerStyle={[styles.content, { paddingTop: TOP + 28 }]}
      showsVerticalScrollIndicator={false}
    >
      <Text style={[styles.title, { color: palette.textStrong }]}>Settings</Text>
      <Text style={[styles.subtitle, { color: palette.mutedText }]}>Manage your app and device preferences</Text>

      <Card title="Device Access" icon="user" style={styles.card}>
        <Row
          label="Current access mode"
          right={<StatusPill
            text={accessLabel}
            tone={isAdmin ? 'green' : 'blue'}
          />}
        />
        {user ? <Row label="Signed in as" right={<ValueText>{user.email || 'AquaSense account'}</ValueText>} /> : null}
        <Text style={[styles.note, { color: palette.mutedText, marginTop: 4 }]}>
          Local Viewer monitoring works without signing in. Cloud access requires a server-managed device assignment; Viewer is read-only.
        </Text>
        <View style={styles.buttons}>
          {user ? (
            <Button
              title={isAdmin ? 'Admin Sign Out' : 'Sign Out'}
              variant="ghost"
              onPress={() => Alert.alert(
                isAdmin ? 'Sign out of Admin mode?' : 'Sign out of AquaSense?',
                'Offline readings, cycles, alerts, and history will remain saved on this device.',
                [
                  { text: 'Cancel', style: 'cancel' },
                  { text: 'Sign out', style: 'destructive', onPress: () => { void handleSignOut(); } },
                ],
              )}
            />
          ) : (
            <Button title="Sign In" icon="user" onPress={onOpenAdminSignIn} />
          )}
        </View>
      </Card>

      <Card title="Monitoring Settings" icon="sliders" style={styles.card}>
        <Row label="Measurement unit" sub="Raw ADC counts (not NTU)" right={<ValueText>0–4095</ValueText>} />
        <Row label="Water status limits" sub="Set in firmware after calibration" right={<ValueText>Not calibrated</ValueText>} />
      </Card>

      <Card title="Device & Connectivity" icon="cpu" style={[styles.card, { paddingBottom: 16 }]}>
        <Row label="Connected device" right={<ValueText>{device?.device_name || 'Aquasense ESP32-S3'}</ValueText>} />
        <Row
          label="Connection mode"
          right={
            <StatusPill
              text={connectionMode === 'bluetooth_offline' ? 'Bluetooth Offline' : connectionMode === 'wifi_online' ? 'Wi-Fi Online' : 'Disconnected'}
              tone={connectionMode === 'bluetooth_offline' ? 'blue' : connectionMode === 'wifi_online' ? 'green' : 'red'}
            />
          }
        />
        <Row
          label="Device status"
          right={<StatusPill text={activity.isOnline ? 'Online' : latest ? 'Offline' : 'Waiting for reading'} tone={activity.isOnline ? 'green' : 'red'} />}
        />
        <Row label="Last reading" right={<ValueText>{activity.lastSeen ? activity.lastSeen.toLocaleString() : 'No reading received yet'}</ValueText>} />
        <Row label="Device record" right={<ValueText>{device?.id ? `${device.id.slice(0, 8)}…` : 'Not found'}</ValueText>} />
        <Row
          label="Offline sync queue"
          right={
            <StatusPill
              text={syncStatus === 'syncing' ? 'Synchronizing Data' : syncStatus === 'error' ? 'Sync Error' : unsyncedCount > 0 ? `${unsyncedCount} pending` : 'Synced'}
              tone={syncStatus === 'error' ? 'red' : syncStatus === 'syncing' ? 'blue' : unsyncedCount > 0 ? 'blue' : 'green'}
            />
          }
        />
        {(bleError && bleStatus !== 'connected') ? <Text style={[styles.note, { color: palette.danger }]}>{bleError}</Text> : null}
        {syncError ? <Text style={[styles.note, { color: palette.danger }]}>{syncError}</Text> : null}
        {(error || !isBackendConfigured) ? <Text style={[styles.note, { color: palette.mutedText }]}>{error || 'Set the Supabase URL, anon key, and device row UUID in front-end/.env.'}</Text> : null}
        <View style={styles.buttons}>
          <Button
            title={bleBusy || bleStatus === 'connecting' ? 'Connecting Bluetooth…' : bleStatus === 'connected' ? 'Disconnect Bluetooth (Offline Mode)' : 'Connect Bluetooth (Offline Mode)'}
            icon="bluetooth"
            variant={bleStatus === 'connected' ? 'ghost' : 'primary'}
            disabled={bleBusy || bleStatus === 'connecting'}
            onPress={handleToggleBle}
          />
          {isAdmin && unsyncedCount > 0 ? (
            <Button
              title={syncStatus === 'syncing' ? 'Synchronizing Data…' : `Sync Offline Data (${unsyncedCount})`}
              icon="refresh"
              variant="ghost"
              disabled={syncStatus === 'syncing'}
              onPress={() => { void syncOfflineData(); }}
            />
          ) : null}
          {isAdmin ? <Button title="Change Wi-Fi Connection" icon="wifi" variant="ghost" onPress={onOpenWifi} /> : null}
        </View>
        <Text style={[styles.note, { color: palette.mutedText }]}>
          Bluetooth monitoring works in Viewer mode without internet. Admin-only Wi-Fi setup and offline synchronization require verified Admin access.
        </Text>
      </Card>

      <Card title="Troubleshooting" icon="info" style={styles.card}>
        <Text style={[styles.note, { color: palette.mutedText }]}>• Offline: check USB power, router range, and the 2.4 GHz Wi-Fi credentials in BLE setup.</Text>
        <Text style={[styles.note, { color: palette.mutedText }]}>• No readings: check sensor wiring, calibration, and Serial Monitor logs at 115200 baud.</Text>
        <Text style={[styles.note, { color: palette.mutedText }]}>• BLE setup fails: enable Bluetooth permissions, keep the ESP32 powered, and use the Aquasense development build.</Text>
        <Text style={[styles.note, { color: palette.mutedText }]}>• OLED blank: confirm its I²C address and GPIO assignments against your wiring.</Text>
      </Card>

      <Card title="Notifications" icon="bell" style={styles.card}>
        {NOTIFICATIONS.map((n) => (
          <Row
            key={n.key}
            label={n.label}
            sub={n.sub}
            right={
              <Switch
                value={alerts[n.key]}
                onValueChange={() => toggle(n.key)}
                trackColor={{ false: '#CBD5E1', true: colors.accent }}
                thumbColor="#fff"
                accessibilityLabel={n.label}
              />
            }
          />
        ))}
      </Card>

      <Card title="Appearance" icon="moon" style={[styles.card, { paddingBottom: 14 }]}>
        <View style={styles.seg}>
          {[
            { key: 'light', label: 'Light mode', icon: 'sun' },
            { key: 'dark', label: 'Dark mode', icon: 'moon' },
          ].map((o) => {
            const on = dark === (o.key === 'dark');
            return (
              <Pressable key={o.key} onPress={() => setDark(o.key === 'dark')} style={[styles.segBtn, on && styles.segOn, on && { backgroundColor: palette.card }]}>
                <Icon name={o.icon} size={16} color={on ? palette.link : palette.mutedText} />
                <Text style={[styles.segText, { color: on ? palette.link : palette.mutedText }]}>{o.label}</Text>
              </Pressable>
            );
          })}
        </View>
      </Card>

      <Card title="About AquaSense" icon="info" style={styles.card}>
        <Text style={[styles.note, { color: palette.mutedText, marginTop: 0 }]}>Learn about the research project, its features, and the people behind it.</Text>
        <Pressable onPress={onOpenAbout} accessibilityRole="button" style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 14 }}>
          <Text style={{ color: palette.link, fontSize: 14, fontWeight: '600' }}>About AquaSense</Text>
          <Icon name="chevronRight" size={18} color={palette.link} />
        </Pressable>
        <Row label="App version" right={<ValueText bold={false}>1.0.0</ValueText>} />
        <Row label="Water sensor" right={<ValueText>Turbidity only</ValueText>} />
      </Card>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.surface },
  content: { paddingHorizontal: 16, paddingBottom: 100, gap: 14 },
  title: { fontSize: 28, fontWeight: '700', color: colors.textStrong, letterSpacing: -0.4, paddingHorizontal: 2 },
  subtitle: { fontSize: 13, color: colors.mutedText, marginTop: -10, paddingHorizontal: 2, paddingBottom: 6 },
  card: {},
  buttons: { gap: 10, marginTop: 14 },
  note: { fontSize: 12, lineHeight: 17, color: colors.mutedText, marginTop: 12, paddingHorizontal: 2 },
  seg: { flexDirection: 'row', gap: 6, backgroundColor: colors.surface, borderRadius: 12, padding: 4 },
  segBtn: { flex: 1, height: 38, borderRadius: 9, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  segOn: { backgroundColor: '#fff', shadowColor: '#000', shadowOpacity: 0.12, shadowRadius: 4, shadowOffset: { width: 0, height: 2 }, elevation: 2 },
  segText: { fontSize: 13, fontWeight: '600', color: colors.mutedText },
});
