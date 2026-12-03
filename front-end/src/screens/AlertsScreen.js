import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, ScrollView, Pressable, StyleSheet } from 'react-native';
import Icon from '../components/Icon';
import { TOP } from '../components/Header';
import { getColors, shadow, useTheme } from '../constants/theme';
import { getAlerts, isBackendConfigured, markAlertRead } from '../services/supabase';

export default function AlertsScreen() {
  const { dark } = useTheme();
  const palette = getColors(dark);
  const [alerts, setAlerts] = useState([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    if (!isBackendConfigured) {
      setLoading(false);
      return;
    }
    try {
      setAlerts(await getAlerts());
      setError('');
    } catch (e) {
      setError(e?.message || 'Could not load alerts.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const initial = setTimeout(() => { void load(); }, 0);
    const timer = setInterval(() => { void load(); }, 30000);
    return () => { clearTimeout(initial); clearInterval(timer); };
  }, [load]);

  const read = async (id) => {
    try {
      await markAlertRead(id);
      setAlerts((list) => list.map((alert) => alert.id === id ? { ...alert, is_read: true } : alert));
    } catch (e) {
      setError(e?.message || 'Could not update alert.');
    }
  };

  return (
    <ScrollView style={[styles.screen, { backgroundColor: palette.background }]} contentContainerStyle={[styles.content, { paddingTop: TOP + 28 }]} showsVerticalScrollIndicator={false}>
      <Text style={[styles.title, { color: palette.textStrong }]}>Alerts</Text>
      <Text style={[styles.subtitle, { color: palette.mutedText }]}>Sensor status alerts based on configured firmware thresholds.</Text>
      <Text style={[styles.note, { color: palette.mutedText }]}>These alerts describe turbidity status changes. They do not determine whether water is safe to drink.</Text>
      {error ? <Text style={[styles.message, { color: palette.danger }]}>{error}</Text> : null}
      {!isBackendConfigured ? <Text style={[styles.message, { color: palette.mutedText }]}>Configure the Supabase app environment to load alerts.</Text> : null}
      {alerts.map((alert) => {
        const poor = alert.severity?.toLowerCase() === 'poor' || alert.severity?.toLowerCase() === 'critical';
        const tone = poor ? palette.danger : '#B7791F';
        return (
          <View key={alert.id} style={[styles.card, shadow, { backgroundColor: palette.card, borderLeftColor: tone }, !alert.is_read && styles.unread]}>
            <View style={[styles.tile, { backgroundColor: poor ? palette.dangerBg : '#FEF3C7' }]}><Icon name="alertTriangle" size={18} color={tone} /></View>
            <View style={styles.body}>
              <Text style={[styles.cardTitle, { color: palette.textStrong }]}>{alert.message}</Text>
              <Text style={[styles.severity, { color: tone }]}>{String(alert.severity || 'Alert').toUpperCase()}</Text>
              <Text style={[styles.time, { color: palette.mutedText }]}>{new Date(alert.created_at).toLocaleString()}</Text>
            </View>
            {!alert.is_read && <Pressable accessibilityRole="button" accessibilityLabel="Mark alert as read" onPress={() => read(alert.id)} style={styles.readButton}><Text style={[styles.readText, { color: palette.link }]}>Mark read</Text></Pressable>}
          </View>
        );
      })}
      {isBackendConfigured && alerts.length === 0 ? <Text style={[styles.message, { color: palette.mutedText }]}>{loading ? 'Loading alerts...' : 'No historical alerts to show.'}</Text> : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { paddingBottom: 96 },
  title: { marginHorizontal: 12, fontSize: 24, fontWeight: '700' },
  subtitle: { marginHorizontal: 12, fontSize: 12, marginTop: 3 },
  note: { marginHorizontal: 12, marginTop: 7, marginBottom: 8, fontSize: 11, lineHeight: 16 },
  card: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, marginHorizontal: 12, marginTop: 10, padding: 14, borderRadius: 14, borderLeftWidth: 3 },
  unread: { borderLeftWidth: 4 },
  tile: { width: 36, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  body: { flex: 1 },
  cardTitle: { fontSize: 13, fontWeight: '600' },
  severity: { fontSize: 11, fontWeight: '700', marginTop: 4 },
  time: { fontSize: 10, marginTop: 5 },
  readButton: { padding: 4 },
  readText: { fontSize: 11, fontWeight: '600' },
  message: { marginHorizontal: 14, marginVertical: 12, fontSize: 12 },
});
