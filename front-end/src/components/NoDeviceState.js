import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Button from './Button';
import Icon from './Icon';
import { getColors, useTheme } from '../constants/theme';
import { useDevice } from '../services/deviceContext';

export default function NoDeviceState({
  title = 'No device registered',
  description = 'Register your AquaSense device to view readings and manage monitoring features.',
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
  } = useDevice();
  const assignmentConfirmedEmpty = assignmentStatus === 'confirmed' && !activeDevice;
  const displayTitle = assignmentConfirmedEmpty ? title : 'Device access unavailable';
  const displayDescription = assignmentConfirmedEmpty
    ? description
    : assignmentStatus === 'loading'
      ? 'Checking your account for an assigned AquaSense device…'
      : assignmentError || 'Your device assignment could not be verified. Retry when you are back online.';

  return (
    <View style={[styles.container, { backgroundColor: palette.card, borderColor: palette.border }]}>
      <View style={[styles.icon, { backgroundColor: palette.softSurface }]}>
        <Icon name="cpu" size={22} color={palette.neutralText} />
      </View>
      <Text style={[styles.title, { color: palette.textStrong }]}>{displayTitle}</Text>
      <Text style={[styles.description, { color: palette.mutedText }]}>{displayDescription}</Text>
      {assignmentConfirmedEmpty && onRegisterDevice ? (
        <Button
          title="Register Device"
          icon="bluetooth"
          onPress={onRegisterDevice}
          style={styles.button}
        />
      ) : null}
      {!assignmentConfirmedEmpty && assignmentStatus === 'unavailable' ? (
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
    borderWidth: StyleSheet.hairlineWidth,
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
