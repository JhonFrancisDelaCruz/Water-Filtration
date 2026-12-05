import { useEffect, useState } from 'react';
import { StatusBar } from 'expo-status-bar';
import { BackHandler, StyleSheet, View } from 'react-native';

import BottomNav from '../components/BottomNav';
import HistoryScreen from '../screens/HistoryScreen';
import HomeScreen from '../screens/HomeScreen';
import AlertsScreen from '../screens/AlertsScreen';
import MonitorScreen from '../screens/MonitorScreen';
import SettingsScreen from '../screens/SettingsScreen';
import WifiConfigScreen from '../screens/WifiConfigScreen';
import AuthScreen from '../screens/AuthScreen';
import AboutScreen from '../screens/AboutScreen';
import { getColors, ThemeContext } from '../constants/theme';
import { AquasenseProvider } from '../services/useAquasense';
import { MqttProvider } from '../services/useMqtt';
import { AuthProvider, useAuth } from '../services/auth';

export default function Index() {
  return (
    <AuthProvider>
      <ApplicationShell />
    </AuthProvider>
  );
}

function ApplicationShell() {
  const auth = useAuth();
  const { passwordRecovery, signOut, setAuthError } = auth;
  type Tab = 'home' | 'monitor' | 'history' | 'alerts' | 'settings';
  const [tab, setTab] = useState<Tab>('home');
  const [wifiOpen, setWifiOpen] = useState(false);
  const [adminSignInOpen, setAdminSignInOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [dark, setDark] = useState(false);
  const colors = getColors(dark);

  const showAdminSignIn = adminSignInOpen || passwordRecovery;
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (wifiOpen) {
        setWifiOpen(false);
        return true;
      }
      if (showAdminSignIn) {
        setAdminSignInOpen(false);
        if (passwordRecovery) {
          void signOut().catch((error) => {
            setAuthError(error?.message || 'Recovery session could not be cleared.');
          });
        }
        return true;
      }
      if (aboutOpen) {
        setAboutOpen(false);
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [wifiOpen, showAdminSignIn, passwordRecovery, signOut, setAuthError, aboutOpen]);

  return (
    <ThemeContext.Provider value={{ dark, setDark }}>
      <AquasenseProvider>
        <MqttProvider>
          <View style={[styles.root, { backgroundColor: colors.background }]}>
            <StatusBar style={dark ? 'light' : 'dark'} />

            {aboutOpen ? (
              <View style={StyleSheet.absoluteFill}>
                <AboutScreen onBack={() => setAboutOpen(false)} />
              </View>
            ) : showAdminSignIn ? (
              <View style={StyleSheet.absoluteFill}>
                <AuthScreen
                  authError={auth.authError}
                  passwordRecovery={passwordRecovery}
                  onSignIn={auth.signIn}
                  onResetPassword={auth.resetPassword}
                  onUpdatePassword={async (password: string) => {
                    await auth.updatePassword(password);
                    setAdminSignInOpen(true);
                  }}
                  onBackToViewer={() => {
                    setAdminSignInOpen(false);
                    if (passwordRecovery) {
                      void signOut().catch((error) => {
                        setAuthError(error?.message || 'Recovery session could not be cleared.');
                      });
                    }
                  }}
                  onAuthorized={() => {
                    setAdminSignInOpen(false);
                    setTab('home');
                  }}
                />
              </View>
            ) : wifiOpen && auth.isAdmin ? (
              <View style={StyleSheet.absoluteFill}>
                <WifiConfigScreen onBack={() => setWifiOpen(false)} />
              </View>
            ) : (
              <>
                {tab === 'home' && <HomeScreen />}
                {tab === 'monitor' && <MonitorScreen />}
                {tab === 'history' && <HistoryScreen />}
                {tab === 'settings' && (
                  <SettingsScreen
                    onOpenWifi={() => setWifiOpen(true)}
                    onOpenAbout={() => setAboutOpen(true)}
                    onOpenAdminSignIn={() => setAdminSignInOpen(true)}
                    onSignOut={async () => {
                      await auth.signOut();
                      setWifiOpen(false);
                    }}
                  />
                )}
                {tab === 'alerts' && <AlertsScreen />}
                <BottomNav active={tab} onChange={setTab} />
              </>
            )}
          </View>
        </MqttProvider>
      </AquasenseProvider>
    </ThemeContext.Provider>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
});
