import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { View, Text, ScrollView, Pressable, StyleSheet } from 'react-native';
import Icon from '../components/Icon';
import NoDeviceState from '../components/NoDeviceState';
import { useThemedDialog } from '../components/ThemedDialog';
import { useSafeTopInset } from '../components/Header';
import Button from '../components/Button';
import { getColors, shadow, useTheme } from '../constants/theme';
import {
  getAlerts,
  isBackendConfigured,
  manageCloudAlert,
} from '../services/supabase';
import { ALERT_DEFINITIONS } from '../services/alertEvents';
import { useAquasense } from '../services/useAquasense';
import { useDevice } from '../services/deviceContext';
import { classifyDataError } from '../services/networkErrors';

function alertIdentity(alert, source) {
  if (alert.event_key) return `event:${alert.event_key}`;
  if (alert.device_reading_id) return `reading:${alert.device_reading_id}`;
  return `${source}:${alert.id}`;
}

function mergeAlerts(localAlerts, cloudAlerts) {
  const merged = new Map();
  for (const alert of cloudAlerts) {
    const key = alertIdentity(alert, 'cloud');
    merged.set(key, { ...alert, cloud_id: alert.id, local_id: null });
  }
  for (const alert of localAlerts) {
    const key = alertIdentity(alert, 'local');
    const cloud = merged.get(key);
    merged.set(key, {
      ...alert,
      ...cloud,
      is_read: Boolean(alert.is_read || cloud?.is_read),
      local_id: alert.id,
      cloud_id: cloud?.cloud_id || null,
    });
  }
  return [...merged.values()]
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
}

function titleForAlert(alert) {
  if (ALERT_DEFINITIONS[alert.event_type]) return ALERT_DEFINITIONS[alert.event_type].title;
  if (alert.event_type === 'sensor_threshold' || !alert.event_type) {
    return String(alert.severity).toLowerCase() === 'poor'
      ? 'Turbidity Threshold: Poor'
      : 'Turbidity Threshold: Warning';
  }
  return 'AquaSense Alert';
}

function iconForAlert(alert) {
  switch (alert.event_type) {
    case 'device_offline':
    case 'cloud_sync_failed':
    case 'sensor_disconnected':
      return 'wifiOff';
    case 'device_online':
    case 'cloud_sync_successful':
    case 'filtration_cycle_completed':
      return 'checkCircle';
    case 'sensor_uncalibrated':
      return 'droplets';
    case 'filtration_cycle_started':
      return 'activity';
    default:
      return 'alertTriangle';
  }
}

function severityForAlert(alert) {
  if (alert.severity === 'critical' || alert.severity === 'poor') return 'Critical';
  if (alert.severity === 'warning') return 'Warning';
  return 'Info';
}

