import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { View, Text, ScrollView, Pressable, StyleSheet } from 'react-native';
import Icon from '../components/Icon';
import { TOP } from '../components/Header';
import { getColors, shadow, useTheme } from '../constants/theme';
import {
  getAlerts,
  isBackendConfigured,
  manageCloudAlert,
} from '../services/supabase';
import { ALERT_DEFINITIONS } from '../services/alertEvents';
import { useAquasense } from '../services/useAquasense';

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

export default function AlertsScreen() {
  const { dark } = useTheme();
  const palette = getColors(dark);
  const {
    offlineAlerts,
    markLocalAlertRead,
    markAllLocalAlertsRead,
    clearLocalAlert,
    isAdmin,
  } = useAquasense();
  const [cloudAlerts, setCloudAlerts] = useState([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(isBackendConfigured);

  const load = useCallback(async () => {
    if (!isBackendConfigured) {
      setLoading(false);
      return;
    }
    try {
      const loaded = await getAlerts();
      setCloudAlerts(loaded);
      setError('');
    } catch (e) {
      setError(e?.message || 'Could not load cloud alerts.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const initial = setTimeout(() => { void load(); }, 0);
    const timer = setInterval(() => { void load(); }, 30000);
    return () => { clearTimeout(initial); clearInterval(timer); };
  }, [load]);

  const alerts = useMemo(
    () => mergeAlerts(offlineAlerts, cloudAlerts),
    [offlineAlerts, cloudAlerts],
  );
  const unreadCount = alerts.filter((alert) => !alert.is_read).length;

  const read = async (alert) => {
    try {
      if (alert.local_id) await markLocalAlertRead(alert.local_id);
      if (alert.cloud_id) {
        await manageCloudAlert('mark_read', alert.cloud_id);
        setCloudAlerts((list) => list.map((item) => (
          item.id === alert.cloud_id ? { ...item, is_read: true } : item
        )));
      }
      setError('');
    } catch (e) {
      setError(e?.message || 'Could not update alert.');
    }
  };

  const markAllRead = async () => {
    try {
      await markAllLocalAlertsRead();
      if (isBackendConfigured) {
        await manageCloudAlert('mark_all_read');
        setCloudAlerts((list) => list.map((alert) => ({ ...alert, is_read: true })));
      }
      setError('');
    } catch (e) {
      setError(e?.message || 'Could not mark all alerts as read.');
    }
  };

  const clear = async (alert) => {
    if (alert.cloud_id) {
      try {
        await manageCloudAlert('clear', alert.cloud_id);
        setCloudAlerts((list) => list.filter((item) => item.id !== alert.cloud_id));
        setError('');
      } catch (e) {
        setError(e?.message || 'Could not clear alert.');
        return;
      }
    }
    if (alert.local_id) {
      try {
        await clearLocalAlert(alert.local_id);
      } catch (e) {
        setError(e?.message || 'Could not clear local alert.');
      }
    }
  };

  return (
    <ScrollView
      style={[styles.screen, { backgroundColor: palette.background }]}
      contentContainerStyle={[styles.content, { paddingTop: TOP + 28 }]}
      showsVerticalScrollIndicator={false}
    >
      <View style={styles.heading}>
        <View>
          <Text style={[styles.title, { color: palette.textStrong }]}>Alerts</Text>
          <Text style={[styles.subtitle, { color: palette.mutedText }]}>
            {unreadCount} unread {unreadCount === 1 ? 'alert' : 'alerts'}
          </Text>
        </View>
        {isAdmin && unreadCount > 0 ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Mark all alerts as read"
            onPress={() => { void markAllRead(); }}
            style={[styles.actionButton, { backgroundColor: palette.softBlue }]}
          >
            <Text style={[styles.actionText, { color: palette.link }]}>Mark all read</Text>
          </Pressable>
        ) : null}
      </View>
      <Text style={[styles.note, { color: palette.mutedText }]}>
        Alerts describe device and sensor events. Uncalibrated readings cannot reliably indicate water quality.
      </Text>
      {error ? <Text style={[styles.message, { color: palette.danger }]}>{error}</Text> : null}
      {!isBackendConfigured ? (
        <Text style={[styles.message, { color: palette.mutedText }]}>
          Cloud alerts are unavailable until Supabase is configured. Alerts created on this device remain saved locally.
        </Text>
      ) : null}

      {alerts.map((alert) => {
        const severity = severityForAlert(alert);
        const tone = severity === 'Critical'
          ? palette.danger
          : severity === 'Warning'
            ? (dark ? '#F4C76B' : '#9A6700')
            : palette.primary;
        const badgeBackground = severity === 'Critical'
          ? palette.dangerBg
          : severity === 'Warning'
            ? (dark ? '#453B25' : '#FEF3C7')
            : palette.softBlue;
        const description = alert.description || alert.message || 'A device event was recorded.';
        return (
          <View
            key={alert.event_key || `${alert.local_id || ''}:${alert.cloud_id || alert.id}`}
            style={[
              styles.card,
              shadow,
              { backgroundColor: palette.card, borderLeftColor: tone },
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
              {isAdmin ? <View style={styles.controls}>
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
          {loading ? 'Loading alerts...' : "You're all caught up"}
        </Text>
      ) : null}
      {alerts.length === 0 && !loading ? (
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
  actionText: { fontSize: 11, fontWeight: '600' },
  emptyTitle: { marginHorizontal: 14, marginTop: 28, textAlign: 'center', fontSize: 16, fontWeight: '600' },
  message: { marginHorizontal: 14, marginVertical: 8, fontSize: 12, textAlign: 'center' },
});
