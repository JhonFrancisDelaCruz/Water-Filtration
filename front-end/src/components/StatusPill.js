import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { getColors, useTheme } from '../constants/theme';

export default function StatusPill({ text, tone = 'green', dot = true }) {
  const { dark } = useTheme();
  const colors = getColors(dark);
  const emphasized = tone === 'green';
  const t = {
    bg: colors.softSurface,
    fg: emphasized ? colors.textStrong : colors.mutedText,
    dot: emphasized ? colors.textStrong : colors.mutedText,
  };
  return (
    <View style={[styles.pill, { backgroundColor: t.bg, borderColor: colors.border }]}>
      {dot ? <View style={[styles.dot, { backgroundColor: t.dot }]} /> : null}
      <Text style={[styles.text, { color: t.fg }]}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  pill: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 20, borderWidth: 1 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  text: { fontSize: 12, fontWeight: '600' },
});
