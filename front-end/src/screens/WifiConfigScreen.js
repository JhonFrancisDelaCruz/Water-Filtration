import React, { useEffect, useRef, useState } from 'react';
import { View, Text, ScrollView, TextInput, Pressable, StyleSheet } from 'react-native';
import Card from '../components/Card';
import Button from '../components/Button';
import Icon from '../components/Icon';
import StatusPill from '../components/StatusPill';
import Stepper from '../components/Stepper';
import { useSafeTopInset } from '../components/Header';
import { getColors, shadow, useTheme } from '../constants/theme';
import { useDevice } from '../services/deviceContext';
import { requireDeviceId } from '../services/deviceScope';
import { STEPS, connectDevice, disconnectDevice, isBleConnected, provisionWifi, subscribeBleDisconnect, verifyBleDeviceIdentity } from '../services/provisioning';


function Field({ label, icon, right, focused, ...inputProps }) {
  const { dark } = useTheme();
  const palette = getColors(dark);
  return (
    <View>
      <Text style={[styles.label, { color: palette.textStrong }]}>{label}</Text>
      <View style={[styles.field, { backgroundColor: palette.card, borderColor: focused ? palette.accent : palette.border }]}>
        <Icon name={icon} size={18} color={palette.mutedText} />
        <TextInput style={[styles.input, { color: palette.textStrong }]} placeholderTextColor={palette.mutedText} autoCapitalize="none" autoCorrect={false} {...inputProps} />
        {right}
      </View>
    </View>
  );
}

