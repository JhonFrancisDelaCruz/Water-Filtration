import React from 'react';
import { View, Text, StatusBar, Platform, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { getColors, useTheme } from '../constants/theme';

export const TOP = Platform.OS === 'android' ? StatusBar.currentHeight || 24 : 54;

export function useSafeTopInset() {
  const insets = useSafeAreaInsets();
  return Math.max(TOP, insets.top);
}

// Rounded brand header. Place it first in a ScrollView so its background extends behind the first card.
export default function Header({ subtitle }) {
  const topInset = useSafeTopInset();
  const { dark } = useTheme();
  const palette = getColors(dark);

  return (
    <>
      <View style={[styles.bg, {
        height: Math.max(205, topInset + 145),
        backgroundColor: palette.brandSurface,
        borderBottomLeftRadius: dark ? 24 : 44,
        borderBottomRightRadius: dark ? 24 : 44,
      }]} />
      <View style={[styles.text, { paddingTop: topInset + 4, height: Math.max(143, topInset + 100) }]}>
        <Text style={[styles.title, { color: palette.brandText }]}>AQUASENSE</Text>
        <Text style={[styles.subtitle, { color: palette.brandSubtext }]}>{subtitle}</Text>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  bg: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 205,
    borderBottomLeftRadius: 44,
    borderBottomRightRadius: 44,
  },
  text: { paddingHorizontal: 12, height: 143 },
  title: { marginTop: 36, fontSize: 30, fontWeight: '700', letterSpacing: 0.3 },
  subtitle: { fontSize: 14, marginTop: 2 },
});
