import React, { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Button from './Button';
import Card from './Card';
import { useThemedDialog } from './ThemedDialog';
import { getColors, useTheme } from '../constants/theme';
import { normalizeCalibratedNtuValue } from '../services/ntuMeasurements';
import {
  getFiltrationCycles,
  startFiltrationCycle,
  completeFiltrationCycle,
} from '../services/filtrationCycles';
import { useAquasense } from '../services/useAquasense';
import { useDevice } from '../services/deviceContext';
import { filterDeviceRecords } from '../services/deviceScope';
import {
  calculateRemainingCycles,
  getValidCompletedCycles,
  getValidInProgressCycles,
  calculateCycleProgress,
} from '../services/filtrationCycleRecords';
import { classifyDataError } from '../services/networkErrors';

const MAX_VISIBLE_STEPS = 5;

function getVisibleStepNumbers(totalSteps, focusStep) {
  const total = Math.max(totalSteps || 0, focusStep || 0);
  if (total <= 0) return [];
  const count = Math.min(total, MAX_VISIBLE_STEPS);
  const first = Math.max(1, Math.min(focusStep - 2, total - count + 1));
  return Array.from({ length: count }, (_, index) => first + index);
}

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
  const [readyDeviceId, setReadyDeviceId] = useState('');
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

  const configuredTargetValue = activeDevice?.total_cycles;
  const configuredTarget = configuredTargetValue === null
      || configuredTargetValue === undefined
      || configuredTargetValue === ''
    ? null
    : Number(configuredTargetValue);
  const passTarget = Number.isSafeInteger(configuredTarget) && configuredTarget >= 0
    ? configuredTarget
    : null;
  const remainingPasses = passTarget === null
    ? null
    : calculateRemainingCycles(passTarget, completed.length);
  const lastRecordedPass = visibleCycles.reduce((maximum, cycle) => {
    const number = Number(cycle.cycle_number);
    return Number.isSafeInteger(number) && number > maximum ? number : maximum;
  }, 0);
  const nextPassNumber = lastRecordedPass + 1;
  const targetReached = remainingPasses === 0 && !activeCycle && !hasInvalidActiveCycle;
  const progressPercentage = targetReached
    ? 100
    : calculateCycleProgress(completed.length, passTarget);
  const readyForPass = readyDeviceId === activeDeviceId;
  const focusStep = activeCycle
    ? activeCycle.cycle_number
    : targetReached
      ? passTarget
      : nextPassNumber;
  const stepNumbers = getVisibleStepNumbers(passTarget, focusStep);
  const completedPassNumbers = new Set(completed.map((cycle) => cycle.cycle_number));

  useEffect(() => {
    setReadyDeviceId('');
  }, [activeDeviceId]);

  useEffect(() => {
    if (activeCycle || targetReached) setReadyDeviceId('');
  }, [activeCycle, targetReached]);

  if (!activeDeviceId) {
    return (
      <Card>
        <Text style={[styles.title, { color: colors.textStrong }]}>FILTRATION PREDICTOR</Text>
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
      latestTurbidity: normalizeCalibratedNtuValue(activeLatest),
    });
    setReadyDeviceId('');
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
              latestTurbidity: normalizeCalibratedNtuValue(activeLatest),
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
  return (
    <Card>
      <View style={styles.headerRow}>
        <Text style={[styles.title, { color: colors.textStrong }]}>FILTRATION PREDICTOR</Text>
        {activeCycle ? (
          <Text style={[styles.headerStatus, { color: colors.mutedText }]}>IN PROGRESS</Text>
        ) : null}
      </View>

      <View style={styles.countRow}>
        <View style={styles.countCopy}>
          <Text
            accessibilityLabel={targetReached
              ? 'Target reached'
              : remainingPasses === null
                ? 'Pass estimate unavailable'
                : `${remainingPasses} passes remaining to configured target`}
            style={[
              styles.countValue,
              targetReached && styles.targetReached,
              { color: colors.textStrong },
            ]}
          >
            {targetReached ? 'Target Reached' : remainingPasses === null ? '—' : remainingPasses}
          </Text>
          <Text style={[styles.countLabel, { color: colors.mutedText }]}>
            {targetReached
              ? 'Configured pass target met'
              : remainingPasses === null
                ? 'Estimate unavailable'
                : 'passes remaining'}
          </Text>
        </View>
        {passTarget !== null ? (
          <Text style={[styles.targetLabel, { color: colors.mutedText }]}>
            {`of ${passTarget} configured`}
          </Text>
        ) : null}
      </View>

      <View style={styles.progressSection}>
        <View style={styles.progressHeading}>
          <Text style={[styles.progressLabel, { color: colors.mutedText }]}>
            Filtration Progress
          </Text>
          <Text
            accessibilityLabel={progressPercentage === null
              ? 'Progress percentage unavailable'
              : `Filtration progress ${progressPercentage} percent`}
            style={[styles.progressValue, { color: colors.textStrong }]}
          >
            {progressPercentage === null ? '--' : `${progressPercentage}%`}
          </Text>
        </View>
        <View
          accessibilityRole="progressbar"
          accessibilityLabel="Filtration progress"
          accessibilityValue={{
            min: 0,
            max: 100,
            now: progressPercentage === null ? 0 : progressPercentage,
          }}
          style={[styles.progressTrack, { backgroundColor: colors.divider }]}
        >
          <View
            style={[
              styles.progressFill,
              {
                width: `${progressPercentage === null ? 0 : progressPercentage}%`,
                backgroundColor: colors.primary,
              },
            ]}
          />
        </View>
      </View>

      <Text style={[styles.explanation, { color: colors.mutedText }]}>
        {passTarget === null
          ? 'No pass target is configured. The cycle count is not estimated from NTU.'
          : 'Count uses the configured manual-pass target and completed cycle records.'}
      </Text>

      <View style={styles.stepper}>
        {stepNumbers.map((stepNumber, index) => {
          const isCompleted = completedPassNumbers.has(stepNumber);
          const isActive = activeCycle?.cycle_number === stepNumber;
          const isReady = readyForPass && nextPassNumber === stepNumber;
          const isFocused = isCompleted || isActive || isReady;
          const leftStepCompleted = index > 0
            && completedPassNumbers.has(stepNumbers[index - 1]);
          const rightStepCompleted = completedPassNumbers.has(stepNumber);
          return (
            <View key={stepNumber} style={styles.stepGroup}>
              <View style={styles.stepLineRow}>
                <View style={[
                  styles.stepLine,
                  { backgroundColor: leftStepCompleted ? colors.primary : colors.divider },
                  index === 0 && styles.hiddenStepLine,
                ]} />
                <View style={[
                  styles.stepDot,
                  {
                    backgroundColor: isFocused ? colors.primary : colors.softSurface,
                    borderColor: isFocused ? colors.primary : colors.buttonBorder,
                  },
                ]}>
                  <Text style={[
                    styles.stepNumber,
                    { color: isFocused ? colors.accentText : colors.mutedText },
                  ]}>
                    {stepNumber}
                  </Text>
                </View>
                <View style={[
                  styles.stepLine,
                  { backgroundColor: rightStepCompleted ? colors.primary : colors.divider },
                  index === stepNumbers.length - 1 && styles.hiddenStepLine,
                ]} />
              </View>
              <Text style={[
                styles.stepLabel,
                { color: isFocused ? colors.textStrong : colors.mutedText },
              ]}>
                {`Step ${stepNumber}`}
              </Text>
            </View>
          );
        })}
      </View>

      <View style={[styles.subStatus, { borderBottomColor: colors.divider }]}>
        <Text style={[styles.subStatusText, { color: colors.mutedText }]}>
          {visibleLoading ? 'Loading completed passes…' : `${completedValue} completed`}
        </Text>
        <Text style={[styles.subStatusText, styles.subStatusRight, { color: colors.textStrong }]}>
          {activeCycle
            ? `Pass ${activeCycle.cycle_number}${passTarget === null ? '' : ` of ${passTarget}`} · in progress`
            : readyForPass
              ? `Pass ${nextPassNumber} ready to start`
            : targetReached
              ? 'Target reached'
              : `Next · Pass ${nextPassNumber}`}
        </Text>
      </View>

      {activeCycle ? (
        <Text style={[styles.instruction, { color: colors.textStrong }]}>
          Filter the water manually. Do not remove it immediately.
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

      <View style={[styles.divider, { backgroundColor: colors.divider }]} />
      <Button
        title={targetReached
          ? 'Target Reached'
          : visibleBusy
            ? activeCycle ? 'Completing Pass…' : 'Starting Pass…'
            : activeCycle
              ? `Complete Pass ${activeCycle.cycle_number}`
              : nextPassNumber === 1 && !readyForPass
                ? 'Start Cycle'
                : `Start Pass ${nextPassNumber}`}
        loading={visibleBusy}
        onPress={activeCycle
          ? confirmCompletion
          : readyForPass
            ? () => { void runAction(startCycle); }
            : () => { setReadyDeviceId(activeDeviceId); }}
        disabled={
          !isOwner
          || !activeDeviceId
          || visibleLoading
          || visibleBusy
          || Boolean(loadError)
          || hasInvalidActiveCycle
          || targetReached
        }
        height={46}
      />
    </Card>
  );
}

const styles = StyleSheet.create({
  headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingTop: 14, paddingBottom: 12 },
  title: { fontSize: 11, fontWeight: '700', letterSpacing: 1.1 },
  headerStatus: { fontSize: 9, fontWeight: '700', letterSpacing: 0.8 },
  countRow: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', gap: 10 },
  countCopy: { flex: 1 },
  countValue: { fontSize: 38, lineHeight: 44, fontWeight: '700', fontVariant: ['tabular-nums'] },
  targetReached: { fontSize: 24, lineHeight: 30 },
  countLabel: { fontSize: 11, marginTop: 1 },
  targetLabel: { fontSize: 10, paddingBottom: 2, fontVariant: ['tabular-nums'] },
  explanation: { fontSize: 10, lineHeight: 15, marginTop: 6, marginBottom: 18 },
  progressSection: { marginTop: 14, marginBottom: 4 },
  progressHeading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },
  progressLabel: { fontSize: 11, fontWeight: '600' },
  progressValue: { fontSize: 14, fontWeight: '700', fontVariant: ['tabular-nums'] },
  progressTrack: { height: 8, borderRadius: 8, overflow: 'hidden' },
  progressFill: { height: '100%', borderRadius: 8 },
  stepper: { flexDirection: 'row', marginBottom: 16 },
  stepGroup: { flex: 1, minWidth: 0, alignItems: 'center' },
  stepLineRow: { width: '100%', height: 28, flexDirection: 'row', alignItems: 'center' },
  stepLine: { flex: 1, height: 1 },
  hiddenStepLine: { opacity: 0 },
  stepDot: { width: 28, height: 28, borderRadius: 14, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  stepNumber: { fontSize: 10, fontWeight: '700', fontVariant: ['tabular-nums'] },
  stepLabel: { fontSize: 9, lineHeight: 13, marginTop: 5, textAlign: 'center' },
  subStatus: { flexDirection: 'row', justifyContent: 'space-between', gap: 10, borderBottomWidth: 1, paddingBottom: 10 },
  subStatusText: { flex: 1, fontSize: 10, lineHeight: 14, fontVariant: ['tabular-nums'] },
  subStatusRight: { textAlign: 'right' },
  instruction: { fontSize: 12, lineHeight: 18, marginTop: 12 },
  error: { fontSize: 11, lineHeight: 16, marginTop: 10 },
  retryButton: { alignSelf: 'flex-start', marginTop: 8, paddingHorizontal: 12 },
  divider: { height: 1, marginTop: 14, marginBottom: 12 },
});
