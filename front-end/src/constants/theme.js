import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useColorScheme } from 'react-native';

export const lightColors = {
  primary: '#256D85',
  brandSurface: '#18181B',
  brandText: '#F7F7F5',
  accentText: '#F7F7F5',
  brandSubtext: '#E5E5E2',
  accent: '#2A899B',
  value: '#18181B',
  background: '#F7F7F5',
  surface: '#F7F7F5',
  card: '#FFFFFF',
  mintCard: '#FFFFFF',
  text: '#71717A',
  textStrong: '#18181B',
  muted: '#71717A',
  mutedText: '#71717A',
  inactive: '#71717A',
  navBg: '#F7F7F5',
  grid: '#EFEFED',
  border: '#E5E5E2',
  buttonBorder: '#D4D4D0',
  divider: '#EFEFED',
  link: '#256D85',
  buttonBg: '#18181B',
  softSurface: '#F7F7F5',
  success: '#23866A',
  successBg: '#EAF5EF',
  danger: '#B94B52',
  dangerBg: '#F9ECEC',
  warning: '#A66B1F',
  warningBg: '#FBF3E5',
  neutralBg: '#F7F7F5',
  neutralText: '#71717A',
  neutralIndicator: '#18181B',
  trackBg: '#E4E4E7',
  switchTrack: '#E4E4E7',
  switchThumb: '#F7F7F5',
  badgeGreenBg: '#EAF5EF',
  badgeGreenText: '#23866A',
  badgeInfoBg: '#EAF2F6',
  badgeInfoText: '#256D85',
};

export const darkColors = {
  ...lightColors,
  primary: '#06B6D4',
  brandSurface: '#131F2E',
  brandText: '#F8FAFC',
  accentText: '#0B131E',
  brandSubtext: '#94A3B8',
  accent: '#06B6D4',
  value: '#F8FAFC',
  background: '#0d121a',
  surface: '#0d121a',
  card: '#131F2E',
  mintCard: '#131F2E',
  text: '#94A3B8',
  textStrong: '#F8FAFC',
  muted: '#94A3B8',
  mutedText: '#94A3B8',
  inactive: '#64748B',
  navBg: '#0d121a',
  grid: '#1E2F42',
  border: '#1E2F42',
  buttonBorder: '#294057',
  divider: '#1E2F42',
  link: '#06B6D4',
  buttonBg: '#06B6D4',
  softSurface: '#172638',
  success: '#10B981',
  successBg: '#103B35',
  danger: '#EF4444',
  dangerBg: '#3D2029',
  warning: '#F59E0B',
  warningBg: '#3B3020',
  neutralBg: '#172638',
  neutralText: '#94A3B8',
  neutralIndicator: '#06B6D4',
  trackBg: '#1E2F42',
  switchTrack: '#294057',
  switchThumb: '#F8FAFC',
  badgeGreenBg: '#103B35',
  badgeGreenText: '#10B981',
  badgeInfoBg: '#123748',
  badgeInfoText: '#67E8F9',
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
