import React, { useEffect, useState } from 'react';
import { Animated, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Button from '../components/Button';
import { useSafeTopInset } from '../components/Header';
import Icon from '../components/Icon';
import { getColors, useTheme } from '../constants/theme';

export default function WelcomeScreen({ onRegisterDevice, onLogin, onOpenAbout }) {
  const { dark, setThemeMode } = useTheme();
  const topInset = useSafeTopInset();
  const palette = getColors(dark);
  const [logoEntrance] = useState(() => new Animated.Value(0));

  useEffect(() => {
    const animation = Animated.spring(logoEntrance, {
      toValue: 1,
      useNativeDriver: true,
      friction: 7,
      tension: 55,
    });
    animation.start();
    return () => animation.stop();
  }, [logoEntrance]);

  return (
    <ScrollView
      style={[styles.screen, { backgroundColor: palette.background }]}
      contentContainerStyle={styles.content}
    >
      <View style={[styles.hero, { backgroundColor: palette.brandSurface }]}>
        <Pressable
          onPress={() => setThemeMode(dark ? 'light' : 'dark')}
          accessibilityRole="button"
          accessibilityLabel={dark ? 'Switch to light mode' : 'Switch to dark mode'}
          accessibilityHint="Changes the app appearance preference."
          hitSlop={8}
          style={[
            styles.themeToggle,
            {
              top: topInset + 8,
              backgroundColor: dark ? palette.navBg : 'rgba(255,255,255,0.15)',
              borderColor: dark ? palette.border : 'transparent',
            },
          ]}
        >
          <Icon name={dark ? 'sun' : 'moon'} size={20} color={palette.brandText} />
        </Pressable>
        <Animated.View
          accessibilityLabel="AquaSense water drop logo"
          style={[
            styles.logo,
            {
              backgroundColor: dark ? palette.navBg : 'rgba(255,255,255,0.18)',
              borderColor: dark ? palette.border : 'transparent',
              opacity: logoEntrance,
              transform: [
                { scale: logoEntrance.interpolate({ inputRange: [0, 1], outputRange: [0.78, 1] }) },
                { translateY: logoEntrance.interpolate({ inputRange: [0, 1], outputRange: [10, 0] }) },
              ],
            },
          ]}
        >
          <Icon name="droplets" size={38} color={palette.brandText} />
        </Animated.View>
        <Text style={[styles.brand, { color: palette.brandText }]}>AquaSense</Text>
        <Text style={[styles.tagline, { color: palette.brandSubtext }]}>Water Monitoring System</Text>
        <Text style={[styles.description, { color: palette.brandSubtext }]}>
          Monitor turbidity and filtration progress from your personal AquaSense device.
        </Text>
      </View>

      <View style={styles.actions}>
        <Button
          title="Register Device"
          icon="bluetooth"
          onPress={onRegisterDevice}
          height={54}
        />
        <Button
          title="Login"
          icon="user"
          variant="ghost"
          onPress={onLogin}
          height={54}
        />
      </View>
      <Pressable
        onPress={onOpenAbout}
        accessibilityRole="button"
        style={styles.aboutButton}
      >
        <Text style={[styles.about, { color: palette.link }]}>About AquaSense</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { flexGrow: 1, paddingBottom: 28 },
  hero: {
    minHeight: 330,
    paddingTop: 66,
    paddingHorizontal: 26,
    paddingBottom: 34,
    alignItems: 'center',
    justifyContent: 'center',
    borderBottomLeftRadius: 32,
    borderBottomRightRadius: 32,
  },
  themeToggle: {
    position: 'absolute',
    right: 18,
    width: 48,
    height: 48,
    padding: 14,
    borderRadius: 24,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  logo: {
    width: 62,
    height: 62,
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  brand: { fontSize: 30, fontWeight: '700', marginTop: 14 },
  tagline: { fontSize: 15, marginTop: 4 },
  description: {
    fontSize: 13,
    lineHeight: 20,
    textAlign: 'center',
    maxWidth: 310,
    marginTop: 20,
  },
  actions: { paddingHorizontal: 22, gap: 12, marginTop: 30 },
  aboutButton: { alignSelf: 'center', padding: 14, marginTop: 5 },
  about: { fontSize: 13, fontWeight: '600' },
});
