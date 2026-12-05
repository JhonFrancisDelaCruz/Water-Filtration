import React from 'react';
import { View, Text, StatusBar, Platform, StyleSheet } from 'react-native';
import Icon from './Icon';
import { colors } from '../constants/theme';

export const TOP = Platform.OS === 'android' ? StatusBar.currentHeight || 24 : 54;

// Blue rounded header. Place it as the first child of a ScrollView;
// the blue background is absolutely positioned so it extends behind the first card.
export default function Header({ subtitle, accessMode = 'Viewer' }) {
  return (
    <>
      <View style={styles.bg} />
      <View style={[styles.text, { paddingTop: TOP }]}>
        <View style={styles.topRight}>
          <Icon name="bell" size={20} color="#fff" strokeWidth={2.2} />
          <View style={styles.modeBadge}>
            <Text style={styles.modeText}>{accessMode}</Text>
          </View>
        </View>
        <Text style={styles.title}>AQUASENSE</Text>
        <Text style={styles.subtitle}>{subtitle}</Text>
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
    backgroundColor: colors.primary,
    borderBottomLeftRadius: 44,
    borderBottomRightRadius: 44,
  },
  text: { paddingHorizontal: 12, height: 143 },
  topRight: { position: 'absolute', right: 16, top: TOP - 4, alignItems: 'flex-end', gap: 7 },
  modeBadge: { backgroundColor: 'rgba(255,255,255,0.2)', paddingHorizontal: 9, paddingVertical: 4, borderRadius: 10 },
  modeText: { color: '#fff', fontSize: 10, fontWeight: '700' },
  title: { marginTop: 36, color: '#fff', fontSize: 30, fontWeight: '700' },
  subtitle: { color: '#fff', fontSize: 14, marginTop: 2 },
});
