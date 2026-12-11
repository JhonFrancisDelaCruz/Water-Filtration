import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useColorScheme } from 'react-native';

export const lightColors = {
  primary: '#176B87',
  brandSurface: '#176B87',
  brandText: '#FFFFFF',
  accentText: '#FFFFFF',
  brandSubtext: '#D9F0F5',
  accent: '#1596A8',
  value: '#173B4A',
  background: '#F2F8FA',
  surface: '#F5FAFC',
  card: '#FFFFFF',
  mintCard: '#E8F7F5',
  text: '#526B78',
  textStrong: '#173B4A',
  muted: '#718894',
  mutedText: '#718894',
  inactive: '#8AA0AA',
  navBg: '#FFFFFF',
  grid: '#E3EEF2',
  border: '#DCE9EE',
  buttonBorder: '#C8DCE4',
  divider: '#E7EFF2',
  link: '#087F9B',
  buttonBg: '#167F9B',
  softSurface: '#EAF4F7',
  success: '#16866B',
  successBg: '#E5F6F0',
  danger: '#C64D55',
  dangerBg: '#FCEBED',
  warning: '#B87922',
  warningBg: '#FFF4DF',
  neutralBg: '#EDF3F5',
  neutralText: '#526B78',
  neutralIndicator: '#167F9B',
  trackBg: '#DCE8EC',
  switchTrack: '#DCE8EC',
  switchThumb: '#FFFFFF',
  badgeGreenBg: '#E3F5EE',
  badgeGreenText: '#167A60',
  badgeInfoBg: '#E5F3F8',
  badgeInfoText: '#176B87',
};

export const darkColors = {
  ...lightColors,
  primary: '#F4F4F0',
  brandSurface: '#181818',
  brandText: '#F4F4F0',
  accentText: '#111111',
  brandSubtext: '#8E8E89',
  accent: '#F4F4F0',
  value: '#F4F4F0',
  background: '#111111',
  surface: '#111111',
  card: '#181818',
  mintCard: '#181818',
  text: '#8E8E89',
  textStrong: '#F4F4F0',
  muted: '#8E8E89',
  mutedText: '#8E8E89',
  inactive: '#8E8E89',
  navBg: '#20201F',
  grid: '#262625',
  border: '#2B2B2A',
  buttonBorder: '#383836',
  divider: '#262625',
  link: '#F4F4F0',
  buttonBg: '#F4F4F0',
  softSurface: '#20201F',
  success: '#F4F4F0',
  successBg: '#20201F',
  danger: '#8E8E89',
  dangerBg: '#20201F',
  warning: '#8E8E89',
  warningBg: '#20201F',
  neutralBg: '#20201F',
  neutralText: '#8E8E89',
  neutralIndicator: '#F4F4F0',
  trackBg: '#2E2E2D',
  switchTrack: '#2E2E2D',
  switchThumb: '#111111',
  badgeGreenBg: '#20201F',
  badgeGreenText: '#F4F4F0',
  badgeInfoBg: '#20201F',
  badgeInfoText: '#8E8E89',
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
  const [themeMode, setThemeModeState] = useState('system');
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
