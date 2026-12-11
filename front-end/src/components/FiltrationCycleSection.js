import React, { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Button from './Button';
import Card from './Card';
import { useThemedDialog } from './ThemedDialog';
import { getColors, useTheme } from '../constants/theme';
import {
  getFiltrationCycles,
  startFiltrationCycle,
  completeFiltrationCycle,
} from '../services/filtrationCycles';
import { useAquasense } from '../services/useAquasense';
import { useDevice } from '../services/deviceContext';
import { filterDeviceRecords } from '../services/deviceScope';
import {
  calculateCycleProgress,
  getValidCompletedCycles,
  getValidInProgressCycles,
} from '../services/filtrationCycleRecords';
import { classifyDataError } from '../services/networkErrors';
import { normalizeNtuValue } from '../services/ntuMeasurements';

export default function FiltrationCycleSection() {
  const showDialog = useThemedDialog();
  const { dark } = useTheme();
  const colors = getColors(dark);
  const {
    connectionMode,
    offlineModeEnabled,
    bleStatus,
    bleCycleState,
    isOwner,
    activeDeviceId,
    activeLatest,
  } = useAquasense();
  const { activeDevice } = useDevice();
  const [cycles, setCycles] = useState([]);
  const [cyclesDeviceId, setCyclesDeviceId] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [busyDeviceId, setBusyDeviceId] = useState('');
  const [loadError, setLoadError] = useState('');
  const [actionError, setActionError] = useState('');

  const requestIdRef = React.useRef(0);
  const activeDeviceIdRef = React.useRef(activeDeviceId);
  const isOwnerRef = React.useRef(isOwner);
  const actionInFlightRef = React.useRef('');

  useLayoutEffect(() => {
    activeDeviceIdRef.current = activeDeviceId;
    isOwnerRef.current = isOwner;
  }, [activeDeviceId, isOwner]);

  const refresh = useCallback(async () => {
    const requestId = ++requestIdRef.current;
    if (!activeDeviceId) {
      setCycles([]);
      setCyclesDeviceId('');
      setLoading(false);
      setLoadError('');
      return;
    }
    setLoading(true);
    try {
      const next = await getFiltrationCycles({
        deviceId: activeDeviceId,
        preferOffline: offlineModeEnabled || connectionMode !== 'wifi_online',
      });
      if (requestId === requestIdRef.current && activeDeviceIdRef.current === activeDeviceId) {
        setCycles(filterDeviceRecords(next, activeDeviceId));
        setCyclesDeviceId(activeDeviceId);
        setLoadError('');
      }
    } catch (error) {
      if (requestId === requestIdRef.current && activeDeviceIdRef.current === activeDeviceId) {
        const dataError = classifyDataError(error);
        console.error('[Data] Filtration-cycle request failed', {
          kind: dataError.kind,
          code: error?.code || '',
          status: Number(error?.status || error?.context?.status || 0),
        });
        setLoadError(dataError.message);
      }
    } finally {
      if (requestId === requestIdRef.current && activeDeviceIdRef.current === activeDeviceId) {
        setLoading(false);
      }
    }
  }, [activeDeviceId, connectionMode, offlineModeEnabled]);

  useEffect(() => {
    const timer = setTimeout(() => { void refresh(); }, 0);
    return () => clearTimeout(timer);
  }, [refresh, bleCycleState]);

  const visibleCycles = cyclesDeviceId === activeDeviceId
    ? filterDeviceRecords(cycles, activeDeviceId)
    : [];
  const cyclesLoaded = cyclesDeviceId === activeDeviceId;
  const visibleLoading = Boolean(activeDeviceId && (
    !loadError && (loading || !cyclesLoaded)
  ));
  const visibleBusy = busyDeviceId === activeDeviceId && busy;
  const completedRecords = visibleCycles.filter((cycle) => cycle.status === 'completed');
  const completed = getValidCompletedCycles(completedRecords, activeDeviceId);
  const activeRecords = visibleCycles.filter((cycle) => cycle.status === 'in_progress');
  const activeCycles = getValidInProgressCycles(activeRecords, activeDeviceId);
  const activeCycle = activeCycles.length === 1 && activeRecords.length === 1
    ? activeCycles[0]
    : null;
  const hasInvalidActiveCycle = activeCycles.length > 1 || activeRecords.length > activeCycles.length;

  const configuredTarget = Number(activeDevice?.total_cycles);
  const validConfiguredTarget = Number.isSafeInteger(configuredTarget) && configuredTarget > 0
    ? configuredTarget
    : null;
  const estimatedTarget = validConfiguredTarget;
  const estimatedAdditional = !visibleLoading && cyclesLoaded && estimatedTarget
    ? Math.max(0, estimatedTarget - completed.length)
    : null;
  const activeProgress = calculateCycleProgress(completed.length, estimatedTarget);

  if (!activeDeviceId) {
    return (
      <Card>
        <Text style={[styles.title, { color: colors.textStrong }]}>Filtration Cycle</Text>
        <Text style={[styles.note, { color: colors.mutedText }]}>
          Register an AquaSense device to track filtration cycles.
        </Text>
      </Card>
    );
  }

  const runAction = async (action) => {
    const deviceId = activeDeviceId;
    if (!deviceId || activeDeviceIdRef.current !== deviceId) return;
    if (!isOwnerRef.current) {
      setActionError('Verified Owner access is required.');
      return;
    }
    if (actionInFlightRef.current === deviceId) return;
    actionInFlightRef.current = deviceId;
    setBusyDeviceId(deviceId);
    setBusy(true);
    setActionError('');
    try {
      await action();
      await refresh();
    } catch (error) {
      setActionError(error?.message || 'The filtration cycle action failed.');
      await refresh();
    } finally {
      setBusy(false);
      actionInFlightRef.current = '';
    }
  };

  const startCycle = async () => {
    if (!activeDeviceId) throw new Error('Select an authorized device first.');
    if (activeRecords.length) {
      throw new Error('An active cycle is already recorded. Refresh cycle data before starting another.');
    }
    await startFiltrationCycle({
      deviceId: activeDeviceId,
      isOwner,
      offlineMode: offlineModeEnabled || connectionMode !== 'wifi_online',
      keepConnected: bleStatus === 'connected',
      latestTurbidity: normalizeNtuValue(activeLatest?.ntu_value),
    });
  };

  const confirmCompletion = () => {
    if (!activeCycle || !isOwner || visibleBusy || visibleLoading || hasInvalidActiveCycle) return;
    showDialog(
      'Complete filtration cycle?',
      'Confirm that you manually finished this filtration cycle.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Complete Cycle',
          onPress: () => {
            void runAction(() => completeFiltrationCycle(activeCycle.id, {
              deviceId: activeDeviceId,
              isOwner,
              offlineMode: offlineModeEnabled || connectionMode !== 'wifi_online',
              keepConnected: bleStatus === 'connected',
              latestTurbidity: normalizeNtuValue(activeLatest?.ntu_value),
            }));
          },
        },
      ],
    );
  };

  const completedValue = visibleLoading
    ? '…'
    : !cyclesLoaded
      ? '--'
      : String(completed.length);
  const estimateValue = visibleLoading
    ? '…'
    : estimatedAdditional === null
      ? '--'
      : String(estimatedAdditional);

  return (
    <Card>
      <View style={styles.headerRow}>
        <Text style={[styles.title, { color: colors.textStrong }]}>Filtration Cycle</Text>
        <View style={[
          styles.statusBadge,
          { backgroundColor: activeCycle ? colors.successBg : colors.neutralBg },
        ]}>
          <Text style={[
            styles.statusText,
            { color: activeCycle ? colors.success : colors.link },
          ]}>
            {activeCycle ? 'In Progress' : 'Ready'}
          </Text>
        </View>
      </View>

      {!activeCycle ? (
        <>
          <View style={styles.statsRow}>
            <View style={[styles.statBox, { borderColor: colors.border, backgroundColor: colors.surface }]}>
              <Text style={[styles.statLabel, { color: colors.mutedText }]}>Completed cycles</Text>
              <Text style={[styles.statValue, { color: colors.textStrong }]}>{completedValue}</Text>
            </View>
            {estimatedTarget !== null ? (
              <View style={[styles.statBox, { borderColor: colors.border, backgroundColor: colors.surface }]}>
                <Text style={[styles.statLabel, { color: colors.mutedText }]}>Cycles remaining to target</Text>
                <Text style={[styles.statValue, { color: colors.textStrong }]}>{estimateValue}</Text>
              </View>
            ) : null}
          </View>

          {estimatedTarget !== null ? (
            <Text style={[styles.explanation, { color: colors.mutedText }]}>
              Remaining count uses the configured device cycle target. It is not estimated from sensor readings or NTU.
            </Text>
          ) : null}

          {loadError ? (
            <View>
              <Text accessibilityRole="alert" style={[styles.error, { color: colors.danger }]}>
                {loadError}
              </Text>
              <Button
                title={loading ? 'Retrying…' : 'Retry cycle data'}
                icon="refresh"
                variant="ghost"
                height={40}
                style={styles.retryButton}
                loading={loading}
                disabled={loading}
                onPress={() => { void refresh(); }}
              />
            </View>
          ) : null}
          {actionError ? (
            <Text accessibilityRole="alert" style={[styles.error, { color: colors.danger }]}>
              {actionError}
            </Text>
          ) : null}
          {hasInvalidActiveCycle ? (
            <Text accessibilityRole="alert" style={[styles.error, { color: colors.danger }]}>
              Active cycle records are inconsistent. Refresh before continuing.
            </Text>
          ) : null}

          <Button
            title={visibleBusy ? 'Starting…' : 'Start Cycle'}
            icon="refresh"
            loading={visibleBusy}
            onPress={() => { void runAction(startCycle); }}
            disabled={
              !isOwner
              || !activeDeviceId
              || visibleLoading
              || visibleBusy
              || Boolean(loadError)
              || hasInvalidActiveCycle
            }
            height={44}
          />
        </>
      ) : (
        <>
          <View style={styles.activeRow}>
            <View>
              <Text style={[styles.activeLabel, { color: colors.mutedText }]}>Current cycle</Text>
              <Text style={[styles.cycleNumber, { color: colors.textStrong }]}>
                {String(activeCycle.cycle_number).padStart(2, '0')}
              </Text>
            </View>
            {activeProgress !== null ? (
              <Text style={[styles.progressValue, { color: colors.textStrong }]}>
                {`${activeProgress}%`}
              </Text>
            ) : null}
          </View>
          {activeProgress !== null ? (
            <View style={[styles.progressTrack, { backgroundColor: colors.trackBg }]}>
              <View
                style={[
                  styles.progressFill,
                  {
                    width: `${activeProgress}%`,
                    backgroundColor: colors.accent,
                  },
                ]}
              />
            </View>
          ) : null}

          {actionError ? (
            <Text accessibilityRole="alert" style={[styles.error, { color: colors.danger }]}>
              {actionError}
            </Text>
          ) : null}
          <Button
            title={visibleBusy ? 'Completing…' : 'Complete Cycle'}
            icon="check"
            loading={visibleBusy}
            onPress={confirmCompletion}
            disabled={!isOwner || visibleBusy || visibleLoading}
            height={44}
          />
        </>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingTop: 14, paddingBottom: 10 },
  title: { fontSize: 15, fontWeight: '700' },
  statusBadge: { borderRadius: 12, paddingHorizontal: 9, paddingVertical: 5 },
  statusText: { fontSize: 11, fontWeight: '700' },
  statsRow: { flexDirection: 'row', gap: 8, marginTop: 2 },
  statBox: { flex: 1, minHeight: 82, borderWidth: 1, borderRadius: 12, padding: 12, justifyContent: 'space-between' },
  statLabel: { fontSize: 11, lineHeight: 15 },
  statValue: { fontSize: 24, fontWeight: '800', marginTop: 8 },
  explanation: { fontSize: 10, lineHeight: 15, marginTop: 8, marginBottom: 10 },
  error: { fontSize: 11, lineHeight: 16, marginBottom: 8 },
  retryButton: { alignSelf: 'flex-start', marginBottom: 8, paddingHorizontal: 12 },
  activeRow: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', marginTop: 4 },
  activeLabel: { fontSize: 11 },
  cycleNumber: { fontSize: 28, lineHeight: 34, fontWeight: '800', marginTop: 2 },
  progressValue: { fontSize: 20, lineHeight: 26, fontWeight: '800' },
  progressTrack: { height: 7, borderRadius: 4, overflow: 'hidden', marginTop: 10, marginBottom: 14 },
  progressFill: { height: '100%', borderRadius: 4 },
});
