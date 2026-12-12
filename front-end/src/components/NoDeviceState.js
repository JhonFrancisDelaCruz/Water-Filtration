import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Button from './Button';
import Icon from './Icon';
import { getColors, useTheme } from '../constants/theme';
import { useDevice } from '../services/deviceContext';

export default function NoDeviceState() {
  const { dark } = useTheme();
  const palette = getColors(dark);
  const { activeDevice, connectLocalDevice } = useDevice();
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState('');

  if (activeDevice) return null;

  return (
    <View style={[styles.container, { backgroundColor: palette.card, borderColor: palette.border }]}>
      <View style={[styles.icon, { backgroundColor: palette.softSurface }]}>
        <Icon name="wifi" size={22} color={palette.primary} />
      </View>
      <Text style={[styles.title, { color: palette.textStrong }]}>Connect to AquaSense</Text>
      <Text style={[styles.description, { color: palette.mutedText }]}>
        Connect your phone directly to the ESP32. No router or internet is needed.
      </Text>
      <Button
        title={connecting ? 'Connecting…' : 'Connect to ESP32'}
        icon="wifi"
        loading={connecting}
        disabled={connecting}
        onPress={async () => {
          setConnecting(true);
          setError('');
          try { await connectLocalDevice(); }
          catch (connectError) { setError(connectError?.message || 'Could not connect to ESP32.'); }
          finally { setConnecting(false); }
        }}
        style={styles.button}
      />
      {error ? <Text accessibilityRole="alert" style={[styles.description, { color: palette.danger }]}>{error}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { alignItems: 'center', borderWidth: 1, borderRadius: 18, marginHorizontal: 16, marginTop: 24, padding: 22 },
  icon: { width: 48, height: 48, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 17, fontWeight: '700', textAlign: 'center', marginTop: 14 },
  description: { fontSize: 12, lineHeight: 18, textAlign: 'center', marginTop: 7 },
  button: { alignSelf: 'stretch', marginTop: 18 },
});
