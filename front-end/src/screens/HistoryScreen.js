import React, { useEffect, useState } from 'react';
import { View, Text, ScrollView, Pressable, StyleSheet } from 'react-native';
import Badge from '../components/Badge';
import TurbidityChart from '../components/TurbidityChart';
import { TOP } from '../components/Header';
import { colors, getColors, shadow, useTheme } from '../constants/theme';
import { getReadings, isBackendConfigured } from '../services/supabase';
import { useAquasense } from '../services/useAquasense';

const PERIODS = ['Day', 'Week', 'Month'];
function periodStart(period) {
  const date = new Date();
  if (period === 'Day') date.setHours(0, 0, 0, 0);
  else if (period === 'Week') date.setDate(date.getDate() - 7);
  else date.setMonth(date.getMonth() - 1);
  return date.toISOString();
}

export default function HistoryScreen() {
  const { dark } = useTheme();
  const palette = getColors(dark);
  const { readings: liveReadings } = useAquasense();
  const [period, setPeriod] = useState('Day');
  const [records, setRecords] = useState([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let active = true;
    let fetching = false;
    const load = async () => {
      if (fetching) return;
      fetching = true;
      try {
        const rows = await getReadings({ from: periodStart(period) });
        if (active) { setRecords(rows); setError(''); }
      } catch (e) {
        if (active) setError(e?.message || 'Could not load reading history.');
      } finally {
        fetching = false;
        if (active) setLoading(false);
      }
    };
    void load();
    const timer = setInterval(() => { void load(); }, 60000);
    return () => { active = false; clearInterval(timer); };
  }, [period]);

  useEffect(() => {
    const start = Date.parse(periodStart(period));
    const recent = liveReadings.filter((row) => Date.parse(row.created_at) >= start);
    if (!recent.length) return;
    const timer = setTimeout(() => {
      setRecords((current) => {
        const merged = new Map(current.map((row) => [String(row.id), row]));
        for (const row of recent) merged.set(String(row.id), row);
        if (merged.size === current.length) return current;
        return [...merged.values()].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
      });
    }, 0);
    return () => clearTimeout(timer);
  }, [liveReadings, period]);

  const ascending = [...records].reverse();
  const values = records.map((r) => Number(r.turbidity_value)).filter(Number.isFinite);
  const average = values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
  const highest = values.length ? Math.max(...values) : null;
  const graphRecords = ascending.length <= 24
    ? ascending
    : Array.from({ length: 24 }, (_, index) => ascending[Math.round(index * (ascending.length - 1) / 23)]);
  const graph = graphRecords.map((r) => {
    const date = new Date(r.created_at);
    const label = period === 'Day'
      ? date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
      : period === 'Week'
        ? date.toLocaleDateString([], { weekday: 'short' })
        : date.toLocaleDateString([], { month: 'short', day: 'numeric' });
    return { label, timestamp: r.created_at, value: Number(r.turbidity_value) };
  });
  const visibleRecords = records.slice(0, 500);

  return (
    <ScrollView style={[styles.screen, { backgroundColor: palette.background }]} contentContainerStyle={[styles.content, { paddingTop: TOP + 28 }]} showsVerticalScrollIndicator={false}>
      <Text style={[styles.title, { color: palette.textStrong }]}>Reading History</Text>
      <Text style={[styles.subtitle, { color: palette.mutedText }]}>Turbidity measurements · raw ADC counts</Text>
      <View style={[styles.card, shadow, { backgroundColor: palette.card }]}>
        <Text style={[styles.cardTitle, { color: palette.textStrong }]}>Date range</Text>
        <View style={styles.periodRow}>{PERIODS.map((p) => <Pressable key={p} onPress={() => setPeriod(p)} accessibilityRole="button" accessibilityState={{ selected: period === p }} style={[styles.periodBtn, period === p && styles.periodBtnActive, { backgroundColor: period === p ? palette.primary : palette.surface }]}><Text style={[styles.periodText, { color: period === p ? '#fff' : palette.mutedText }]}>{p}</Text></Pressable>)}</View>
      </View>
      <View style={[styles.card, shadow, { backgroundColor: palette.card }]}>
        <Text style={[styles.cardTitle, { color: palette.textStrong }]}>Turbidity trend</Text>
        <Text style={[styles.cardSub, { color: palette.mutedText }]}>{error || (!isBackendConfigured ? 'Set app environment to connect' : `${records.length} readings · ${period.toLowerCase()}`)}</Text>
        {graph.length > 1 ? <TurbidityChart data={graph} /> : <Text style={[styles.empty, { color: palette.mutedText }]}>{loading ? 'Loading readings…' : 'No readings in this period yet.'}</Text>}
      </View>
      <View style={styles.row}>
        <View style={[styles.statCard, shadow, { backgroundColor: palette.card }]}><Text style={[styles.statLabel, { color: palette.text }]}>Average</Text><Text style={[styles.statValue, { color: palette.primary }]}>{average == null ? '—' : `${average.toFixed(0)} ADC`}</Text></View>
        <View style={[styles.statCard, shadow, { backgroundColor: palette.card }]}><Text style={[styles.statLabel, { color: palette.text }]}>Highest</Text><Text style={[styles.statValue, { color: '#F5A800' }]}>{highest == null ? '—' : `${highest.toFixed(0)} ADC`}</Text></View>
      </View>
      <View style={[styles.card, shadow, { backgroundColor: palette.card }]}>
        <Text style={[styles.cardTitle, { color: palette.textStrong }]}>Recorded readings</Text>
        {visibleRecords.map((r) => <View key={r.id} style={styles.tr}><View style={{ flex: 1 }}><Text style={[styles.td, { color: palette.text }]}>{new Date(r.created_at).toLocaleString()}</Text></View><Text style={[styles.td, { color: palette.text }]}>{Number(r.turbidity_value).toFixed(0)} ADC</Text><Badge text={r.water_status} tone={r.water_status === 'Good' ? 'green' : r.water_status === 'Poor' ? 'red' : r.water_status === 'Warning' ? 'yellow' : 'blue'} /></View>)}
        {records.length > visibleRecords.length && <Text style={[styles.empty, { color: palette.mutedText }]}>Showing the latest {visibleRecords.length} readings. Statistics and trend use all {records.length} readings in this period.</Text>}
        {!records.length && !loading && <Text style={[styles.empty, { color: palette.mutedText }]}>No records to show.</Text>}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background }, content: { paddingBottom: 96 },
  title: { marginHorizontal: 12, fontSize: 24, fontWeight: '700', color: '#000' }, subtitle: { marginHorizontal: 12, fontSize: 11, color: colors.text, marginTop: 2 },
  card: { marginHorizontal: 12, marginTop: 12, backgroundColor: colors.card, borderRadius: 16, padding: 14 }, cardTitle: { fontSize: 13, fontWeight: '600', color: colors.text }, cardSub: { fontSize: 11, color: colors.muted, marginTop: 3 },
  periodRow: { flexDirection: 'row', gap: 10, marginTop: 10, alignItems: 'stretch' }, periodBtn: { flex: 1, minWidth: 0, height: 40, paddingHorizontal: 8, borderRadius: 9, backgroundColor: '#E4E4E7', alignItems: 'center', justifyContent: 'center' }, periodBtnActive: { backgroundColor: colors.primary }, periodText: { fontSize: 12, lineHeight: 16, textAlign: 'center', includeFontPadding: false, color: colors.muted },
  row: { flexDirection: 'row', gap: 12, marginHorizontal: 12, marginTop: 12 }, statCard: { flex: 1, backgroundColor: colors.card, borderRadius: 16, padding: 14 }, statLabel: { fontSize: 11, color: colors.text }, statValue: { fontSize: 18, fontWeight: '700', marginTop: 4 },
  tr: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 12, paddingTop: 10, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.muted }, td: { fontSize: 11, color: colors.text }, empty: { fontSize: 12, color: colors.muted, paddingVertical: 18 },
});