export default function WifiConfigScreen({ onBack }) {
  const { dark } = useTheme();
  const { activeDeviceId, isOwner } = useDevice();
  const palette = getColors(dark);
  const topInset = useSafeTopInset();
  const [deviceConnected, setDeviceConnected] = useState(() => isBleConnected());
  const [deviceBusy, setDeviceBusy] = useState(false);
  const [deviceError, setDeviceError] = useState('');

  const [ssid, setSsid] = useState('');
  const [password, setPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [focus, setFocus] = useState(null);


  const [phase, setPhase] = useState('form'); // 'form' | 'running' | 'success' | 'failed'
  const [step, setStep] = useState(0);
  const [error, setError] = useState('');
  const [httpsVerified, setHttpsVerified] = useState(true);
  const [cloudWarning, setCloudWarning] = useState('');

  const mounted = useRef(true);
  const cancelled = useRef(false);
  const provisionedRef = useRef(false);
  const wasConnectedOnMount = useRef(isBleConnected());
  const activeDeviceIdRef = useRef(activeDeviceId);
  const isOwnerRef = useRef(isOwner);
  useEffect(() => {
    activeDeviceIdRef.current = activeDeviceId;
    isOwnerRef.current = isOwner;
  }, [activeDeviceId, isOwner]);
  useEffect(() => {
    mounted.current = true;
    const preserveExistingBle = wasConnectedOnMount.current;
    const unsubDisconnect = subscribeBleDisconnect(() => {
      if (mounted.current) setDeviceConnected(false);
    });
    return () => {
      mounted.current = false;
      cancelled.current = true;
      unsubDisconnect();
      if (!preserveExistingBle && !provisionedRef.current) {
        void disconnectDevice().catch(() => {});
      }
    };
  }, []);

  useEffect(() => {
    Promise.resolve().then(() => {
      setDeviceConnected(false);
      cancelled.current = true;
    });
  }, [activeDeviceId]);

  const handleConnect = async () => {
    setDeviceBusy(true);
    setDeviceError('');
    try {
      const deviceId = requireDeviceId(activeDeviceId);
      await connectDevice();
      await verifyBleDeviceIdentity(deviceId);
      if (activeDeviceIdRef.current !== deviceId) {
        throw new Error('The selected device changed while Bluetooth was connecting.');
      }
      if (mounted.current) setDeviceConnected(true);
    } catch (e) {
      await disconnectDevice().catch(() => {});
      if (mounted.current) setDeviceError(e?.message || 'Could not find your ESP32-S3. Make sure it is powered on and nearby.');
    } finally {
      if (mounted.current) setDeviceBusy(false);
    }
  };

  const handleScan = async () => {
    await handleConnect();
  };

  const handleSave = async () => {
    if (!isOwner) {
      setError('Verified Owner access is required to configure device Wi-Fi.');
      setPhase('failed');
      return;
    }
    let deviceId;
    try {
      deviceId = requireDeviceId(activeDeviceId);
    } catch (deviceError) {
      setError(deviceError.message);
      setPhase('failed');
      return;
    }
    cancelled.current = false;
    setError('');
    setHttpsVerified(true);
    setCloudWarning('');
    setStep(0);
    setPhase('running');
    try {
      const outcome = await provisionWifi(
        { ssid: ssid.trim(), password },
        {
          onStep: (i) => mounted.current && setStep(i),
          isCancelled: () => cancelled.current
            || activeDeviceIdRef.current !== deviceId
            || !isOwnerRef.current,
          isOwner,
          deviceId,
        }
      );
      if (!mounted.current) return;
      provisionedRef.current = true;
      setHttpsVerified(outcome?.httpsVerified !== false);
      setCloudWarning(outcome?.cloudWarning || '');
      setStep(STEPS.length);
      setDeviceConnected(true);
      setPassword('');
      setPhase('success');
    } catch (e) {
      if (!mounted.current) return;
      if (e.code === 'CANCELLED') {
        setPhase('form');
        return;
      }
      setError(e.message);
      setPhase('failed');
    }
  };

  const handleCancel = () => {
    cancelled.current = true;
  };

  const canSave = ssid.trim().length > 0;

  if (!isOwner) {
    return (
      <View style={[styles.screen, styles.accessDenied, { backgroundColor: palette.surface }]}>
        <Text style={[styles.title, { color: palette.textStrong }]}>Owner access required</Text>
        <Text style={[styles.subtitle, { color: palette.mutedText }]}>
          Wi-Fi configuration is available only to the verified device Owner.
        </Text>
        <Button title="Back to Settings" onPress={onBack} />
      </View>
    );
  }

  return (
    <ScrollView
      style={[styles.screen, { backgroundColor: palette.surface }]}
      contentContainerStyle={[styles.content, { paddingTop: topInset + 8 }]}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
    >
      <Pressable
        onPress={onBack}
        disabled={phase === 'running'}
        accessibilityRole="button"
        accessibilityLabel="Back to Settings"
        style={[styles.back, !dark && shadow, {
          backgroundColor: palette.card,
          borderColor: palette.border,
          borderWidth: dark ? StyleSheet.hairlineWidth : 0,
          borderRadius: dark ? 14 : 20,
        }, phase === 'running' && { opacity: 0.4 }]}
      >
        <Icon name="arrowLeft" size={20} color={palette.textStrong} />
      </Pressable>
      <View>
        <Text style={[styles.title, { color: palette.textStrong }]}>Wi-Fi Configuration</Text>
        <Text style={[styles.subtitle, { color: palette.mutedText }]}>Connect your ESP32-S3 to a new Wi-Fi network</Text>
      </View>

      {phase === 'form' && (
        <>
          {/* Device connection */}
          <Card style={styles.pad}>
            <View style={styles.deviceRow}>
              <View style={[styles.btChip, { backgroundColor: palette.softSurface }]}>
                <Icon name="bluetooth" size={24} color={palette.accent} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.deviceName, { color: palette.textStrong }]}>Aquasense ESP32-S3</Text>
                <Text style={[styles.deviceSub, { color: palette.mutedText }]}>Bluetooth status</Text>
              </View>
              {deviceConnected ? (
                <StatusPill text="Connected" tone="green" />
              ) : (
                <StatusPill text="Not Connected" tone="red" />
              )}
            </View>
            {deviceError ? <Text style={[styles.errorText, { color: palette.danger }]}>{deviceError}</Text> : null}
            <Button
              title={deviceBusy ? 'Connecting…' : deviceConnected ? 'Reconnect to ESP32' : 'Connect to ESP32'}
              icon="bluetooth"
              variant={deviceConnected ? 'ghost' : 'primary'}
              disabled={deviceBusy}
              onPress={handleConnect}
              style={{ marginTop: 14 }}
            />
          </Card>

          {/* Wi-Fi configuration */}
          <Card style={styles.pad}>
            <View style={styles.sectionHead}>
              <Icon name="wifi" size={20} color={palette.accent} />
              <Text style={[styles.sectionTitle, { color: palette.textStrong }]}>New Wi-Fi network</Text>
            </View>

            <Field
              label="Wi-Fi Network Name (SSID)"
              icon="wifi"
              value={ssid}
              onChangeText={setSsid}
              placeholder="Network name"
              focused={focus === 'ssid'}
              onFocus={() => setFocus('ssid')}
              onBlur={() => setFocus(null)}
            />
            <View style={{ height: 14 }} />
            <Field
              label="Password"
              icon="lock"
              value={password}
              onChangeText={setPassword}
              placeholder="Wi-Fi password"
              secureTextEntry={!showPw}
              focused={focus === 'pw'}
              onFocus={() => setFocus('pw')}
              onBlur={() => setFocus(null)}
              right={
                <Pressable
                  onPress={() => setShowPw((v) => !v)}
                  hitSlop={10}
                  accessibilityRole="button"
                  accessibilityLabel={showPw ? 'Hide password' : 'Show password'}
                >
                  <Icon name={showPw ? 'eyeOff' : 'eye'} size={20} color={palette.mutedText} />
                </Pressable>
              }
            />

            <Button
              title="Reconnect to device"
              icon="refresh"
              variant="ghost"
              disabled={deviceBusy}
              onPress={handleScan}
              style={{ marginTop: 16 }}
            />
            <Text style={[styles.hint, { color: palette.mutedText }]}>Enter the Wi-Fi network name exactly as shown by your router. ESP32-S3 supports 2.4 GHz networks only.</Text>

            <Button title="Save & Connect" onPress={handleSave} disabled={!canSave} height={52} style={{ marginTop: 18 }} />
            <Text style={[styles.footNote, { color: palette.mutedText }]}>Your new Wi-Fi details are sent over Bluetooth and verified with a secure internet connection. This can take up to 45 seconds.</Text>
          </Card>
        </>
      )}

      {phase === 'running' && (
        <>
          <Card style={styles.pad}>
            <View style={styles.setupHead}>
              <View>
                <Text style={[styles.deviceSub, { color: palette.mutedText }]}>Setting up</Text>
                <Text style={[styles.setupName, { color: palette.textStrong }]}>{ssid}</Text>
              </View>
              <StatusPill
                tone="info"
                dot={false}
                text={['Connecting', 'Sending credentials', 'Reconnecting', 'Verifying'][Math.min(step, 3)]}
              />
            </View>
            <View style={[styles.bar, { backgroundColor: palette.surface }]}>
              <View style={[styles.barFill, { backgroundColor: palette.accent, width: `${(step / STEPS.length) * 100 + 10}%` }]} />
            </View>
            <Stepper steps={STEPS} current={step} status="running" />
          </Card>
          <View style={[styles.infoBox, { backgroundColor: palette.softSurface }]}>
            <Icon name="info" size={20} color={palette.neutralText} />
            <Text style={[styles.infoText, { color: palette.text }]}>Keep Bluetooth on and stay close to your ESP32-S3 until setup finishes.</Text>
          </View>
          <Button title="Cancel setup" variant="ghost" onPress={handleCancel} />
        </>
      )}

      {phase === 'success' && (
        <>
          <Card style={[styles.pad, { paddingBottom: 10 }]}>
            <View style={styles.center}>
              <View style={[styles.okCircle, { backgroundColor: palette.successBg, borderColor: palette.surface }]}>
                <Icon name="check" size={44} color={palette.success} strokeWidth={2.4} />
              </View>
              <Text style={[styles.okTitle, { color: palette.textStrong }]}>Wi-Fi Connected</Text>
              <Text style={[styles.okText, { color: palette.mutedText }]}>
                {httpsVerified
                  ? 'Your ESP32-S3 joined the new network and verified HTTPS access. Valid calibrated readings sync over Wi-Fi.'
                  : (cloudWarning || 'Your ESP32-S3 joined the Wi-Fi network, but HTTPS verification is currently unavailable.')}
              </Text>
            </View>
            <View style={[styles.sumRow, { borderTopColor: palette.divider }]}>
              <Text style={[styles.sumLabel, { color: palette.textStrong }]}>Connected network</Text>
              <Text style={[styles.sumValue, { color: palette.link }]}>{ssid}</Text>
            </View>
            <View style={[styles.sumRow, { borderTopColor: palette.divider }]}>
              <Text style={[styles.sumLabel, { color: palette.textStrong }]}>ESP32 status</Text>
              <StatusPill text="Online" tone="green" />
            </View>
            <View style={[styles.sumRow, { borderTopColor: palette.divider }]}>
              <Text style={[styles.sumLabel, { color: palette.textStrong }]}>Internet check</Text>
              <StatusPill text={httpsVerified ? 'Verified' : 'Unavailable'} tone={httpsVerified ? 'green' : 'yellow'} />
            </View>
          </Card>
          <View style={[styles.infoBox, { backgroundColor: palette.softSurface }]}>
            <Icon name="bluetooth" size={20} color={palette.neutralText} />
            <Text style={[styles.infoText, { color: palette.text }]}>Bluetooth remains available for offline monitoring, or you can change the network again anytime from Settings.</Text>
          </View>
          <Button title="Done" onPress={onBack} height={52} />
        </>
      )}

      {phase === 'failed' && (
        <>
          <Card style={styles.pad}>
            <View style={[styles.errBox, { backgroundColor: palette.dangerBg }]}>
              <View style={[styles.errIcon, { backgroundColor: palette.danger }]}>
                    <Icon name="x" size={20} color={palette.accentText} strokeWidth={2.4} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.errTitle, { color: palette.danger }]}>Couldn’t connect to Wi-Fi</Text>
                <Text style={[styles.errText, { color: palette.text }]}>{error}</Text>
              </View>
            </View>
            <View style={{ marginTop: 20 }}>
              <Stepper steps={STEPS} current={Math.min(step, 2)} status="failed" failText="Setup failed" />
            </View>
          </Card>
          <Card title="Things to check" style={{ paddingBottom: 14 }}>
            {[
              'The password is typed exactly right, including capital letters.',
              'The network is 2.4 GHz. ESP32-S3 can’t join 5 GHz networks.',
              'The ESP32-S3 is within range of your router.',
            ].map((t) => (
              <View key={t} style={styles.tip}>
                <View style={[styles.tipDot, { backgroundColor: palette.danger }]} />
                <Text style={[styles.tipText, { color: palette.text }]}>{t}</Text>
              </View>
            ))}
          </Card>
          <Button title="Retry" icon="refresh" onPress={handleSave} height={50} />
          <Button title="Edit Wi-Fi details" variant="ghost" onPress={() => setPhase('form')} height={50} />
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  accessDenied: { justifyContent: 'center', paddingHorizontal: 20, gap: 16 },
  content: { paddingHorizontal: 16, paddingBottom: 40, gap: 14 },
  back: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center', marginBottom: 2 },
  title: { fontSize: 26, fontWeight: '700', letterSpacing: -0.4 },
  subtitle: { fontSize: 13, marginTop: 4 },
  pad: { paddingTop: 16, paddingBottom: 16 },

  deviceRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  btChip: { width: 46, height: 46, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  deviceName: { fontSize: 15, fontWeight: '600' },
  deviceSub: { fontSize: 12, marginTop: 2 },
  errorText: { fontSize: 12, marginTop: 10, lineHeight: 17 },

  sectionHead: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 14 },
  sectionTitle: { fontSize: 15, fontWeight: '600' },
  label: { fontSize: 13, fontWeight: '600', marginBottom: 8 },
  field: { flexDirection: 'row', alignItems: 'center', gap: 10, height: 48, borderWidth: 1, borderRadius: 12, paddingHorizontal: 14 },
  input: { flex: 1, fontSize: 14, paddingVertical: 0 },

  hint: { fontSize: 12, lineHeight: 17, marginTop: 10, paddingHorizontal: 2 },
  listHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginTop: 18, marginBottom: 6 },
  listTitle: { fontSize: 13, fontWeight: '600' },
  listCount: { fontSize: 12 },
  net: { flexDirection: 'row', alignItems: 'center', gap: 12, height: 54, paddingHorizontal: 12, borderRadius: 12, borderWidth: 1.5, borderColor: 'transparent' },
  netName: { fontSize: 14 },
  netSub: { fontSize: 11, marginTop: 1 },
  footNote: { fontSize: 12, lineHeight: 17, marginTop: 12, textAlign: 'center' },

  setupHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  setupName: { fontSize: 17, fontWeight: '700', marginTop: 2 },
  bar: { height: 8, borderRadius: 4, marginTop: 16, marginBottom: 22, overflow: 'hidden' },
  barFill: { height: '100%', borderRadius: 4 },
  infoBox: { flexDirection: 'row', gap: 10, alignItems: 'flex-start', padding: 14, borderRadius: 14 },
  infoText: { flex: 1, fontSize: 12.5, lineHeight: 18 },

  center: { alignItems: 'center', paddingTop: 8, paddingBottom: 20 },
  okCircle: { width: 108, height: 108, borderRadius: 54, alignItems: 'center', justifyContent: 'center', borderWidth: 1 },
  okTitle: { fontSize: 22, fontWeight: '700', marginTop: 26 },
  okText: { fontSize: 13, lineHeight: 19, textAlign: 'center', marginTop: 6, maxWidth: 260 },
  sumRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 48, borderTopWidth: StyleSheet.hairlineWidth },
  sumLabel: { fontSize: 14 },
  sumValue: { fontSize: 13, fontWeight: '600' },

  errBox: { flexDirection: 'row', gap: 12, alignItems: 'flex-start', padding: 14, borderRadius: 14 },
  errIcon: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  errTitle: { fontSize: 15, fontWeight: '700' },
  errText: { fontSize: 12.5, lineHeight: 18, marginTop: 3 },
  tip: { flexDirection: 'row', gap: 10, alignItems: 'flex-start', marginBottom: 8 },
  tipDot: { width: 6, height: 6, borderRadius: 3, marginTop: 7 },
  tipText: { flex: 1, fontSize: 13, lineHeight: 19 },
});
