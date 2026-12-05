import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Pressable, Text, View } from 'react-native';
import Badge from './Badge';
import Button from './Button';
import Card from './Card';
import { getColors, useTheme } from '../constants/theme';
import {
  cancelFiltrationCycle,
  completeFiltrationCycle,
  cycleChange,
  cycleDurationMs,
  formatDuration,
  getFiltrationCycles,
  startFiltrationCycle,
} from '../services/filtrationCycles';
import { useAquasense } from '../services/useAquasense';

function ReadingValue({ value }) {
  return value == null || value === '' ? '--' : `${Number(value).toFixed(1)} ADC`;
}

export default function FiltrationCycleSection() {
  const { dark } = useTheme();
  const colors = getColors(dark);
  const {
    connectionMode,
    bleStatus,
    activeLatest,
    bleCycleState,
    cycleNotification,
    clearCycleNotification,
    isAdmin,
  } = useAquasense();
  const [cycles, setCycles] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const isOfflineMode = connectionMode !== 'wifi_online';

  const refresh = useCallback(async () => {
    try {
      setCycles(await getFiltrationCycles({ preferOffline: connectionMode === 'bluetooth_offline' }));
      setError('');
    } catch (e) {
      setError(e?.message || 'Could not load filtration cycles.');
    } finally {
      setLoading(false);
    }
  }, [connectionMode]);

  useEffect(() => {
    const timer = setTimeout(() => { void refresh(); }, 0);
    return () => clearTimeout(timer);
  }, [refresh, bleCycleState]);

  const current = cycles.find((cycle) => cycle.status === 'in_progress');
  const completed = cycles.filter((cycle) => cycle.status === 'completed');
  const changes = completed.map(cycleChange).filter((value) => value != null);
  const durations = completed.map(cycleDurationMs).filter((value) => value != null);
  const averageChange = changes.length ? changes.reduce((sum, value) => sum + value, 0) / changes.length : null;
  const totalDuration = durations.reduce((sum, value) => sum + value, 0);
  const lastCompleted = completed[0];

  const latestAdc = activeLatest?.turbidity_value ?? null;
  const actionOptions = {
    isAdmin,
    offlineMode: isOfflineMode,
    latestTurbidity: latestAdc,
    keepConnected: bleStatus === 'connected',
  };

  const runAction = async (action) => {
    setBusy(true);
    setError('');
    try {
      await action();
      await refresh();
    } catch (e) {
      setError(e?.message || 'Cycle action failed.');
    } finally {
      setBusy(false);
    }
  };

  const askStart = () => Alert.alert(
    'Start a new cycle?',
    isOfflineMode
      ? 'Start an offline filtration cycle directly on the ESP32-S3 via Bluetooth. It will sync to Supabase when internet returns.'
      : 'Confirm that you have manually returned the water to the filtration system. Sensor changes alone do not start a cycle.',
    [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Start cycle', onPress: () => { void runAction(() => startFiltrationCycle(actionOptions)); } },
    ],
  );

  const askComplete = () => Alert.alert(
    'Stop & complete this cycle?',
    'This stops the active filtration cycle on the ESP32-S3 and records the latest turbidity value.',
    [
      { text: 'Keep running', style: 'cancel' },
      { text: 'Complete', onPress: () => { void runAction(() => completeFiltrationCycle(current.id, actionOptions)); } },
    ],
  );

  const askCancel = () => Alert.alert(
    'Cancel this cycle?',
    'Use this if the cycle was started by mistake. It will remain marked as cancelled in the history.',
    [
      { text: 'Keep cycle', style: 'cancel' },
      { text: 'Cancel cycle', style: 'destructive', onPress: () => { void runAction(() => cancelFiltrationCycle(current.id, actionOptions)); } },
    ],
  );

  return (
    <Card title="Filtration cycles" icon="refresh">
      <Text style={{ color: colors.mutedText, fontSize: 12, lineHeight: 17 }}>
        {!isAdmin
          ? 'Viewer mode is read-only. Sign in with an authorized Admin account to control filtration cycles.'
          : isOfflineMode
          ? 'Offline BLE control active: cycles run directly on the ESP32-S3 and sync when internet returns.'
          : 'Record a cycle when water is manually returned through the filter. Sensor readings never count as cycles by themselves.'}
      </Text>

      {cycleNotification ? (
        <View style={{
          marginTop: 10,
          padding: 10,
          borderRadius: 10,
          backgroundColor: cycleNotification.type === 'completed' ? colors.successBg : colors.softBlue,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
        }}>
          <Text style={{
            flex: 1,
            fontSize: 12,
            fontWeight: '600',
            color: cycleNotification.type === 'completed' ? colors.success : colors.link,
          }}>
            {cycleNotification.message}
          </Text>
          <Pressable onPress={clearCycleNotification} accessibilityRole="button">
            <Text style={{ fontSize: 11, fontWeight: '600', color: colors.mutedText }}>Dismiss</Text>
          </Pressable>
        </View>
      ) : null}

      <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
        <View style={{ flex: 1, backgroundColor: colors.surface, borderRadius: 12, padding: 11 }}>
          <Text style={{ color: colors.mutedText, fontSize: 11 }}>Current cycle</Text>
          <Text style={{ color: colors.textStrong, fontWeight: '700', marginTop: 4 }}>{current ? `Cycle #${current.cycle_number}` : 'None active'}</Text>
        </View>
        <View style={{ flex: 1, backgroundColor: colors.surface, borderRadius: 12, padding: 11 }}>
          <Text style={{ color: colors.mutedText, fontSize: 11 }}>Completed cycles</Text>
          <Text style={{ color: colors.textStrong, fontWeight: '700', marginTop: 4 }}>{completed.length}</Text>
        </View>
      </View>
      <Text style={{ color: colors.text, fontSize: 12, marginTop: 12 }}>
        Status: {current ? `In progress (${current.source_mode === 'ble_offline' ? 'BLE Offline' : 'Online'})` : loading ? 'Loading cycles' : 'Ready to start'}
      </Text>
      {current ? (
        <Text style={{ color: colors.mutedText, fontSize: 12, marginTop: 4 }}>
          Started {new Date(current.started_at).toLocaleString()} - initial {ReadingValue({ value: current.initial_turbidity })}
        </Text>
      ) : null}
      {lastCompleted ? <Text style={{ color: colors.mutedText, fontSize: 12, marginTop: 4 }}>Last completed {new Date(lastCompleted.completed_at).toLocaleString()}</Text> : null}
      {error ? <Text style={{ color: colors.danger, fontSize: 12, marginTop: 10 }}>{error}</Text> : null}
      {isAdmin && current ? (
        <View style={{ gap: 8, marginTop: 12 }}>
          <Button title={busy ? 'Updating…' : 'Stop & Complete Cycle'} icon="check" onPress={askComplete} disabled={busy} />
          <Button title="Cancel Incorrect Cycle" onPress={askCancel} variant="ghost" disabled={busy} />
        </View>
      ) : isAdmin ? (
        <Button title={busy ? 'Starting…' : 'Start New Cycle'} icon="refresh" onPress={askStart} disabled={busy || loading} style={{ marginTop: 12 }} />
      ) : null}

      <View style={{ marginTop: 18 }}>
        <Text style={{ color: colors.textStrong, fontWeight: '700', fontSize: 13 }}>Filtration statistics</Text>
        <Text style={{ color: colors.mutedText, fontSize: 12, marginTop: 7 }}>Average raw ADC change: {averageChange == null ? '--' : `${averageChange > 0 ? '+' : ''}${averageChange.toFixed(1)} ADC`}</Text>
        <Text style={{ color: colors.mutedText, fontSize: 12, marginTop: 4 }}>Total filtration duration: {formatDuration(totalDuration)}</Text>
        <Text style={{ color: colors.mutedText, fontSize: 11, lineHeight: 16, marginTop: 6 }}>A best turbidity improvement cannot be identified until sensor direction and thresholds are calibrated. ADC change does not indicate drinking-water safety.</Text>
      </View>

      <View style={{ marginTop: 16 }}>
        <Text style={{ color: colors.textStrong, fontWeight: '700', fontSize: 13 }}>Cycle history</Text>
        {!cycles.length && !loading ? <Text style={{ color: colors.mutedText, fontSize: 12, marginTop: 8 }}>{error ? 'Cycle history is unavailable.' : 'No cycles have been recorded yet.'}</Text> : null}
        {cycles.slice(0, 10).map((cycle) => {
          const change = cycleChange(cycle);
          const duration = cycleDurationMs(cycle);
          return (
            <View key={cycle.id} style={{ borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 10, marginTop: 10 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <Text style={{ color: colors.textStrong, fontWeight: '600', fontSize: 12 }}>
                  Cycle #{cycle.cycle_number} - {cycle.status.replace('_', ' ')}
                </Text>
                {cycle.source_mode === 'ble_offline' && !cycle.synced ? (
                  <Badge text="Offline · pending sync" tone="yellow" />
                ) : null}
              </View>
              <Text style={{ color: colors.mutedText, fontSize: 11, marginTop: 3 }}>Start {new Date(cycle.started_at).toLocaleString()}</Text>
              {cycle.completed_at ? <Text style={{ color: colors.mutedText, fontSize: 11, marginTop: 3 }}>Complete {new Date(cycle.completed_at).toLocaleString()} - {formatDuration(duration)}</Text> : null}
              <Text style={{ color: colors.mutedText, fontSize: 11, marginTop: 3 }}>Initial {ReadingValue({ value: cycle.initial_turbidity })} - final {ReadingValue({ value: cycle.final_turbidity })} - change {change == null ? '--' : `${change > 0 ? '+' : ''}${change.toFixed(1)} ADC`}</Text>
            </View>
          );
        })}
      </View>
    </Card>
  );
}
