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
  primary: '#75CDE0',
  brandSurface: '#1C5062',
  brandText: '#FFFFFF',
  accentText: '#FFFFFF',
  brandSubtext: '#C7EAF0',
  accent: '#49B9C7',
  value: '#E5F4F7',
  background: '#14232D',
  surface: '#182B36',
  card: '#203743',
  mintCard: '#1D4145',
  text: '#B5C8D0',
  textStrong: '#F0F7F9',
  muted: '#9CB2BC',
  mutedText: '#9CB2BC',
  inactive: '#78919D',
  navBg: '#1B303B',
  grid: '#2B424D',
  border: '#34515D',
  buttonBorder: '#45636F',
  divider: '#304954',
  link: '#75D2E2',
  buttonBg: '#187F98',
  softSurface: '#29434F',
  success: '#63D2AC',
  successBg: '#23483F',
  danger: '#FF9298',
  dangerBg: '#4A3038',
  warning: '#F3C16C',
  warningBg: '#4B402C',
  neutralBg: '#29404B',
  neutralText: '#B5C8D0',
  neutralIndicator: '#75CDE0',
  trackBg: '#38535E',
  switchTrack: '#38535E',
  switchThumb: '#F0F7F9',
  badgeGreenBg: '#23483F',
  badgeGreenText: '#82E0BE',
  badgeInfoBg: '#254653',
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