export default function AlertsScreen({ onRegisterDevice }) {
  const showDialog = useThemedDialog();
  const { dark } = useTheme();
  const palette = getColors(dark);
  const topInset = useSafeTopInset();
  const {
    offlineAlerts,
    markLocalAlertRead,
    markAllLocalAlertsRead,
    clearLocalAlert,
    isOwner,
    offlineModeEnabled,
    backendStatus,
  } = useAquasense();
  const { activeDeviceId } = useDevice();
  const [cloudAlerts, setCloudAlerts] = useState([]);
  const [cloudAlertsDeviceId, setCloudAlertsDeviceId] = useState('');
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [loading, setLoading] = useState(isBackendConfigured);
  const [clearingAll, setClearingAll] = useState(false);
  const requestIdRef = React.useRef(0);
  const activeDeviceIdRef = React.useRef(activeDeviceId);
  React.useEffect(() => {
    activeDeviceIdRef.current = activeDeviceId;
  }, [activeDeviceId]);
  const setCurrentDeviceError = (deviceId, message) => {
    if (activeDeviceIdRef.current === deviceId) setError(message);
  };
  const localOnly = offlineModeEnabled || backendStatus !== 'connected';

  const load = useCallback(async () => {
    const requestId = ++requestIdRef.current;
    const deviceId = activeDeviceId;
    if (offlineModeEnabled || backendStatus !== 'connected') {
      setCloudAlerts([]);
      setCloudAlertsDeviceId('');
      setError('');
      setLoadError('');
      setLoading(false);
      return;
    }
    if (!isBackendConfigured || !deviceId) {
      setCloudAlerts([]);
      setCloudAlertsDeviceId('');
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const loaded = await getAlerts(deviceId);
      if (requestId === requestIdRef.current && activeDeviceIdRef.current === deviceId) {
        setCloudAlerts(loaded);
        setCloudAlertsDeviceId(deviceId);
        setLoadError('');
      }
    } catch (e) {
      if (requestId === requestIdRef.current && activeDeviceIdRef.current === deviceId) {
        const dataError = classifyDataError(e);
        console.error('[Data] Cloud alert request failed', {
          kind: dataError.kind,
          code: e?.code || '',
          status: Number(e?.status || e?.context?.status || 0),
        });
        setLoadError(dataError.message);
      }
    } finally {
      if (requestId === requestIdRef.current && activeDeviceIdRef.current === deviceId) setLoading(false);
    }
  }, [activeDeviceId, backendStatus, offlineModeEnabled]);

  useEffect(() => {
    Promise.resolve().then(() => {
      setCloudAlerts([]);
      setCloudAlertsDeviceId('');
      setError('');
      setLoadError('');
      setLoading(Boolean(isBackendConfigured && activeDeviceId));
    });
  }, [activeDeviceId]);

  useEffect(() => {
    const initial = setTimeout(() => { void load(); }, 0);
    const timer = setInterval(() => { void load(); }, 30000);
    return () => { clearTimeout(initial); clearInterval(timer); };
  }, [load]);

  const alerts = useMemo(
    () => mergeAlerts(
      offlineAlerts,
      !localOnly && cloudAlertsDeviceId === activeDeviceId ? cloudAlerts : [],
    ),
    [offlineAlerts, cloudAlerts, cloudAlertsDeviceId, activeDeviceId, localOnly],
  );
  const unreadCount = alerts.filter((alert) => !alert.is_read).length;

  const read = async (alert) => {
    try {
      if (alert.local_id) await markLocalAlertRead(alert.local_id);
      if (alert.cloud_id && !localOnly) {
        await manageCloudAlert(activeDeviceId, 'mark_read', alert.cloud_id);
        if (activeDeviceIdRef.current === activeDeviceId) {
          setCloudAlerts((list) => list.map((item) => (
            item.id === alert.cloud_id ? { ...item, is_read: true } : item
          )));
        }
      }
      setCurrentDeviceError(activeDeviceId, '');
    } catch (e) {
      setCurrentDeviceError(activeDeviceId, classifyDataError(e).message);
    }
  };

  const markAllRead = async () => {
    try {
      await markAllLocalAlertsRead();
      if (!localOnly && isBackendConfigured && activeDeviceId) {
        await manageCloudAlert(activeDeviceId, 'mark_all_read');
        if (activeDeviceIdRef.current === activeDeviceId) {
          setCloudAlerts((list) => list.map((alert) => ({ ...alert, is_read: true })));
        }
      }
      setCurrentDeviceError(activeDeviceId, '');
    } catch (e) {
      setCurrentDeviceError(activeDeviceId, classifyDataError(e).message);
    }
  };

  const clear = async (alert) => {
    if (alert.cloud_id && !localOnly) {
      try {
        await manageCloudAlert(activeDeviceId, 'clear', alert.cloud_id);
        if (activeDeviceIdRef.current === activeDeviceId) {
          setCloudAlerts((list) => list.filter((item) => item.id !== alert.cloud_id));
        }
        setCurrentDeviceError(activeDeviceId, '');
      } catch (e) {
        setCurrentDeviceError(activeDeviceId, classifyDataError(e).message);
        return;
      }
    }
    if (alert.local_id) {
      try {
        await clearLocalAlert(alert.local_id);
      } catch (e) {
        setCurrentDeviceError(activeDeviceId, e?.message || 'Could not clear local alert.');
      }
    }
  };

  const clearAll = async (deviceId) => {
    setClearingAll(true);
    setError('');
    try {
      for (const alert of alerts) {
        if (activeDeviceIdRef.current !== deviceId) {
          throw new Error('The active device changed. Clear All was stopped.');
        }
        if (alert.cloud_id) {
          await manageCloudAlert(deviceId, 'clear', alert.cloud_id);
          if (activeDeviceIdRef.current === deviceId) {
            setCloudAlerts((list) => list.filter((item) => item.id !== alert.cloud_id));
          }
        }
        if (alert.local_id) await clearLocalAlert(alert.local_id);
      }
      if (activeDeviceIdRef.current === deviceId) setError('');
    } catch (clearError) {
      setCurrentDeviceError(
        deviceId,
        classifyDataError(clearError).message,
      );
    } finally {
      setClearingAll(false);
    }
  };

  const confirmClearAll = () => {
    if (!isOwner || !activeDeviceId || !alerts.length || clearingAll) return;
    showDialog(
      'Clear all alerts?',
      'This removes alerts for the selected device only. Alerts for other devices are unchanged.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Clear All',
          style: 'destructive',
          onPress: () => { void clearAll(activeDeviceId); },
        },
      ],
    );
  };

  if (!activeDeviceId) {
    return (
      <ScrollView
        style={[styles.screen, { backgroundColor: palette.background }]}
        contentContainerStyle={[styles.content, { paddingTop: topInset + 28 }]}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.heading}>
          <View>
            <Text style={[styles.title, { color: palette.textStrong }]}>Alerts</Text>
            <Text style={[styles.subtitle, { color: palette.mutedText }]}>Device notifications</Text>
          </View>
        </View>
        <NoDeviceState onRegisterDevice={onRegisterDevice} />
      </ScrollView>
    );
  }

  return (
    <ScrollView
      style={[styles.screen, { backgroundColor: palette.background }]}
      contentContainerStyle={[styles.content, { paddingTop: topInset + 28 }]}
      showsVerticalScrollIndicator={false}
    >
      <View style={styles.heading}>
        <View>
          <Text style={[styles.title, { color: palette.textStrong }]}>Alerts</Text>
          <Text style={[styles.subtitle, { color: palette.mutedText }]}>
            {unreadCount} unread {unreadCount === 1 ? 'alert' : 'alerts'}
          </Text>
        </View>
        {alerts.length > 0 ? (
          <View style={styles.headerActions}>
            {isOwner && unreadCount > 0 ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Mark all alerts as read"
                onPress={() => { void markAllRead(); }}
                style={[styles.actionButton, { backgroundColor: palette.softSurface }]}
              >
                <Text style={[styles.actionText, { color: palette.link }]}>Mark all read</Text>
              </Pressable>
            ) : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Clear all alerts"
              accessibilityState={{ disabled: !isOwner || clearingAll }}
              disabled={!isOwner || clearingAll}
              onPress={confirmClearAll}
              style={[styles.actionButton, { backgroundColor: palette.dangerBg }, (!isOwner || clearingAll) && styles.disabledAction]}
            >
              <Text style={[styles.actionText, { color: palette.danger }]}>
                {clearingAll ? 'Clearing…' : 'Clear All'}
              </Text>
            </Pressable>
          </View>
        ) : null}
      </View>
      <Text style={[styles.note, { color: palette.mutedText }]}>
        Alerts describe device and sensor events. Uncalibrated readings cannot reliably indicate water quality.
      </Text>
      {error ? <Text accessibilityRole="alert" style={[styles.message, { color: palette.danger }]}>{error}</Text> : null}
      {loadError ? (
        <View style={styles.loadError}>
          <Text accessibilityRole="alert" style={[styles.message, { color: palette.danger }]}>{loadError}</Text>
          <Button
            title={loading ? 'Retrying…' : 'Retry alerts'}
            icon="refresh"
            variant="ghost"
            height={40}
            style={styles.retryButton}
            loading={loading}
            disabled={loading}
            onPress={() => { void load(); }}
          />
        </View>
      ) : null}
      {!isBackendConfigured ? (
        <Text style={[styles.message, { color: palette.mutedText }]}>
          Cloud alerts are unavailable until Supabase is configured. Alerts created on this device remain saved locally.
        </Text>
      ) : null}
      {!activeDeviceId ? (
        <Text style={[styles.message, { color: palette.mutedText }]}>
          Select an authorized device to view its alerts.
        </Text>
      ) : null}

      {alerts.map((alert) => {
        const severity = severityForAlert(alert);
        const tone = severity === 'Critical'
          ? palette.danger
          : severity === 'Warning'
            ? palette.warning
            : palette.neutralText;
        const badgeBackground = severity === 'Critical'
          ? palette.dangerBg
          : severity === 'Warning'
            ? palette.warningBg
            : palette.softSurface;
        const description = alert.description || alert.message || 'A device event was recorded.';
        return (
          <View
            key={alert.event_key || `${alert.local_id || ''}:${alert.cloud_id || alert.id}`}
            style={[
              styles.card,
              !dark && shadow,
              { backgroundColor: palette.card, borderColor: palette.border, borderLeftColor: tone, borderWidth: dark ? StyleSheet.hairlineWidth : 0 },
              !alert.is_read && styles.unread,
            ]}
          >
            <View style={[styles.tile, { backgroundColor: badgeBackground }]}>
              <Icon name={iconForAlert(alert)} size={18} color={tone} />
            </View>
            <View style={styles.body}>
              <View style={styles.titleRow}>
                <Text style={[styles.cardTitle, { color: palette.textStrong }]}>{titleForAlert(alert)}</Text>
                {!alert.is_read ? <View style={[styles.unreadDot, { backgroundColor: palette.primary }]} /> : null}
              </View>
              <Text style={[styles.description, { color: palette.text }]}>{description}</Text>
              <View style={styles.metaRow}>
                <Text style={[styles.severityBadge, { color: tone, backgroundColor: badgeBackground }]}>
                  {severity}
                </Text>
                <Text style={[styles.time, { color: palette.mutedText }]}>
                  {new Date(alert.created_at).toLocaleString()}
                </Text>
              </View>
              {isOwner ? <View style={styles.controls}>
                {!alert.is_read ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Mark alert as read"
                    onPress={() => { void read(alert); }}
                    style={styles.cardAction}
                  >
                    <Text style={[styles.actionText, { color: palette.link }]}>Mark read</Text>
                  </Pressable>
                ) : null}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Clear alert"
                  onPress={() => { void clear(alert); }}
                  style={styles.cardAction}
                >
                  <Text style={[styles.actionText, { color: palette.mutedText }]}>Clear</Text>
                </Pressable>
              </View> : null}
            </View>
          </View>
        );
      })}
      {alerts.length === 0 ? (
        <Text style={[styles.emptyTitle, { color: palette.textStrong }]}>
          {loading ? 'Loading alerts...' : loadError ? 'Alerts unavailable' : "You're all caught up"}
        </Text>
      ) : null}
      {alerts.length === 0 && !loading && !loadError ? (
        <Text style={[styles.message, { color: palette.mutedText }]}>
          Device, sensor, cloud-sync, and filtration events will appear here.
        </Text>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { paddingBottom: 96 },
  heading: { marginHorizontal: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  title: { fontSize: 24, fontWeight: '700' },
  subtitle: { fontSize: 12, marginTop: 3 },
  note: { marginHorizontal: 12, marginTop: 10, marginBottom: 8, fontSize: 11, lineHeight: 16 },
  card: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, marginHorizontal: 12, marginTop: 10, padding: 14, borderRadius: 14, borderLeftWidth: 3 },
  unread: { borderLeftWidth: 4 },
  tile: { width: 36, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  body: { flex: 1 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  cardTitle: { flex: 1, fontSize: 13, fontWeight: '700' },
  unreadDot: { width: 7, height: 7, borderRadius: 4 },
  description: { fontSize: 12, lineHeight: 17, marginTop: 4 },
  metaRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginTop: 8 },
  severityBadge: { overflow: 'hidden', borderRadius: 10, paddingHorizontal: 8, paddingVertical: 3, fontSize: 10, fontWeight: '700' },
  time: { fontSize: 10 },
  controls: { flexDirection: 'row', gap: 16, marginTop: 8 },
  cardAction: { paddingVertical: 3, paddingRight: 4 },
  actionButton: { borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8 },
  disabledAction: { opacity: 0.55 },
  actionText: { fontSize: 11, fontWeight: '600' },
  emptyTitle: { marginHorizontal: 14, marginTop: 28, textAlign: 'center', fontSize: 16, fontWeight: '600' },
  message: { marginHorizontal: 14, marginVertical: 8, fontSize: 12, textAlign: 'center' },
  loadError: { marginHorizontal: 12 },
  retryButton: { alignSelf: 'center', marginBottom: 8, paddingHorizontal: 12 },
});
