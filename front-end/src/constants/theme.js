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
  primary: '#75CDE0',
  brandSurface: '#181818',
  brandText: '#F4F4F0',
  accentText: '#111111',
  brandSubtext: '#8E8E89',
  accent: '#49B9C7',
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
  link: '#75CDE0',
  buttonBg: '#F4F4F0',
  softSurface: '#20201F',
  success: '#63D2AC',
  successBg: '#203B35',
  danger: '#FF9298',
  dangerBg: '#422D32',
  warning: '#F3C16C',
  warningBg: '#423927',
  neutralBg: '#20201F',
  neutralText: '#8E8E89',
  neutralIndicator: '#F4F4F0',
  trackBg: '#2E2E2D',
  switchTrack: '#2E2E2D',
  switchThumb: '#111111',
  badgeGreenBg: '#203B35',
  badgeGreenText: '#82E0BE',
  badgeInfoBg: '#203744',
  badgeInfoText: '#9ADCE8',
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
