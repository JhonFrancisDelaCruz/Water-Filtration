import { useEffect, useState } from 'react';
import { StatusBar } from 'expo-status-bar';
import { BackHandler, StyleSheet, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

import BottomNav from '../components/BottomNav';
import HistoryScreen from '../screens/HistoryScreen';
import HomeScreen from '../screens/HomeScreen';
import AlertsScreen from '../screens/AlertsScreen';
import MonitorScreen from '../screens/MonitorScreen';
import SettingsScreen from '../screens/SettingsScreen';
import WifiConfigScreen from '../screens/WifiConfigScreen';
import WelcomeScreen from '../screens/WelcomeScreen';
import AboutScreen from '../screens/AboutScreen';
import { getColors, ThemeContext } from '../constants/theme';
import { AquasenseProvider } from '../services/useAquasense';
import { MqttProvider } from '../services/useMqtt';

export default function Index() {
  type Tab = 'home' | 'monitor' | 'history' | 'alerts' | 'settings';
  const [tab, setTab] = useState<Tab>('monitor');
  const [wifiOpen, setWifiOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [onboardingReady, setOnboardingReady] = useState(false);
  const [onboardingComplete, setOnboardingComplete] = useState(false);
  const [dark, setDark] = useState(false);
  const colors = getColors(dark);

  useEffect(() => {
    let active = true;
    AsyncStorage.getItem('aquasense.onboarding.complete')
      .then((value) => {
        if (active) setOnboardingComplete(value === 'true');
      })
      .catch(() => {
        if (active) setOnboardingComplete(false);
      })
      .finally(() => {
        if (active) setOnboardingReady(true);
      });
    return () => { active = false; };
  }, []);

  // Android hardware back button closes the Wi-Fi page first.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (wifiOpen) {
        setWifiOpen(false);
        return true;
      }
      if (aboutOpen) {
        setAboutOpen(false);
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [wifiOpen, aboutOpen]);

  const finishOnboarding = async () => {
    setOnboardingComplete(true);
    setTab('monitor');
    try {
      await AsyncStorage.setItem('aquasense.onboarding.complete', 'true');
    } catch {
      // Keep the app usable if local storage is temporarily unavailable.
    }
  };

  return (
    <ThemeContext.Provider value={{ dark, setDark }}>
    <AquasenseProvider>
    <MqttProvider>
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <StatusBar style={dark ? 'light' : 'dark'} />

      {!onboardingReady ? null : aboutOpen ? (
        <View style={StyleSheet.absoluteFill}>
          <AboutScreen onBack={() => setAboutOpen(false)} />
        </View>
      ) : !onboardingComplete ? (
        <WelcomeScreen onGetStarted={finishOnboarding} onOpenAbout={() => setAboutOpen(true)} />
      ) : null}

      {onboardingReady && onboardingComplete && !aboutOpen && tab === 'home' && <HomeScreen />}
      {onboardingReady && onboardingComplete && !aboutOpen && tab === 'monitor' && <MonitorScreen />}
      {onboardingReady && onboardingComplete && !aboutOpen && tab === 'history' && <HistoryScreen />}
      {onboardingReady && onboardingComplete && !aboutOpen && tab === 'settings' && <SettingsScreen onOpenWifi={() => setWifiOpen(true)} onOpenAbout={() => setAboutOpen(true)} />}
      {onboardingReady && onboardingComplete && !aboutOpen && tab === 'alerts' && <AlertsScreen />}

      {wifiOpen ? (
        <View style={StyleSheet.absoluteFill}>
          <StatusBar style={dark ? 'light' : 'dark'} />
          <WifiConfigScreen onBack={() => setWifiOpen(false)} />
        </View>
      ) : onboardingReady && onboardingComplete && !aboutOpen ? (
        <BottomNav active={tab} onChange={setTab} />
      ) : null}
    </View>
    </MqttProvider>
    </AquasenseProvider>
    </ThemeContext.Provider>
  );
}
