import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useColorScheme } from 'react-native';

// Light mode uses a clean, high-contrast surface system. Keep it independent
// from dark mode so changing Appearance actually changes the whole interface.
export const lightColors = {
  primary: '#0F9488',
  brandSurface: '#CCFBF1',
  brandText: '#115E59',
  accentText: '#FFFFFF',
  brandSubtext: '#527078',
  accent: '#14B8A6',
  value: '#102A35',
  background: '#F3F8F8',
  surface: '#FFFFFF',
  card: '#FFFFFF',
  mintCard: '#E8F7F4',
  text: '#526873',
  textStrong: '#102A35',
  muted: '#71858D',
  mutedText: '#71858D',
  inactive: '#9AAEB4',
  navBg: '#FFFFFF',
  grid: '#E3ECEC',
  border: '#DCE8E8',
  buttonBorder: '#B9D2D0',
  divider: '#E3ECEC',
  link: '#0F9488',
  buttonBg: '#0F9488',
  softSurface: '#EAF6F5',
  success: '#15803D',
  successBg: '#DCFCE7',
  danger: '#DC2626',
  dangerBg: '#FEE2E2',
  warning: '#C26716',
  warningBg: '#FFF1D6',
  neutralBg: '#EEF3F4',
  neutralText: '#526873',
  neutralIndicator: '#0F9488',
  trackBg: '#DCE8E8',
  switchTrack: '#B9CDCD',
  switchThumb: '#FFFFFF',
  badgeGreenBg: '#DCFCE7',
  badgeGreenText: '#166534',
  badgeInfoBg: '#CCFBF1',
  badgeInfoText: '#0F766E',
};

export const darkColors = {
  primary: '#2DD4BF',
  brandSurface: '#123B40',
  brandText: '#CCFBF1',
  accentText: '#062A2B',
  brandSubtext: '#A2C2C4',
  accent: '#5EEAD4',
  value: '#F0FDFA',
  background: '#081B22',
  surface: '#102831',
  card: '#12313A',
  mintCard: '#123B40',
  text: '#B2C8CB',
  textStrong: '#F0FDFA',
  muted: '#88A5AA',
  mutedText: '#88A5AA',
  inactive: '#607D83',
  navBg: '#0B222A',
  grid: '#25434A',
  border: '#25434A',
  buttonBorder: '#36565D',
  divider: '#25434A',
  link: '#5EEAD4',
  buttonBg: '#2DD4BF',
  softSurface: '#16363D',
  success: '#4ADE80',
  successBg: '#153A30',
  danger: '#F87171',
  dangerBg: '#402326',
  warning: '#FDBA74',
  warningBg: '#40301F',
  neutralBg: '#18343B',
  neutralText: '#B2C8CB',
  neutralIndicator: '#2DD4BF',
  trackBg: '#29464D',
  switchTrack: '#456168',
  switchThumb: '#F0FDFA',
  badgeGreenBg: '#153A30',
  badgeGreenText: '#86EFAC',
  badgeInfoBg: '#123B40',
  badgeInfoText: '#99F6E4',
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
