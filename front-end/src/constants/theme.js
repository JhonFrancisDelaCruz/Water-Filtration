import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useColorScheme } from 'react-native';

// Light mode uses a clean, high-contrast surface system. Keep it independent
// from dark mode so changing Appearance actually changes the whole interface.
export const lightColors = {
  primary: '#2563EB',
  brandSurface: '#EFF6FF',
  brandText: '#1E3A8A',
  accentText: '#FFFFFF',
  brandSubtext: '#64748B',
  accent: '#2563EB',
  value: '#0F172A',
  background: '#F4F7FB',
  surface: '#FFFFFF',
  card: '#FFFFFF',
  mintCard: '#F0FDF4',
  text: '#475569',
  textStrong: '#0F172A',
  muted: '#64748B',
  mutedText: '#64748B',
  inactive: '#94A3B8',
  navBg: '#FFFFFF',
  grid: '#E2E8F0',
  border: '#E2E8F0',
  buttonBorder: '#CBD5E1',
  divider: '#E2E8F0',
  link: '#2563EB',
  buttonBg: '#2563EB',
  softSurface: '#EFF6FF',
  success: '#16A34A',
  successBg: '#DCFCE7',
  danger: '#DC2626',
  dangerBg: '#FEE2E2',
  warning: '#EA580C',
  warningBg: '#FFEDD5',
  neutralBg: '#F1F5F9',
  neutralText: '#475569',
  neutralIndicator: '#2563EB',
  trackBg: '#E2E8F0',
  switchTrack: '#CBD5E1',
  switchThumb: '#FFFFFF',
  badgeGreenBg: '#DCFCE7',
  badgeGreenText: '#166534',
  badgeInfoBg: '#DBEAFE',
  badgeInfoText: '#1D4ED8',
};

export const darkColors = {
  primary: '#3B82F6',
  brandSurface: '#1C1C1E',
  brandText: '#FFFFFF',
  accentText: '#FFFFFF',
  brandSubtext: '#A1A1AA',
  accent: '#3B82F6',
  value: '#FFFFFF',
  background: '#121212',
  surface: '#121212',
  card: '#1C1C1E',
  mintCard: '#1C1C1E',
  text: '#A1A1AA',
  textStrong: '#FFFFFF',
  muted: '#A1A1AA',
  mutedText: '#A1A1AA',
  inactive: '#71717A',
  navBg: '#121212',
  grid: '#2C2C2E',
  border: '#2C2C2E',
  buttonBorder: '#2C2C2E',
  divider: '#2C2C2E',
  link: '#60A5FA',
  buttonBg: '#3B82F6',
  softSurface: '#252529',
  success: '#22C55E',
  successBg: '#14291B',
  danger: '#EF4444',
  dangerBg: '#301719',
  warning: '#F97316',
  warningBg: '#2E1D12',
  neutralBg: '#1C1C1E',
  neutralText: '#A1A1AA',
  neutralIndicator: '#3B82F6',
  trackBg: '#2C2C2E',
  switchTrack: '#3F3F46',
  switchThumb: '#FFFFFF',
  badgeGreenBg: '#14291B',
  badgeGreenText: '#22C55E',
  badgeInfoBg: '#14233A',
  badgeInfoText: '#60A5FA',
};

export const colors = lightColors;

export function getColors(dark) {
  return dark ? darkColors : lightColors;
}

/** @type {import('react').Context<{
 * dark: boolean,
 * themeMode: 'light'|'dark'|'system',
 * themeError: string,
 * setThemeMode: (mode: 'light'|'dark'|'system') => void
 * }>} */
export const ThemeContext = createContext({
  dark: false,
  themeMode: 'system',
  themeError: '',
  setThemeMode: (mode) => { void mode; },
});
export const useTheme = () => useContext(ThemeContext);

const THEME_STORAGE_KEY = 'aquasense.theme';
const THEME_MODES = ['light', 'dark', 'system'];

export function ThemeProvider({ children }) {
  const systemScheme = useColorScheme();
  const [themeMode, setThemeModeState] = useState('dark');
  const [themeError, setThemeError] = useState('');
  const userChoiceMade = useRef(false);

  useEffect(() => {
    let active = true;
    void AsyncStorage.getItem(THEME_STORAGE_KEY)
      .then((saved) => {
        if (active && !userChoiceMade.current && THEME_MODES.includes(saved)) {
          setThemeModeState(saved);
        }
      })
      .catch(() => {
        if (active) {
          setThemeError('Saved appearance could not be loaded. Following the system setting.');
        }
      });
    return () => { active = false; };
  }, []);

  const setThemeMode = useCallback((mode) => {
    if (!THEME_MODES.includes(mode)) {
      throw new Error('Choose Light, Dark, or System Default appearance.');
    }
    userChoiceMade.current = true;
    setThemeModeState(mode);
    setThemeError('');
    void AsyncStorage.setItem(THEME_STORAGE_KEY, mode).catch(() => {
      setThemeError('Appearance could not be saved and may reset after restart.');
    });
  }, []);

  const dark = themeMode === 'dark' || (themeMode === 'system' && systemScheme === 'dark');
  const value = useMemo(
    () => ({ dark, themeMode, themeError, setThemeMode }),
    [dark, themeMode, themeError, setThemeMode],
  );
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export const shadow = {
  shadowColor: '#000',
  shadowOffset: { width: 0, height: 0 },
  shadowOpacity: 0,
  shadowRadius: 0,
  elevation: 0,
};
