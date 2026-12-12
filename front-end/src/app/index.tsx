import { useState } from 'react';
import { StatusBar } from 'expo-status-bar';
import { NavigationBar } from 'expo-navigation-bar';
import { Platform, StyleSheet, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import BottomNav from '../components/BottomNav';
import { ThemedDialogProvider } from '../components/ThemedDialog';
import HistoryScreen from '../screens/HistoryScreen';
import HomeScreen from '../screens/HomeScreen';
import AlertsScreen from '../screens/AlertsScreen';
import MonitorScreen from '../screens/MonitorScreen';
import SettingsScreen from '../screens/SettingsScreen';
import AboutScreen from '../screens/AboutScreen';
import StartupScreen from '../screens/StartupScreen';
import { getColors, ThemeProvider, useTheme } from '../constants/theme';
import { AquasenseProvider } from '../services/useAquasense';
import { MqttProvider } from '../services/useMqtt';
import { AuthProvider } from '../services/auth';
import { DeviceProvider } from '../services/deviceContext';

type Tab = 'home' | 'monitor' | 'history' | 'alerts' | 'settings';

export default function Index() {
  return (
    <SafeAreaProvider>
      <AuthProvider>
        <DeviceProvider>
          <ThemeProvider>
            <ThemedDialogProvider>
              <AquasenseProvider>
                <MqttProvider>
                  <ApplicationShell />
                </MqttProvider>
              </AquasenseProvider>
            </ThemedDialogProvider>
          </ThemeProvider>
        </DeviceProvider>
      </AuthProvider>
    </SafeAreaProvider>
  );
}

function ApplicationShell() {
  const [tab, setTab] = useState<Tab>('monitor');
  const [startupComplete, setStartupComplete] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [calibrationRequest, setCalibrationRequest] = useState(0);
  const { dark, themeMode } = useTheme();
  const colors = getColors(dark);

  const openCalibrationSettings = () => {
    setCalibrationRequest((current) => current + 1);
    setTab('settings');
  };

  return (
    <View style={[styles.root, { backgroundColor: colors.background }]}>
      <StatusBar style={!dark ? 'dark' : 'light'} />
      {Platform.OS === 'android' ? (
        <NavigationBar style={themeMode === 'system' ? 'auto' : dark ? 'dark' : 'light'} />
      ) : null}

      {startupComplete ? (
        <>
          {aboutOpen ? (
            <View style={StyleSheet.absoluteFill}>
              <AboutScreen onBack={() => setAboutOpen(false)} />
            </View>
          ) : (
            <>
              {tab === 'home' && <HomeScreen onOpenCalibration={openCalibrationSettings} />}
              {tab === 'monitor' && <MonitorScreen onOpenCalibration={openCalibrationSettings} />}
              {tab === 'history' && <HistoryScreen />}
              {tab === 'alerts' && <AlertsScreen />}
              {tab === 'settings' && (
                <SettingsScreen
                  onOpenAbout={() => setAboutOpen(true)}
                  openCalibrationRequest={calibrationRequest}
                />
              )}
              <BottomNav active={tab} onChange={setTab} />
            </>
          )}
        </>
      ) : (
        <View style={StyleSheet.absoluteFill}>
          <StartupScreen onComplete={() => setStartupComplete(true)} />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
});
