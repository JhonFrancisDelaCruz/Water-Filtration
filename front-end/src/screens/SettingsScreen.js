import React, { useEffect, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import Button from '../components/Button';
import Icon from '../components/Icon';
import { useThemedDialog } from '../components/ThemedDialog';
import SensorCalibrationSection from '../components/SensorCalibrationSection';
import { useSafeTopInset } from '../components/Header';
import { getColors, useTheme } from '../constants/theme';
import { clearCachedAdminAuthorization } from '../services/adminBleAuthorization';
import { useAuth } from '../services/auth';
import { useDevice } from '../services/deviceContext';
import { clearBleAdminSession } from '../services/provisioning';
import { getOwnProfile, updateOwnProfile } from '../services/profile';
import { getDeviceActivity, isBackendConfigured } from '../services/supabase';
import { useAquasense } from '../services/useAquasense';
import { useMqtt } from '../services/useMqtt';
import { classifyDataError } from '../services/networkErrors';

const NOTIFICATIONS = [
  { key: 'turbidity', label: 'High turbidity alerts', sub: 'When readings pass the warning level' },
  { key: 'disconnected', label: 'Device disconnected alerts', sub: 'If the ESP32-S3 stops reporting' },
  { key: 'sensor', label: 'Sensor error alerts', sub: 'If the turbidity sensor fails' },
  { key: 'restored', label: 'Normal condition restored', sub: 'When water returns to normal' },
];

export default function SettingsScreen({
  onOpenWifi,
  onOpenAbout,
  onOpenOnboarding,
  onOpenLogin,
  onOpenPasswordRecovery,
  onSignOut,
  signOutPending = false,
  openCalibrationRequest = 0,
}) {
  const showDialog = useThemedDialog();
  const {
    device,
    error,
    connectionMode,
    backendStatus,
    offlineModeEnabled,
    offlineModeLoading,
    activeLatest,
    activeActivity,
    bleStatus,
    bleError,
    wifiOnline,
    connectBle,
    disconnectBle,
  } = useAquasense();
  const { latest: mqttLatest, now } = useMqtt();
  const {
    isOwner,
    activeDeviceId,
    devices,
    assignmentStatus,
    offlineModeError,
    setOfflineModeEnabled,
  } = useDevice();
  const latest = !activeDeviceId
    ? null
    : connectionMode !== 'wifi_online' || offlineModeEnabled
      ? activeLatest
      : (mqttLatest || activeLatest);
  const activity = !activeDeviceId
    ? { lastSeen: null, isOnline: false }
    : connectionMode === 'bluetooth_offline'
      ? activeActivity
      : getDeviceActivity(device, latest, now);
  const [offlineModeSaving, setOfflineModeSaving] = useState(false);
  const [offlineModeConnecting, setOfflineModeConnecting] = useState(false);
  const [offlineModeActionError, setOfflineModeActionError] = useState('');
  const [signingOut, setSigningOut] = useState(false);
  const [signOutConfirming, setSignOutConfirming] = useState(false);
  const [expandedSections, setExpandedSections] = useState({});
  const [profile, setProfile] = useState(null);
  const [profileUserId, setProfileUserId] = useState('');
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileReloadingUserId, setProfileReloadingUserId] = useState('');
  const [profileError, setProfileError] = useState('');
  const [profileErrorUserId, setProfileErrorUserId] = useState('');
  const [profileMessage, setProfileMessage] = useState('');
  const [profileMessageUserId, setProfileMessageUserId] = useState('');
  const [fullNameDraft, setFullNameDraft] = useState('');
  const signingOutRef = useRef(false);
  const signOutConfirmationOpenRef = useRef(false);
  const profileRequestRef = useRef(0);
  const signOutInProgress = signingOut || signOutPending;
  const [alerts, setAlerts] = useState({ turbidity: true, disconnected: true, sensor: true, restored: false });
  const { dark, themeMode, themeError, setThemeMode } = useTheme();
  const topInset = useSafeTopInset();
  const { user, authError } = useAuth();
  const palette = getColors(dark);

  useEffect(() => {
    if (openCalibrationRequest > 0) {
      setExpandedSections((current) => ({ ...current, calibration: true }));
    }
  }, [openCalibrationRequest]);

  useEffect(() => {
    let active = true;
    const requestId = ++profileRequestRef.current;
    const userId = user?.id;
    if (!userId) return () => { active = false; };

    getOwnProfile(userId)
      .then((loadedProfile) => {
        if (!active || profileRequestRef.current !== requestId) return;
        setProfile(loadedProfile);
        setProfileUserId(userId);
        setFullNameDraft(loadedProfile.full_name || '');
        setProfileError('');
        setProfileErrorUserId('');
        setProfileReloadingUserId('');
      })
      .catch((loadError) => {
        if (!active || profileRequestRef.current !== requestId) return;
        const dataError = classifyDataError(loadError);
        console.error('[Data] Account profile request failed', { kind: dataError.kind, code: loadError?.code || '' });
        setProfileError(dataError.message);
        setProfileErrorUserId(userId);
        setProfileReloadingUserId('');
      });

    return () => { active = false; };
  }, [user?.id]);

  const saveProfile = async () => {
    if (!user?.id || profileUserId !== user.id || profileSaving) return;
    setProfileSaving(true);
    setProfileError('');
    setProfileErrorUserId('');
    setProfileMessage('');
    setProfileMessageUserId('');
    try {
      const saved = await updateOwnProfile(user.id, {
        fullName: fullNameDraft,
      });
      setProfile(saved);
      setProfileUserId(user.id);
      setFullNameDraft(saved.full_name);
      setProfileMessage('Profile updated.');
      setProfileMessageUserId(user.id);
    } catch (saveError) {
      const dataError = classifyDataError(saveError);
      console.error('[Data] Account profile update failed', { kind: dataError.kind, code: saveError?.code || '' });
      setProfileError(dataError.message);
      setProfileErrorUserId(user.id);
    } finally {
      setProfileSaving(false);
    }
  };
  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const saved = await AsyncStorage.getItem('aquasense.notification.preferences');
        if (active && saved) setAlerts((current) => ({ ...current, ...JSON.parse(saved) }));
      } catch {
        // Keep the default notification preferences.
      }
    };
    const timer = setTimeout(() => { void load(); }, 0);
    return () => { active = false; clearTimeout(timer); };
  }, []);

  const toggleSection = (section) => {
    setExpandedSections((current) => ({ ...current, [section]: !current[section] }));
  };

  const toggleNotification = async (key) => {
    const next = { ...alerts, [key]: !alerts[key] };
    setAlerts(next);
    try {
      await AsyncStorage.setItem('aquasense.notification.preferences', JSON.stringify(next));
    } catch {
      // Keep this session's choice if local storage is unavailable.
    }
  };

  const changeOfflineMode = async (enabled) => {
    if (offlineModeSaving || offlineModeLoading || !user?.id) return;
    setOfflineModeSaving(true);
    setOfflineModeActionError('');
    let startedBluetoothConnection = false;
    try {
      if (enabled) {
        if (!activeDeviceId || !isOwner) {
          throw new Error('Register and verify your AquaSense device before enabling Bluetooth Offline Mode.');
        }

        // Persist the user's choice immediately. connectBle now shares its in-flight
        // promise, so this waits for an existing connection attempt instead of
        // treating "already connecting" as a successful connection.
        await setOfflineModeEnabled(true);
        if (bleStatus !== 'connected') {
          setOfflineModeConnecting(true);
          startedBluetoothConnection = true;
          await connectBle();
        }
      } else {
        await setOfflineModeEnabled(false);
      }
    } catch (saveError) {
      if (enabled) {
        // A failed BLE connection must always return the saved switch state to OFF.
        try {
          await setOfflineModeEnabled(false);
        } catch (resetError) {
          console.warn('[Offline Mode] Could not reset the saved preference', resetError?.message || resetError);
        }
        if (startedBluetoothConnection) {
          await disconnectBle().catch(() => {});
        }
        showDialog(
          'Bluetooth connection failed',
          'Offline Mode has been turned off. Turn on Bluetooth, allow Nearby Devices permission, and keep the ESP32 powered nearby before trying again.',
        );
      }
      setOfflineModeActionError(saveError?.message || 'Offline Mode preference could not be saved.');
    } finally {
      setOfflineModeConnecting(false);
      setOfflineModeSaving(false);
    }
  };

  const reloadProfile = async () => {
    if (!user?.id) return;
    const userId = user.id;
    const requestId = ++profileRequestRef.current;
    setProfileReloadingUserId(userId);
    setProfileError('');
    setProfileErrorUserId('');
    try {
      const loadedProfile = await getOwnProfile(userId);
      if (profileRequestRef.current !== requestId) return;
      setProfile(loadedProfile);
      setProfileUserId(userId);
      setFullNameDraft(loadedProfile.full_name || '');
    } catch (loadError) {
      if (profileRequestRef.current === requestId) {
        const dataError = classifyDataError(loadError);
        console.error('[Data] Account profile retry failed', { kind: dataError.kind, code: loadError?.code || '' });
        setProfileError(dataError.message);
        setProfileErrorUserId(userId);
      }
    } finally {
      if (profileRequestRef.current === requestId) setProfileReloadingUserId('');
    }
  };

  const handleSignOut = async () => {
    if (signingOutRef.current) return;
    signingOutRef.current = true;
    setSignOutConfirming(false);
    setSigningOut(true);
    try {
      if (typeof onSignOut !== 'function') {
        throw new Error('Sign out is unavailable. Try again after restarting the app.');
      }
      if (user?.id) {
        await clearBleAdminSession();
        const deviceIds = new Set([
          activeDeviceId,
          ...devices.map((assignedDevice) => assignedDevice.id),
        ].filter(Boolean));
        for (const deviceId of deviceIds) {
          await clearCachedAdminAuthorization(user.id, deviceId);
        }
      }
      await disconnectBle();
      await onSignOut();
      setSigningOut(false);
    } catch (signOutError) {
      setSigningOut(false);
      showDialog(
        'Sign out failed',
        signOutError?.message || 'Bluetooth authorization could not be cleared.',
      );
    } finally {
      signingOutRef.current = false;
    }
  };

  const closeSignOutConfirmation = () => {
    signOutConfirmationOpenRef.current = false;
    setSignOutConfirming(false);
  };

  const requestSignOut = () => {
    if (signingOutRef.current || signOutConfirmationOpenRef.current || signOutPending) return;
    signOutConfirmationOpenRef.current = true;
    setSignOutConfirming(true);
    showDialog(
      'Sign out of AquaSense?',
      'Offline readings, cycles, alerts, and history will remain saved on this device.',
      [
        { text: 'Cancel', style: 'cancel', onPress: closeSignOutConfirmation },
        { text: 'Sign out', style: 'destructive', onPress: () => { closeSignOutConfirmation(); void handleSignOut(); } },
      ],
      { cancelable: true, onDismiss: closeSignOutConfirmation },
    );
  };

  const openWifiSettings = () => {
    if (isOwner) {
      onOpenWifi?.();
      return;
    }
    showDialog(
      activeDeviceId ? 'Owner access required' : 'Register a device first',
      activeDeviceId
        ? 'Wi-Fi configuration is available only to the verified device Owner.'
        : 'Connect and verify your AquaSense device before configuring Wi-Fi.',
    );
  };
  const bleLabel = bleStatus === 'connected'
    ? 'Connected'
    : bleStatus === 'reconnecting'
      ? 'Reconnecting'
      : bleStatus === 'connecting'
      ? 'Connecting'
      : 'Disconnected';
  const connectionLabel = connectionMode === 'bluetooth_offline'
    ? 'Bluetooth Offline'
    : connectionMode === 'wifi_online'
      ? 'Wi-Fi Online'
      : 'Disconnected';
  const connectionTone = connectionMode === 'bluetooth_offline'
    ? 'green'
    : connectionMode === 'wifi_online'
      ? 'green'
      : 'red';
  const deviceOnline = Boolean(activeDeviceId && (wifiOnline || bleStatus === 'connected'));
  const hasOwnedDevice = Boolean(devices.length);
  const visibleProfile = profileUserId === user?.id ? profile : null;
  const visibleProfileError = profileErrorUserId === user?.id ? profileError : '';
  const visibleProfileMessage = profileMessageUserId === user?.id ? profileMessage : '';
  const profileLoading = Boolean(
    user?.id &&
    ((profileUserId !== user.id && profileErrorUserId !== user.id)
      || profileReloadingUserId === user.id),
  );

  return (
    <ScrollView
      pointerEvents={signOutInProgress ? 'none' : 'auto'}
      style={[styles.screen, { backgroundColor: palette.surface }]}
      contentContainerStyle={[styles.content, { paddingTop: topInset + 24 }]}
      showsVerticalScrollIndicator={false}
    >
      <View style={styles.header}>
        <Text style={[styles.title, { color: palette.textStrong }]}>Settings</Text>
        <Text style={[styles.subtitle, { color: palette.mutedText }]}>Manage your device and preferences.</Text>
      </View>

      <SettingsSection title="DEVICE">
        <SettingsGroup palette={palette}>
          <SettingRow
            palette={palette}
            first
            icon="cpu"
            title="Device Status"
            description="Connection and device information."
            right={(
              <SettingsBadge
                palette={palette}
                text={!activeDeviceId ? 'Not registered' : deviceOnline ? 'Online' : 'Offline'}
                tone={!activeDeviceId ? 'info' : deviceOnline ? 'green' : 'red'}
              />
            )}
            onPress={() => toggleSection('device')}
            expanded={Boolean(expandedSections.device)}
          />
          {expandedSections.device ? (
            <ExpandedPanel palette={palette}>
              <DetailLine palette={palette} label="Device" value={device?.device_name || (activeDeviceId ? 'AquaSense ESP32-S3' : 'No device registered')} />
              <DetailLine
                palette={palette}
                label="Connection"
                value={(
                  <SettingsBadge
                    palette={palette}
                    text={activeDeviceId ? connectionLabel : 'Not connected'}
                    tone={activeDeviceId ? connectionTone : 'info'}
                  />
                )}
              />
              <DetailLine palette={palette} label="Last reading" value={activity.lastSeen ? activity.lastSeen.toLocaleString() : '--'} />
              {activeDeviceId ? (
                <DetailLine palette={palette} label="Device record" value={device?.id ? `${device.id.slice(0, 8)}…` : 'Not found'} />
              ) : null}
              {!activeDeviceId ? (
                <Text style={[styles.note, { color: palette.mutedText }]}>
                  Register and verify a device to see its live connection details.
                </Text>
              ) : null}
              {(error || !isBackendConfigured) ? (
                <Text style={[styles.note, { color: palette.mutedText }]}>
                  {error || 'Set the Supabase URL and anon key in front-end/.env.'}
                </Text>
              ) : null}
              <Text style={[styles.detailHeading, { color: palette.textStrong }]}>Troubleshooting</Text>
              <Text style={[styles.note, { color: palette.mutedText }]}>• Offline: check USB power, router range, and 2.4 GHz Wi-Fi credentials.</Text>
              <Text style={[styles.note, { color: palette.mutedText }]}>• No readings: check sensor wiring, calibration, and Serial Monitor logs.</Text>
              <Text style={[styles.note, { color: palette.mutedText }]}>• BLE setup fails: enable Bluetooth permissions and keep the ESP32 powered nearby.</Text>
              <Text style={[styles.note, { color: palette.mutedText }]}>• OLED blank: verify the I²C address and GPIO assignments against the device wiring.</Text>
            </ExpandedPanel>
          ) : null}

          <SettingRow
            palette={palette}
            icon="bluetooth"
            title="Bluetooth"
            description={activeDeviceId ? 'Connection status; device communication is managed automatically.' : 'Register a device to enable BLE communication.'}
            right={<SettingsBadge palette={palette} text={bleLabel} tone={bleStatus === 'connected' ? 'green' : 'info'} />}
          />
          {bleError && bleStatus !== 'connected' ? (
            <Text accessibilityRole="alert" style={[styles.inlineError, { color: palette.danger }]}>
              {bleError}
            </Text>
          ) : null}

          <SettingRow
            palette={palette}
            icon="wifi"
            title="Wi-Fi Configuration"
            description="Manage the device network connection."
            right={!isOwner ? <SettingsBadge palette={palette} text={activeDeviceId ? 'Owner required' : 'Device required'} dot={false} /> : null}
            onPress={openWifiSettings}
            last
          />
        </SettingsGroup>
      </SettingsSection>

      <SettingsSection title="SENSOR">
        <SettingsGroup palette={palette}>
          <SettingRow
            palette={palette}
            first
            icon="activity"
            title="Calibration"
            description="View the clean-water reference and NTU setup steps."
            right={!isOwner ? <SettingsBadge palette={palette} text={activeDeviceId ? 'Owner required' : 'Device required'} dot={false} /> : null}
            onPress={() => toggleSection('calibration')}
            expanded={Boolean(expandedSections.calibration)}
            last
          />
          {expandedSections.calibration && !isOwner ? (
            <ExpandedPanel palette={palette}>
              <Text style={[styles.note, { color: palette.mutedText, marginTop: 0 }]}>
                {activeDeviceId
                  ? 'Calibration editing requires the verified device Owner.'
                  : 'Register and verify a device before capturing cloudy and clear water references.'}
              </Text>
            </ExpandedPanel>
          ) : null}
        </SettingsGroup>
        {expandedSections.calibration && isOwner ? (
          <View style={styles.calibration}>
            <SensorCalibrationSection />
          </View>
        ) : null}
      </SettingsSection>

      {!hasOwnedDevice && !activeDeviceId ? (
        <SettingsSection title="MANAGEMENT">
          <SettingsGroup palette={palette}>
            <SettingRow
              palette={palette}
              first
              icon="cpu"
              title="Register Device"
              description="Connect and verify your AquaSense device."
              onPress={onOpenOnboarding}
              last
            />
          </SettingsGroup>
        </SettingsSection>
      ) : null}

      <SettingsSection title="OFFLINE MODE">
        <SettingsGroup palette={palette}>
          <View style={[
            styles.preferenceRow,
            styles.offlineModeRow,
            { borderTopColor: palette.divider },
          ]}>
            <View style={styles.preferenceText}>
              <Text style={[styles.preferenceTitle, { color: palette.textStrong }]}>Offline Mode</Text>
              <Text style={[styles.preferenceDescription, { color: palette.mutedText }]}>
                {`Connection: ${backendStatus === 'connected' ? 'Online' : 'Offline'}. ${
                  offlineModeLoading
                    ? 'Loading saved preference…'
                    : offlineModeConnecting
                      ? 'Offline Mode is ON. Connecting to ESP32 over Bluetooth…'
                      : offlineModeSaving
                        ? 'Saving preference…'
                        : offlineModeEnabled
                          ? 'Using cached readings and cycle history.'
                          : 'Cloud data when available; cached data when offline.'
                }`}
              </Text>
            </View>
            <Switch
              value={offlineModeEnabled}
              onValueChange={(enabled) => { void changeOfflineMode(enabled); }}
              disabled={!user?.id || offlineModeLoading || offlineModeSaving}
              trackColor={{ false: palette.switchTrack, true: palette.accent }}
              thumbColor={palette.switchThumb}
              accessibilityRole="switch"
              accessibilityLabel="Offline Mode"
              accessibilityState={{ checked: offlineModeEnabled, disabled: !user?.id || offlineModeLoading || offlineModeSaving }}
            />
          </View>
          {offlineModeLoading ? (
            <Text style={[styles.note, { color: palette.mutedText }]}>Loading saved Offline Mode preference…</Text>
          ) : null}
          {offlineModeError || offlineModeActionError ? (
            <Text accessibilityRole="alert" style={[styles.inlineError, { color: palette.danger }]}>
              {offlineModeActionError || offlineModeError}
            </Text>
          ) : null}
        </SettingsGroup>
      </SettingsSection>

      <SettingsSection title="PREFERENCES">
        <SettingsGroup palette={palette}>
          <SettingRow
            palette={palette}
            first
            icon="bell"
            title="Notifications"
            description="Reading and device alerts."
            onPress={() => toggleSection('notifications')}
            expanded={Boolean(expandedSections.notifications)}
            last={!expandedSections.notifications}
          />
          {expandedSections.notifications ? (
            <ExpandedPanel palette={palette}>
              {NOTIFICATIONS.map((notification, index) => (
                <View
                  key={notification.key}
                  style={[
                    styles.preferenceRow,
                    index > 0 && { borderTopColor: palette.divider },
                  ]}
                >
                  <View style={styles.preferenceText}>
                    <Text style={[styles.preferenceTitle, { color: palette.textStrong }]}>{notification.label}</Text>
                    <Text style={[styles.preferenceDescription, { color: palette.mutedText }]}>{notification.sub}</Text>
                  </View>
                  <Switch
                    value={alerts[notification.key]}
                    onValueChange={() => { void toggleNotification(notification.key); }}
                    trackColor={{ false: palette.switchTrack, true: palette.accent }}
                    thumbColor={palette.brandText}
                    accessibilityLabel={notification.label}
                  />
                </View>
              ))}
            </ExpandedPanel>
          ) : null}

          <SettingRow
            palette={palette}
            icon={themeMode === 'dark' ? 'moon' : themeMode === 'light' ? 'sun' : 'settings'}
            title="Appearance"
            description="Choose light, dark, or follow your device setting."
            onPress={() => toggleSection('appearance')}
            expanded={Boolean(expandedSections.appearance)}
            last
          />
          {expandedSections.appearance ? (
            <ExpandedPanel palette={palette}>
              <View style={[styles.themeSelector, { backgroundColor: palette.surface }]}>
                {[
                  { key: 'light', label: 'Light mode', icon: 'sun' },
                  { key: 'dark', label: 'Dark mode', icon: 'moon' },
                  { key: 'system', label: 'System', icon: 'settings' },
                ].map((option) => {
                  const selected = themeMode === option.key;
                  return (
                    <Pressable
                      key={option.key}
                      accessibilityRole="button"
                      accessibilityLabel={`${option.key === 'system' ? 'System Default' : option.label} appearance`}
                      accessibilityState={{ selected }}
                      onPress={() => setThemeMode(option.key)}
                      style={[
                        styles.themeButton,
                        selected && { backgroundColor: palette.card, borderColor: palette.border },
                      ]}
                    >
                      <Icon name={option.icon} size={16} color={selected ? palette.link : palette.mutedText} />
                      <Text style={[styles.themeText, { color: selected ? palette.link : palette.mutedText }]}>
                        {option.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
              {themeError ? (
                <Text accessibilityRole="alert" style={[styles.inlineError, { color: palette.danger }]}>
                  {themeError}
                </Text>
              ) : null}
            </ExpandedPanel>
          ) : null}
        </SettingsGroup>
      </SettingsSection>

      <SettingsSection title="ACCOUNT">
        <SettingsGroup palette={palette}>
          <SettingRow
            palette={palette}
            first
            icon="user"
            title="Account Settings"
            description="Profile and sign-out."
            right={(
              <Text
                accessibilityLabel={user?.email || 'Not signed in'}
                numberOfLines={1}
                ellipsizeMode="middle"
                style={[styles.accountValue, { color: palette.mutedText }]}
              >
                {user?.email || 'Not signed in'}
              </Text>
            )}
            onPress={() => toggleSection('account')}
            expanded={Boolean(expandedSections.account)}
            last={!expandedSections.account}
          />
          {expandedSections.account ? (
            <ExpandedPanel palette={palette}>
              {user ? (
                <>
                  <DetailLine
                    palette={palette}
                    label="Signed in as"
                    value={(
                      <Text
                        selectable
                        accessibilityLabel={user.email || 'AquaSense account'}
                        style={[styles.detailValue, styles.emailDetailValue, { color: palette.textStrong }]}
                      >
                        {user.email || 'AquaSense account'}
                      </Text>
                    )}
                  />
                  {visibleProfile ? (
                    <DetailLine
                      palette={palette}
                      label="Full Name"
                      value={visibleProfile.full_name || 'Not set'}
                    />
                  ) : null}
                  {profileLoading || (!visibleProfile && !profileError) ? (
                    <Text style={[styles.note, { color: palette.mutedText }]}>Loading account profile…</Text>
                  ) : null}
                  {visibleProfile && !profileLoading ? (
                    <View style={styles.profileForm}>
                      <Text style={[styles.profileLabel, { color: palette.textStrong }]}>Full Name</Text>
                      <TextInput
                        value={fullNameDraft}
                        onChangeText={setFullNameDraft}
                        autoComplete="name"
                        textContentType="name"
                        editable={!profileSaving}
                        placeholder="Full name"
                        placeholderTextColor={palette.mutedText}
                        style={[styles.profileInput, { color: palette.textStrong, borderColor: palette.border }]}
                        accessibilityLabel="Profile full name"
                      />
                      {visibleProfileError ? (
                        <Text accessibilityRole="alert" style={[styles.inlineError, { color: palette.danger }]}>
                          {visibleProfileError}
                        </Text>
                      ) : null}
                      {visibleProfileMessage ? (
                        <Text style={[styles.note, { color: palette.success }]}>{visibleProfileMessage}</Text>
                      ) : null}
                      <Button
                        title={profileSaving ? 'Saving…' : 'Save Profile'}
                        loading={profileSaving}
                        disabled={profileSaving}
                        onPress={() => { void saveProfile(); }}
                      />
                    </View>
                  ) : null}
                  {!visibleProfile && !profileLoading && visibleProfileError ? (
                    <>
                      <Text accessibilityRole="alert" style={[styles.inlineError, { color: palette.danger }]}>
                        {visibleProfileError}
                      </Text>
                      <Button title="Retry profile load" variant="ghost" onPress={() => { void reloadProfile(); }} />
                    </>
                  ) : null}
                  <Button
                    title="Change Password"
                    variant="ghost"
                    onPress={onOpenPasswordRecovery}
                    style={styles.passwordResetButton}
                  />
                </>
              ) : null}
              {authError ? (
                <Text accessibilityRole="alert" style={[styles.inlineError, { color: palette.danger }]}>{authError}</Text>
              ) : null}
              <View style={styles.actionButtons}>
                {user || signOutPending ? (
                  <Button
                    title={signingOut || signOutPending ? 'Signing out…' : 'Sign Out'}
                    variant="ghost"
                    loading={signingOut || signOutPending}
                    disabled={signOutConfirming || signOutPending}
                    onPress={requestSignOut}
                  />
                ) : (
                  <Button title="Login" icon="user" onPress={onOpenLogin} />
                )}
              </View>
            </ExpandedPanel>
          ) : null}
        </SettingsGroup>
      </SettingsSection>

      <SettingsSection title="ABOUT">
        <SettingsGroup palette={palette}>
          <SettingRow
            palette={palette}
            first
            icon="info"
            title="About AquaSense"
            description="App information and project details."
            onPress={onOpenAbout}
            last
          />
        </SettingsGroup>
      </SettingsSection>
    </ScrollView>
  );
}

function SettingsSection({ title, children }) {
  const { dark } = useTheme();
  const palette = getColors(dark);
  return (
    <View style={styles.section}>
      <Text style={[styles.sectionTitle, { color: palette.mutedText }]}>{title}</Text>
      {children}
    </View>
  );
}

function SettingsGroup({ palette, children }) {
  return (
    <View style={[styles.group, { backgroundColor: palette.card, borderColor: palette.border }]}>
      {children}
    </View>
  );
}

function SettingRow({
  palette,
  icon,
  title,
  description,
  right,
  onPress,
  disabled = false,
  first = false,
  last = false,
  expanded = false,
}) {
  const interactive = typeof onPress === 'function' && !disabled;
  return (
    <Pressable
      accessibilityRole={interactive ? 'button' : undefined}
      accessibilityState={disabled ? { disabled: true } : expanded ? { expanded } : undefined}
      disabled={!interactive}
      onPress={onPress}
      style={[
        styles.settingRow,
        !first && { borderTopColor: palette.divider },
        last && styles.lastRow,
        disabled && styles.disabledRow,
      ]}
    >
      <View style={[styles.settingIcon, { backgroundColor: disabled ? palette.surface : palette.softSurface }]}>
        <Icon name={icon} size={18} color={palette.neutralText} />
      </View>
      <View style={styles.settingCopy}>
        <Text style={[styles.settingTitle, { color: disabled ? palette.mutedText : palette.textStrong }]}>{title}</Text>
        <Text style={[styles.settingDescription, { color: palette.mutedText }]}>{description}</Text>
      </View>
      {right}
      {interactive ? (
        <View style={expanded ? styles.expandedChevron : undefined}>
          <Icon name="chevronRight" size={17} color={palette.mutedText} />
        </View>
      ) : null}
    </Pressable>
  );
}

function ExpandedPanel({ palette, children }) {
  return (
    <View style={[styles.expandedPanel, { borderTopColor: palette.divider }]}>
      {children}
    </View>
  );
}

function DetailLine({ palette, label, value }) {
  return (
    <View style={[styles.detailLine, { borderBottomColor: palette.divider }]}>
      <Text style={[styles.detailLabel, { color: palette.mutedText }]}>{label}</Text>
      {typeof value === 'string'
        ? <Text style={[styles.detailValue, { color: palette.textStrong }]}>{value}</Text>
        : value}
    </View>
  );
}

function SettingsBadge({ palette, text, tone = 'info', dot = true }) {
  const emphasized = tone === 'green';
  const badgeColors = {
    background: palette.softSurface,
    foreground: emphasized ? palette.textStrong : palette.mutedText,
    dot: emphasized ? palette.textStrong : palette.mutedText,
  };
  return (
    <View style={[styles.badge, { backgroundColor: badgeColors.background, borderColor: palette.border }]}>
      {dot ? <View style={[styles.badgeDot, { backgroundColor: badgeColors.dot }]} /> : null}
      <Text style={[styles.badgeText, { color: badgeColors.foreground }]}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { paddingHorizontal: 18, paddingBottom: 112, gap: 20 },
  header: { paddingHorizontal: 2, marginBottom: 1 },
  title: { fontSize: 28, lineHeight: 34, fontWeight: '700', letterSpacing: -0.5 },
  subtitle: { fontSize: 13, lineHeight: 19, marginTop: 4 },
  section: { gap: 8 },
  sectionTitle: { fontSize: 11, lineHeight: 15, fontWeight: '700', letterSpacing: 1.1, paddingLeft: 4 },
  group: { borderWidth: 1, borderRadius: 16, overflow: 'hidden' },
  settingRow: {
    minHeight: 72,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 11,
    borderTopWidth: 1,
  },
  lastRow: { borderBottomWidth: 0 },
  disabledRow: { opacity: 0.78 },
  settingIcon: { width: 36, height: 36, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  settingCopy: { flex: 1, minWidth: 0, gap: 3 },
  settingTitle: { fontSize: 14, lineHeight: 18, fontWeight: '600' },
  settingDescription: { fontSize: 11, lineHeight: 15 },
  expandedChevron: { transform: [{ rotate: '90deg' }] },
  expandedPanel: { borderTopWidth: 1, paddingHorizontal: 14, paddingVertical: 12 },
  detailLine: {
    minHeight: 38,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    borderBottomWidth: 1,
  },
  detailLabel: { fontSize: 12, flexShrink: 0 },
  detailValue: { fontSize: 12, fontWeight: '600', textAlign: 'right', flexShrink: 1 },
  detailHeading: { fontSize: 13, lineHeight: 18, fontWeight: '700', marginTop: 13 },
  note: { fontSize: 11, lineHeight: 16, marginTop: 6 },
  inlineError: { fontSize: 12, lineHeight: 17, marginTop: 7 },
  actionButtons: { gap: 9, marginTop: 12 },
  profileForm: { marginTop: 10, gap: 2 },
  profileLabel: { fontSize: 12, fontWeight: '600', marginBottom: 5 },
  profileInput: { height: 44, borderWidth: 1, borderRadius: 10, paddingHorizontal: 11, marginBottom: 10, fontSize: 14 },
  passwordResetButton: { marginTop: 8 },
  preferenceRow: {
    minHeight: 58,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    borderTopWidth: 1,
  },
  preferenceText: { flex: 1 },
  offlineModeRow: { minHeight: 76, paddingHorizontal: 12, paddingVertical: 10 },
  preferenceTitle: { fontSize: 12, fontWeight: '600' },
  preferenceDescription: { fontSize: 10, lineHeight: 14, marginTop: 2 },
  themeSelector: { flexDirection: 'row', gap: 4, borderRadius: 12, padding: 4 },
  themeButton: { flex: 1, minWidth: 0, minHeight: 42, borderRadius: 9, borderWidth: 1, borderColor: 'transparent', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5 },
  themeText: { fontSize: 12, fontWeight: '600' },
  accountValue: { maxWidth: '42%', flexShrink: 1, fontSize: 11, textAlign: 'right' },
  emailDetailValue: { flex: 1, minWidth: 0 },
  badge: { flexDirection: 'row', alignItems: 'center', gap: 5, borderWidth: 1, paddingHorizontal: 8, paddingVertical: 5, borderRadius: 16 },
  badgeDot: { width: 5, height: 5, borderRadius: 3 },
  badgeText: { fontSize: 10, fontWeight: '700' },
  calibration: { marginTop: 10 },
});
