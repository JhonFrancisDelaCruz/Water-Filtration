import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Button from './Button';
import Icon from './Icon';
import { getColors, useTheme } from '../constants/theme';
import { useDevice } from '../services/deviceContext';

export default function NoDeviceState({
  title = 'Connect to AquaSense',
  description = 'Connect your phone directly to the ESP32.',
  onRegisterDevice,
}) {
  const { dark } = useTheme();
  const palette = getColors(dark);
  const {
    activeDevice,
    assignmentStatus,
    error: assignmentError,
    loading,
    loadDevices,
    connectLocalDevice,
  } = useDevice();
  const [connecting, setConnecting] = useState(false);
  const [connectError, setConnectError] = useState('');
  const assignmentConfirmedEmpty = !activeDevice;
  const displayTitle = assignmentConfirmedEmpty ? 'Connect to AquaSense' : 'Device unavailable';
  const displayDescription = assignmentConfirmedEmpty
    ? 'Connect your phone directly to the ESP32. No router, account, or internet is needed.'
    : assignmentError || 'Reconnect to your AquaSense device.';

  return (
    <View style={[styles.container, { backgroundColor: palette.card, borderColor: palette.border }]}>
      <View style={[styles.icon, { backgroundColor: palette.softSurface }]}>
        <Icon name="cpu" size={22} color={palette.neutralText} />
      </View>
      <Text style={[styles.title, { color: palette.textStrong }]}>{displayTitle}</Text>
      <Text style={[styles.description, { color: palette.mutedText }]}>{displayDescription}</Text>
      {assignmentConfirmedEmpty ? (
        <Button
          title={connecting ? 'Connecting…' : 'Connect to ESP32'}
          icon="wifi"
          loading={connecting}
          disabled={connecting}
          onPress={async () => {
            setConnecting(true);
            setConnectError('');
            try { await connectLocalDevice(); }
            catch (error) { setConnectError(error?.message || 'Could not connect to ESP32.'); }
            finally { setConnecting(false); }
          }}
          style={styles.button}
        />
      ) : null}
      {connectError ? <Text style={[styles.description, { color: palette.danger }]}>{connectError}</Text> : null}
      {!assignmentConfirmedEmpty && assignmentStatus === 'unavailable' && !activeDevice ? (
        <Button
          title={loading ? 'Checking device access…' : 'Retry device check'}
          variant="ghost"
          loading={loading}
          disabled={loading}
          onPress={() => { void loadDevices(); }}
          style={styles.button}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 18,
    marginHorizontal: 16,
    marginTop: 24,
    padding: 22,
  },
  icon: { width: 48, height: 48, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 17, fontWeight: '700', textAlign: 'center', marginTop: 14 },
  description: { fontSize: 13, lineHeight: 19, textAlign: 'center', marginTop: 7 },
  button: { alignSelf: 'stretch', marginTop: 18 },
});
