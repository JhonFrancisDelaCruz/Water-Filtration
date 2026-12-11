import { useEffect, useRef, useState } from 'react';
import { StatusBar } from 'expo-status-bar';
import { NavigationBar } from 'expo-navigation-bar';
import { BackHandler, Platform, StyleSheet, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import BottomNav from '../components/BottomNav';
import { ThemedDialogProvider } from '../components/ThemedDialog';
import HistoryScreen from '../screens/HistoryScreen';
import HomeScreen from '../screens/HomeScreen';
import AlertsScreen from '../screens/AlertsScreen';
import MonitorScreen from '../screens/MonitorScreen';
import SettingsScreen from '../screens/SettingsScreen';
import WifiConfigScreen from '../screens/WifiConfigScreen';
import AuthScreen from '../screens/AuthScreen';
import AboutScreen from '../screens/AboutScreen';
import WelcomeScreen from '../screens/WelcomeScreen';
import DeviceOnboardingScreen from '../screens/DeviceOnboardingScreen';
import StartupScreen from '../screens/StartupScreen';
import { getColors, ThemeProvider, useTheme } from '../constants/theme';
import { AquasenseProvider } from '../services/useAquasense';
import { MqttProvider } from '../services/useMqtt';
import { AuthProvider, useAuth } from '../services/auth';
import { DeviceProvider, useDevice } from '../services/deviceContext';

export default function Index() {
  return (
    <SafeAreaProvider>
      <AuthProvider>
        <DeviceProvider>
          <ThemeProvider>
            <ThemedDialogProvider>
              <ApplicationShell />
            </ThemedDialogProvider>
          </ThemeProvider>
        </DeviceProvider>
      </AuthProvider>
    </SafeAreaProvider>
  );
}

function ApplicationShell() {
  const auth = useAuth();
  const device = useDevice();
  const {
    activeDevice,
    isOwner,
    loadedUserId,
  } = device;
  const { passwordRecovery, setAuthError, user, signOut } = auth;
  type Tab = 'home' | 'monitor' | 'history' | 'alerts' | 'settings';
  const [tab, setTab] = useState<Tab>('monitor');
  const [startupComplete, setStartupComplete] = useState(false);
  const [welcomeOpen, setWelcomeOpen] = useState(true);
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [wifiOpen, setWifiOpen] = useState(false);
  const [authOpen, setAuthOpen] = useState(false);
  const [authInitialMode, setAuthInitialMode] = useState('signIn');
  const [authInitialEmail, setAuthInitialEmail] = useState('');
  const [authRecoveryStep, setAuthRecoveryStep] = useState('none');
  const [aboutOpen, setAboutOpen] = useState(false);
  const [calibrationRequest, setCalibrationRequest] = useState(0);
  const [continueToDeviceRegistration, setContinueToDeviceRegistration] = useState(false);
  const [signOutPending, setSignOutPending] = useState(false);
  const signOutPendingRef = useRef(false);
  const { dark, themeMode } = useTheme();
  const colors = getColors(dark);

  const renderAuthScreen = () => (
    <View style={StyleSheet.absoluteFill}>
      <AuthScreen
        authError={auth.authError}
        currentUser={auth.user ?? undefined}
        initialMode={authInitialMode}
        initialEmail={authInitialEmail}
        initialRecoveryStep={authRecoveryStep}
        passwordRecovery={passwordRecovery}
        onSignUp={auth.signUp}
        onSignIn={auth.signIn}
        onResetPassword={auth.resetPassword}
        onVerifyRecoveryCode={auth.verifyRecoveryCode}
        onSignOut={finishSignOut}
        onUpdatePassword={async (password: string) => {
          await auth.updatePassword(password);
          setAuthInitialMode('signIn');
          setAuthOpen(true);
        }}
        onBack={() => {
          setAuthOpen(false);
          setContinueToDeviceRegistration(false);
          if (passwordRecovery) {
            void auth.signOut().catch((error) => {
              setAuthError(error?.message || 'Recovery session could not be cleared.');
            });
          } else {
            setWelcomeOpen(!auth.user);
          }
        }}
        onAuthorized={() => {
          setAuthOpen(false);
          setWelcomeOpen(false);
          if (continueToDeviceRegistration) {
            setOnboardingOpen(true);
            setContinueToDeviceRegistration(false);
          }
          setTab('monitor');
        }}
        onAccountCreated={(result: { session?: object | null }) => {
          if (result?.session) {
            setAuthOpen(false);
            setWelcomeOpen(false);
            if (continueToDeviceRegistration) {
              setOnboardingOpen(true);
              setContinueToDeviceRegistration(false);
            }
            setTab('monitor');
          }
        }}
      />
    </View>
  );

  async function finishSignOut() {
    await auth.signOut();
    setTab('home');
    setWifiOpen(false);
    setWelcomeOpen(true);
    setOnboardingOpen(false);
    setAboutOpen(false);
    setAuthOpen(false);
    setContinueToDeviceRegistration(false);
    try {
      await device.clearActiveDevice();
    } catch (error) {
      setAuthError(
        `Signed out, but the saved device selection could not be cleared: ${error instanceof Error ? error.message : 'storage error'}`,
      );
    }
  }

  const signOutFromSettings = async () => {
    if (signOutPendingRef.current) return;
    signOutPendingRef.current = true;
    setSignOutPending(true);
    try {
      await finishSignOut();
    } catch (error) {
      signOutPendingRef.current = false;
      setSignOutPending(false);
      throw error;
    }
    signOutPendingRef.current = false;
    setSignOutPending(false);
  };

  const renderSettingsScreen = () => (
    <SettingsScreen
      onOpenWifi={() => setWifiOpen(true)}
      onOpenAbout={() => setAboutOpen(true)}
      onOpenOnboarding={openDeviceRegistration}
      openCalibrationRequest={calibrationRequest}
      onOpenLogin={() => {
        setContinueToDeviceRegistration(false);
        setAuthInitialMode('signIn');
        setAuthInitialEmail('');
        setAuthRecoveryStep('none');
        setAuthOpen(true);
      }}
      onOpenPasswordRecovery={() => {
        setAuthInitialMode('signIn');
        setAuthInitialEmail(auth.user?.email || '');
        setAuthRecoveryStep('email');
        setAuthOpen(true);
      }}
      onSignOut={signOutFromSettings}
      signOutPending={signOutPending}
    />
  );

  function openDeviceRegistration() {
    if (!auth.user) {
      setContinueToDeviceRegistration(true);
      setAuthInitialMode('signUp');
      setAuthInitialEmail('');
      setAuthRecoveryStep('none');
      setAuthOpen(true);
      setWelcomeOpen(false);
      setTab('monitor');
      return;
    }

    if (device.assignmentStatus !== 'confirmed' || device.activeDevice || device.loading) {
      return;
    }
    setContinueToDeviceRegistration(true);
    setOnboardingOpen(true);
    setWelcomeOpen(false);
    setTab('monitor');
  }

  function openCalibrationSettings() {
    setCalibrationRequest((current) => current + 1);
    setTab('settings');
  }

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (onboardingOpen) {
        setOnboardingOpen(false);
        setContinueToDeviceRegistration(false);
        setWelcomeOpen(!user);
        return true;
      }
      if (authOpen || passwordRecovery) {
        setAuthOpen(false);
        setContinueToDeviceRegistration(false);
        if (passwordRecovery) {
          void signOut().catch((error) => {
            setAuthError(error?.message || 'Recovery session could not be cleared.');
          });
        } else if (!user) {
          setWelcomeOpen(true);
        }
        return true;
      }
      if (wifiOpen) {
        setWifiOpen(false);
        return true;
      }
      if (aboutOpen) {
        setAboutOpen(false);
        return true;
      }
      if (welcomeOpen && !user) return true;
      return false;
    });
    return () => sub.remove();
  }, [onboardingOpen, welcomeOpen, wifiOpen, authOpen, passwordRecovery, user, signOut, setAuthError, aboutOpen]);

  const showAuthScreen = Boolean(
    passwordRecovery ||
    (authOpen && !(auth.user?.id && authInitialMode === 'signUp')),
  );
  const startupPending = Boolean(
    !startupComplete ||
    auth.loading ||
    (auth.user?.id && loadedUserId !== String(auth.user.id)),
  );
  const openLogin = () => {
    setContinueToDeviceRegistration(false);
    setWelcomeOpen(false);
    setAuthInitialMode('signIn');
    setAuthInitialEmail('');
    setAuthRecoveryStep('none');
    setAuthOpen(true);
  };
  const renderWelcomeScreen = () => (
    <View style={StyleSheet.absoluteFill}>
      <WelcomeScreen
        onRegisterDevice={openDeviceRegistration}
        onLogin={openLogin}
        onOpenAbout={() => setAboutOpen(true)}
      />
    </View>
  );

  return (
    <AquasenseProvider>
      <MqttProvider>
        <View style={[styles.root, { backgroundColor: colors.background }]}>
          <StatusBar style={!startupPending && !dark ? 'dark' : 'light'} />
          {Platform.OS === 'android' ? (
            <NavigationBar style={themeMode === 'system' ? 'auto' : dark ? 'dark' : 'light'} />
          ) : null}

          {startupPending ? (
            <View style={StyleSheet.absoluteFill}>
              <StartupScreen onComplete={() => setStartupComplete(true)} />
            </View>
          ) : signOutPending ? (
            <View style={StyleSheet.absoluteFill}>{renderSettingsScreen()}</View>
          ) : aboutOpen ? (
            <View style={StyleSheet.absoluteFill}>
              <AboutScreen onBack={() => setAboutOpen(false)} />
            </View>
          ) : showAuthScreen ? (
            renderAuthScreen()
          ) : onboardingOpen ? (
            <View style={StyleSheet.absoluteFill}>
              <DeviceOnboardingScreen
                onBack={() => {
                  setOnboardingOpen(false);
                  setContinueToDeviceRegistration(false);
                  setWelcomeOpen(!auth.user);
                }}
                onSelected={() => {
                  setOnboardingOpen(false);
                  setContinueToDeviceRegistration(false);
                  setWelcomeOpen(false);
                  setTab('monitor');
                }}
              />
            </View>
          ) : wifiOpen && isOwner && activeDevice ? (
            <View style={StyleSheet.absoluteFill}>
              <WifiConfigScreen onBack={() => setWifiOpen(false)} />
            </View>
          ) : auth.user ? (
            <>
              {tab === 'home' && <HomeScreen onRegisterDevice={openDeviceRegistration} onOpenCalibration={openCalibrationSettings} />}
              {tab === 'monitor' && <MonitorScreen onRegisterDevice={openDeviceRegistration} onOpenCalibration={openCalibrationSettings} />}
              {tab === 'history' && <HistoryScreen onRegisterDevice={openDeviceRegistration} />}
              {tab === 'settings' && renderSettingsScreen()}
              {tab === 'alerts' && <AlertsScreen onRegisterDevice={openDeviceRegistration} />}
              <BottomNav active={tab} onChange={setTab} />
            </>
          ) : (
            renderWelcomeScreen()
          )}
        </View>
      </MqttProvider>
    </AquasenseProvider>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
});
