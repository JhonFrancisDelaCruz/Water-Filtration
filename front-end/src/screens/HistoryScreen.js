import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, ScrollView, Pressable, TextInput, StyleSheet } from 'react-native';
import Button from '../components/Button';
import TurbidityChart from '../components/TurbidityChart';
import NoDeviceState from '../components/NoDeviceState';
import { useSafeTopInset } from '../components/Header';
import { useThemedDialog } from '../components/ThemedDialog';
import { getColors, shadow, useTheme } from '../constants/theme';
import {
  clearDeviceReadingHistory, getReadingsPage, getRepresentativeReadings, isBackendConfigured,
} from '../services/supabase';
import {
  clearOfflineReadings, queryOfflineReadingsPage, queryOfflineRepresentativeReadings,
} from '../services/offlineStorage';
import { useAquasense } from '../services/useAquasense';
import { useMqtt } from '../services/useMqtt';
import { classifyDataError } from '../services/networkErrors';
import { formatNtuValue, normalizeCalibratedNtuValue } from '../services/ntuMeasurements';
import {
  isValidSensorReading,
  mergeSensorReadings,
} from '../services/sensorReadings';

const FILTERS = [
  { key: 'today', label: 'Today' },
  { key: '7d', label: '7 Days' },
  { key: '30d', label: '30 Days' },
  { key: 'custom', label: 'Custom' },
];
const PAGE_SIZE = 20;
const DAY_MS = 24 * 60 * 60 * 1000;
const MANILA_OFFSET_MS = 8 * 60 * 60 * 1000;
const MANILA_TIME_ZONE = 'Asia/Manila';

function manilaDayStart(timestamp) {
  const manilaDate = new Date(timestamp + MANILA_OFFSET_MS);
  return Date.UTC(
    manilaDate.getUTCFullYear(),
    manilaDate.getUTCMonth(),
    manilaDate.getUTCDate(),
  ) - MANILA_OFFSET_MS;
}

function createPresetRange(filter, now = Date.now()) {
  const todayStart = manilaDayStart(now);
  const daysBeforeToday = filter === '7d' ? 6 : filter === '30d' ? 29 : 0;
  return {
    from: new Date(todayStart - daysBeforeToday * DAY_MS).toISOString(),
    to: new Date(now).toISOString(),
    includeLive: true,
    liveUntil: todayStart + DAY_MS - 1,
  };
}

function parseManilaDate(value, endOfDay = false) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  const utcDate = new Date(Date.UTC(year, month, day));
  if (utcDate.getUTCFullYear() !== year || utcDate.getUTCMonth() !== month || utcDate.getUTCDate() !== day) return null;
  const start = Date.UTC(year, month, day) - MANILA_OFFSET_MS;
  return new Date(start + (endOfDay ? DAY_MS - 1 : 0));
}

function ReadingRow({ reading, palette }) {
  const ntu = normalizeCalibratedNtuValue(reading);
  const rawAdc = Number(reading.turbidity_value ?? reading.raw_adc);
  const hasAdc = Number.isInteger(rawAdc) && rawAdc >= 0 && rawAdc <= 4095;
  return (
    <View style={[styles.readingRow, { borderTopColor: palette.divider }]}>
      <View style={styles.readingDetails}>
        <Text style={[styles.readingDate, { color: palette.text }]}>
          {new Date(reading.created_at).toLocaleString([], {
            timeZone: MANILA_TIME_ZONE,
            year: 'numeric',
            month: 'short',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
          })}
        </Text>
        <View style={styles.badgeGroup}>
          <Text style={[styles.measurementStatus, { color: palette.mutedText }]}>
            {ntu === null ? 'Raw sensor signal · NTU not calibrated' : 'Raw ADC with calibrated NTU available'}
          </Text>
        </View>
      </View>
      <Text style={[styles.readingValue, { color: palette.primary }]}>
        {hasAdc ? `${rawAdc.toLocaleString()} ADC` : formatNtuValue(ntu)}
      </Text>
    </View>
  );
}

export default function HistoryScreen({ onRegisterDevice }) {
  const { dark } = useTheme();
  const showDialog = useThemedDialog();
  const palette = getColors(dark);
  const topInset = useSafeTopInset();
  const { clear: clearMqttReadings } = useMqtt();
  const {
    activeDeviceId,
    isOwner,
    readings: cloudLiveReadings,
    bleReadings,
    wifiApReadings,
    offlineReadings,
    offlineModeEnabled,
    backendStatus,
    refresh,
    clearLiveSensorReadings,
    withOfflineSyncPaused,
  } = useAquasense();
  const [manualSource, setManualSource] = useState(null);
  const cloudUnavailableReason = !isBackendConfigured
    ? 'Cloud history is unavailable because Supabase is not configured.'
    : offlineModeEnabled
      ? 'Cloud history is disabled while Offline Mode is on. Local history remains available.'
      : backendStatus === 'connecting'
        ? 'Connecting to cloud history…'
        : backendStatus !== 'connected' && backendStatus !== 'reconnecting'
          ? 'Cloud history is temporarily unavailable. Check your internet connection; local history remains available.'
          : '';
  const forcedOffline = offlineModeEnabled || !isBackendConfigured
    || (backendStatus !== 'connected' && backendStatus !== 'reconnecting');
  const source = forcedOffline ? 'offline' : manualSource ?? 'cloud';
  const liveReadings = source === 'offline'
    ? mergeSensorReadings(offlineReadings, wifiApReadings, bleReadings)
    : cloudLiveReadings;
  const [nowMs, setNowMs] = useState(0);
  const [filter, setFilter] = useState('today');
  const [queryRange, setQueryRange] = useState(null);
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [rangeError, setRangeError] = useState('');
  const [viewAll, setViewAll] = useState(false);
  const [page, setPage] = useState(0);
  const [records, setRecords] = useState([]);
  const [trendRecords, setTrendRecords] = useState([]);
  const [recordsDeviceId, setRecordsDeviceId] = useState('');
  const [recordsQueryKey, setRecordsQueryKey] = useState('');
  const [errorDeviceId, setErrorDeviceId] = useState('');
  const [totalCount, setTotalCount] = useState(0);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [retryToken, setRetryToken] = useState(0);
  const [historyRetrying, setHistoryRetrying] = useState(false);
  const [cloudRetrying, setCloudRetrying] = useState(false);
  const [clearingHistory, setClearingHistory] = useState(false);
  const [clearHistoryNotice, setClearHistoryNotice] = useState('');
  const [clearHistoryFailed, setClearHistoryFailed] = useState(false);
  const queryKey = activeDeviceId && queryRange
    ? JSON.stringify([
      activeDeviceId,
      source,
      queryRange.from,
      queryRange.to,
      queryRange.includeLive,
      queryRange.liveUntil,
      viewAll,
      page,
    ])
    : '';
  const scopedRecords = useMemo(
    () => recordsDeviceId === activeDeviceId && recordsQueryKey === queryKey ? records : [],
    [activeDeviceId, recordsDeviceId, recordsQueryKey, queryKey, records],
  );
  const visibleTrendRecords = useMemo(
    () => recordsDeviceId === activeDeviceId && recordsQueryKey === queryKey ? trendRecords : [],
    [activeDeviceId, recordsDeviceId, recordsQueryKey, queryKey, trendRecords],
  );
  const visibleError = activeDeviceId && errorDeviceId === activeDeviceId ? error : '';
  const visibleLoading = Boolean(activeDeviceId && queryRange && !visibleError && (
    recordsDeviceId !== activeDeviceId
    || recordsQueryKey !== queryKey
    || (loading && !records.length && !trendRecords.length)
  ));
  const visibleTotalCount = recordsDeviceId === activeDeviceId && recordsQueryKey === queryKey
    ? totalCount
    : 0;

  useEffect(() => {
    const timer = setTimeout(() => setQueryRange(createPresetRange('today')), 0);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    const updateTime = () => {
      const now = Date.now();
      setNowMs(now);
      setQueryRange((current) => {
        if (!current || filter === 'custom') return current;
        const nextRange = createPresetRange(filter, now);
        return current.from === nextRange.from ? current : nextRange;
      });
    };
    const initial = setTimeout(updateTime, 0);
    const timer = setInterval(updateTime, 15000);
    return () => {
      clearTimeout(initial);
      clearInterval(timer);
    };
  }, [filter]);

  useEffect(() => {
    let active = true;
    const timer = setTimeout(async () => {
      if (!activeDeviceId || !queryRange) {
        if (!activeDeviceId) {
          setRecords([]);
          setTrendRecords([]);
          setRecordsDeviceId('');
          setRecordsQueryKey('');
          setTotalCount(0);
        }
        setError('');
        setLoading(false);
        setHistoryRetrying(false);
        return;
      }

      setLoading(true);
      setError('');
      setErrorDeviceId('');
      const fetchPage = source === 'offline' ? queryOfflineReadingsPage : getReadingsPage;
      const fetchRepresentative = source === 'offline' ? queryOfflineRepresentativeReadings : getRepresentativeReadings;

      try {
        if (viewAll) {
          const result = await fetchPage({
            ...queryRange,
            deviceId: activeDeviceId,
            page,
            pageSize: PAGE_SIZE,
          });
          if (active) {
            setRecords(result.readings);
            setTrendRecords([]);
            setRecordsDeviceId(activeDeviceId);
            setRecordsQueryKey(queryKey);
            setTotalCount(result.totalCount);
            setError('');
            setErrorDeviceId('');
          }
        } else {
          const [latestResult, graphReadings] = await Promise.all([
            fetchPage({ ...queryRange, deviceId: activeDeviceId, page: 0, pageSize: 5 }),
            fetchRepresentative({ ...queryRange, deviceId: activeDeviceId, maxPoints: 60 }),
          ]);
          if (active) {
            setRecords([...latestResult.readings].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)));
            setRecordsDeviceId(activeDeviceId);
            setRecordsQueryKey(queryKey);
            setTrendRecords(graphReadings.flatMap((reading) => {
              const adc = Number(reading.turbidity_value ?? reading.raw_adc);
              return !Number.isInteger(adc) || adc < 0 || adc > 4095 ? [] : [{
                id: reading.id,
                device_reading_id: reading.device_reading_id || reading.id,
                timestamp: reading.created_at,
                value: adc,
                water_status: reading.water_status,
              }];
            }));
            setTotalCount(latestResult.totalCount);
            setError('');
            setErrorDeviceId('');
          }
        }
      } catch (requestError) {
        if (active) {
          const dataError = classifyDataError(requestError);
          console.error('[Data] History request failed', {
            kind: dataError.kind,
            code: requestError?.code || '',
            status: Number(requestError?.status || requestError?.context?.status || 0),
          });
          setErrorDeviceId(activeDeviceId);
          setError(dataError.message);
        }
      } finally {
        if (active) {
          setLoading(false);
          setHistoryRetrying(false);
        }
      }
    }, 0);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [activeDeviceId, queryKey, queryRange, viewAll, page, filter, source, offlineReadings.length, retryToken]);

  const trendData = useMemo(() => {
    if (!queryRange) return [];
    const queryEnd = Date.parse(queryRange.to);
    const rangeStart = Date.parse(queryRange.from);
    const displayEnd = queryRange.includeLive
      ? Math.max(queryEnd, Math.min(queryRange.liveUntil, nowMs))
      : queryEnd;

    const points = new Map(visibleTrendRecords.map((reading) => [
      String(reading.device_reading_id || reading.id),
      reading,
    ]));
    if (queryRange.includeLive && nowMs > 0) {
      liveReadings.forEach((reading) => {
        const time = Date.parse(reading.created_at);
        if (Number.isFinite(time)
          && time >= rangeStart
          && time <= displayEnd
          && isValidSensorReading(reading, nowMs)) {
          const adc = Number(reading.turbidity_value ?? reading.raw_adc);
          if (!Number.isInteger(adc) || adc < 0 || adc > 4095) return;
          const identity = String(reading.device_reading_id || reading.reading_id || reading.id);
          const existing = points.get(identity);
          if (existing && Date.parse(existing.timestamp) > time) return;
          points.set(identity, {
            id: reading.id,
            device_reading_id: identity,
            timestamp: reading.created_at,
            value: adc,
            water_status: reading.water_status,
          });
        }
      });
    }

    const singleDayRange = manilaDayStart(rangeStart) === manilaDayStart(displayEnd);
    return [...points.values()]
      .filter((point) => {
        const time = Date.parse(point.timestamp);
        return Number.isFinite(time)
          && time >= rangeStart
          && time <= displayEnd
          && Number.isFinite(point.value)
          && point.value >= 0
          && point.value <= 4095;
      })
      .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp) || String(a.id).localeCompare(String(b.id)))
      .map((point) => {
        const date = new Date(point.timestamp);
        return {
          ...point,
          label: singleDayRange
            ? date.toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
              timeZone: MANILA_TIME_ZONE,
            })
            : date.toLocaleDateString([], {
              month: 'short',
              day: 'numeric',
              timeZone: MANILA_TIME_ZONE,
            }),
        };
      });
  }, [visibleTrendRecords, liveReadings, queryRange, nowMs]);
  const visibleRecords = useMemo(() => {
    if (!queryRange) return [];
    const rangeStart = Date.parse(queryRange.from);
    const queryEnd = Date.parse(queryRange.to);
    const displayEnd = queryRange.includeLive
      ? Math.max(queryEnd, Math.min(queryRange.liveUntil, nowMs))
      : queryEnd;
    const inRange = (reading) => {
      const time = Date.parse(reading.created_at);
      return Number.isFinite(time) && time >= rangeStart && time <= displayEnd;
    };
    const byId = new Map(scopedRecords.filter(inRange).map((reading) => [String(reading.id), reading]));
    if (!viewAll && queryRange.includeLive) {
      liveReadings.forEach((reading) => {
        const time = Date.parse(reading.created_at);
        if (Number.isFinite(time)
          && time > queryEnd
          && time >= rangeStart
          && time <= displayEnd) {
          byId.set(String(reading.id), reading);
        }
      });
    }

    return [...byId.values()]
      .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
      .slice(0, viewAll ? PAGE_SIZE : 5);
  }, [scopedRecords, liveReadings, queryRange, viewAll, nowMs]);
  const startItem = visibleTotalCount ? page * PAGE_SIZE + 1 : 0;
  const endItem = Math.min((page + 1) * PAGE_SIZE, visibleTotalCount);
  const trendDescription = filter === 'today'
    ? 'Raw sensor signal · today (ADC)'
    : filter === 'custom'
      ? 'Raw sensor signal · selected range (ADC)'
      : 'Raw sensor signal · selected range (ADC)';

  const selectFilter = (key) => {
    setFilter(key);
    setPage(0);
    setRecords([]);
    setTrendRecords([]);
    setTotalCount(0);
    setLoading(true);
    setError('');
    setRangeError('');
    if (key === 'custom') {
      setQueryRange(null);
    } else {
      setQueryRange(createPresetRange(key));
    }
  };

  const applyCustomRange = () => {
    const from = parseManilaDate(customFrom);
    const endOfSelectedDay = parseManilaDate(customTo, true);
    if (!from || !endOfSelectedDay) {
      setRangeError('Enter valid dates in YYYY-MM-DD format.');
      setQueryRange(null);
      return;
    }
    if (from.getTime() > endOfSelectedDay.getTime()) {
      setRangeError('The start date must be on or before the end date.');
      setQueryRange(null);
      return;
    }

    const now = Date.now();
    const liveUntil = endOfSelectedDay.getTime();
    const includeLive = liveUntil >= now;
    const to = new Date(Math.min(liveUntil, now));
    setRangeError('');
    setPage(0);
    setRecords([]);
    setTrendRecords([]);
    setTotalCount(0);
    setLoading(true);
    setError('');
    setQueryRange({
      from: from.toISOString(),
      to: to.toISOString(),
      includeLive,
      liveUntil,
    });
  };

  const toggleViewAll = () => {
    setPage(0);
    setViewAll((current) => !current);
  };

  const retryHistory = () => {
    if (!loading) {
      setHistoryRetrying(true);
      setRetryToken((current) => current + 1);
    }
  };

  const retryCloudConnection = async () => {
    if (cloudRetrying) return;
    setCloudRetrying(true);
    try {
      await refresh();
    } finally {
      setCloudRetrying(false);
    }
  };

  const clearHistory = async () => {
    if (!activeDeviceId || !isOwner || clearingHistory || !isBackendConfigured) return;
    setClearingHistory(true);
    setClearHistoryNotice('');
    setClearHistoryFailed(false);
    try {
      const { deletedCount, localClearError } = await withOfflineSyncPaused(
        activeDeviceId,
        async () => {
          const { deletedCount: deleted } = await clearDeviceReadingHistory(activeDeviceId);
          let localErrorMessage = '';
          try {
            await clearOfflineReadings(activeDeviceId);
          } catch (localError) {
            localErrorMessage = localError?.message || 'Local readings could not be removed.';
          }

          clearLiveSensorReadings(activeDeviceId);
          clearMqttReadings();
          setRecords([]);
          setTrendRecords([]);
          setRecordsDeviceId(activeDeviceId);
          setRecordsQueryKey(queryKey);
          setTotalCount(0);
          setError('');
          setErrorDeviceId('');
          await refresh();
          return { deletedCount: deleted, localClearError: localErrorMessage };
        },
      );
      setClearHistoryFailed(Boolean(localClearError));
      setClearHistoryNotice(localClearError
        ? `Supabase cleared ${deletedCount} sensor reading(s), but local history could not be cleared: ${localClearError}`
        : `Cleared ${deletedCount} sensor reading(s) from Supabase and this phone.`);
    } catch (clearError) {
      setClearHistoryFailed(true);
      setClearHistoryNotice(clearError?.message || 'Could not clear sensor history.');
    } finally {
      setClearingHistory(false);
    }
  };

  const confirmClearHistory = () => {
    if (!activeDeviceId || !isOwner || clearingHistory || !isBackendConfigured) return;
    showDialog(
      'Clear all sensor history?',
      'This permanently deletes every sensor reading for this device from Supabase and this phone, not just the selected date range. Alerts and filtration cycles will remain. This cannot be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Clear History', style: 'destructive', onPress: () => { void clearHistory(); } },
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
        <View style={styles.header}>
          <View style={styles.headerText}>
            <Text style={[styles.title, { color: palette.textStrong }]}>Reading History</Text>
            <Text style={[styles.subtitle, { color: palette.mutedText }]}>Historical sensor measurements</Text>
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
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
    >
      <View style={styles.header}>
        <View style={styles.headerText}>
          <Text style={[styles.title, { color: palette.textStrong }]}>
            {viewAll ? 'All Readings' : 'Reading History'}
          </Text>
          <Text style={[styles.subtitle, { color: palette.mutedText }]}>
            {source === 'offline'
              ? 'Cached sensor readings stored on this phone'
              : viewAll
                ? 'Historical sensor measurements'
                : 'Turbidity trends and latest readings'}
          </Text>
        </View>
        <View style={styles.headerActions}>
          {isOwner && (
            <Pressable
              onPress={confirmClearHistory}
              disabled={clearingHistory || !isBackendConfigured}
              accessibilityRole="button"
              accessibilityState={{ disabled: clearingHistory || !isBackendConfigured }}
              style={[
                styles.clearHistoryButton,
                { borderColor: palette.danger },
                (clearingHistory || !isBackendConfigured) && styles.disabledButton,
              ]}
            >
              <Text style={[styles.clearHistoryText, { color: palette.danger }]}>
                {clearingHistory ? 'Clearing…' : 'Clear History'}
              </Text>
            </Pressable>
          )}
          {viewAll && (
            <Pressable onPress={toggleViewAll} accessibilityRole="button" style={styles.backButton}>
              <Text style={[styles.backText, { color: palette.primary }]}>Back</Text>
            </Pressable>
          )}
        </View>
      </View>
      {clearHistoryNotice ? (
        <Text
          accessibilityRole="alert"
          style={[styles.clearHistoryNotice, { color: clearHistoryFailed ? palette.danger : palette.mutedText }]}
        >
          {clearHistoryNotice}
        </Text>
      ) : null}

      <View style={styles.filterSection}>
        <Text style={[styles.filterLabel, { color: palette.mutedText }]}>DATA SOURCE</Text>
        <View style={styles.filterRow}>
          {[
            { key: 'cloud', label: 'Cloud (Supabase)' },
            { key: 'offline', label: `Offline Local (${offlineReadings.length})` },
          ].map((option) => {
            const selected = source === option.key;
            return (
              <Pressable
                key={option.key}
                onPress={() => {
                  setPage(0);
                  setManualSource(option.key);
                }}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                disabled={forcedOffline && option.key === 'cloud'}
                style={[
                  styles.filterButton,
                  { backgroundColor: selected ? palette.buttonBg : palette.card },
                  forcedOffline && option.key === 'cloud' && { opacity: 0.5 },
                ]}
              >
                <Text style={[styles.filterText, { color: selected ? palette.accentText : palette.text }]}>
                  {option.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>
      {forcedOffline ? (
        <View style={styles.cloudUnavailable}>
          <Text style={[styles.cloudUnavailableText, { color: palette.mutedText }]} accessibilityRole="alert">
            {cloudUnavailableReason}
          </Text>
          {!offlineModeEnabled && isBackendConfigured && backendStatus !== 'connecting' ? (
            <Button
              title={cloudRetrying ? 'Reconnecting…' : 'Retry cloud connection'}
              icon="refresh"
              variant="ghost"
              height={40}
              style={styles.retryButton}
              loading={cloudRetrying}
              disabled={cloudRetrying}
              onPress={() => { void retryCloudConnection(); }}
            />
          ) : null}
        </View>
      ) : null}
      {visibleError || historyRetrying ? (
        <View style={styles.errorRetry}>
          {visibleError ? (
            <Text accessibilityRole="alert" style={[styles.errorText, { color: palette.danger }]}>
              {visibleError}
            </Text>
          ) : null}
          <Button
            title={historyRetrying ? 'Retrying…' : 'Retry history'}
            icon="refresh"
            variant="ghost"
            height={40}
            style={styles.retryButton}
            loading={historyRetrying}
            disabled={loading || historyRetrying}
            onPress={retryHistory}
          />
        </View>
      ) : null}

      <View style={styles.filterSection}>
        <Text style={[styles.filterLabel, { color: palette.mutedText }]}>TIME RANGE</Text>
        <View style={styles.filterRow}>
          {FILTERS.map((option) => {
            const selected = filter === option.key;
            return (
              <Pressable
                key={option.key}
                onPress={() => selectFilter(option.key)}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                style={[
                  styles.filterButton,
                  { backgroundColor: selected ? palette.buttonBg : palette.card },
                ]}
              >
                <Text style={[styles.filterText, { color: selected ? palette.accentText : palette.text }]}>
                  {option.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      {filter === 'custom' && (
        <View style={[styles.card, !dark && shadow, { backgroundColor: palette.card, borderColor: palette.border, borderWidth: 1 }]}>
          <Text style={[styles.cardTitle, { color: palette.textStrong }]}>Custom date range</Text>
          <View style={styles.dateFields}>
            <TextInput
              accessibilityLabel="Start date"
              placeholder="Start · YYYY-MM-DD"
              placeholderTextColor={palette.mutedText}
              value={customFrom}
              onChangeText={setCustomFrom}
              maxLength={10}
              keyboardType="numbers-and-punctuation"
              style={[styles.dateInput, { color: palette.text, borderColor: palette.border, backgroundColor: palette.surface }]}
            />
            <TextInput
              accessibilityLabel="End date"
              placeholder="End · YYYY-MM-DD"
              placeholderTextColor={palette.mutedText}
              value={customTo}
              onChangeText={setCustomTo}
              maxLength={10}
              keyboardType="numbers-and-punctuation"
              style={[styles.dateInput, { color: palette.text, borderColor: palette.border, backgroundColor: palette.surface }]}
            />
          </View>
          {rangeError ? <Text style={[styles.errorText, { color: palette.danger }]}>{rangeError}</Text> : null}
          <Pressable
            onPress={applyCustomRange}
            accessibilityRole="button"
            style={[styles.applyButton, { backgroundColor: palette.buttonBg }]}
          >
            <Text style={[styles.applyText, { color: palette.accentText }]}>Apply range</Text>
          </Pressable>
        </View>
      )}

      {!viewAll && (
        <>
          <View style={[styles.card, !dark && shadow, { backgroundColor: palette.card, borderColor: palette.border, borderWidth: 1 }]}>
            <Text style={[styles.cardTitle, { color: palette.textStrong }]}>Turbidity trend</Text>
            <Text style={[styles.cardSub, { color: palette.mutedText }]}>
              {trendDescription}
            </Text>
            {visibleLoading ? (
              <Text style={[styles.message, { color: palette.mutedText }]}>Loading readings...</Text>
            ) : (source === 'cloud' && !isBackendConfigured) ? (
              <Text style={[styles.message, { color: palette.mutedText }]}>Configure Supabase to load history.</Text>
            ) : !queryRange ? (
              <Text style={[styles.message, { color: palette.mutedText }]}>Apply a custom date range to view this trend.</Text>
            ) : trendData.length ? (
              <TurbidityChart
                key={activeDeviceId}
                data={trendData}
                unit="ADC"
                maxValue={4095}
                lineColor="#2563EB"
              />
            ) : visibleError ? (
              <Text style={[styles.message, { color: palette.mutedText }]}>This trend could not be loaded. Retry above.</Text>
            ) : (
              <Text style={[styles.message, { color: palette.mutedText }]}>
                No raw ADC readings in this time range. NTU is never inferred from ADC.
              </Text>
            )}
          </View>

          <View style={[styles.card, !dark && shadow, { backgroundColor: palette.card, borderColor: palette.border, borderWidth: 1 }]}>
            <View style={styles.sectionHeader}>
              <Text style={[styles.cardTitle, { color: palette.textStrong }]}>Latest 5 readings</Text>
              <Pressable onPress={toggleViewAll} accessibilityRole="button" style={styles.viewAllButton}>
                <Text style={[styles.viewAllText, { color: palette.primary }]}>View All</Text>
              </Pressable>
            </View>
            {visibleLoading ? (
              <Text style={[styles.message, { color: palette.mutedText }]}>Loading latest readings...</Text>
            ) : (source === 'cloud' && !isBackendConfigured) ? (
              <Text style={[styles.message, { color: palette.mutedText }]}>Configure Supabase to load readings.</Text>
            ) : !queryRange ? (
              <Text style={[styles.message, { color: palette.mutedText }]}>Apply a custom date range to view readings.</Text>
            ) : visibleRecords.length ? (
              visibleRecords.map((reading) => <ReadingRow key={reading.id} reading={reading} palette={palette} />)
            ) : visibleError ? (
              <Text style={[styles.message, { color: palette.mutedText }]}>These readings could not be loaded. Retry above.</Text>
            ) : (
              <Text style={[styles.message, { color: palette.mutedText }]}>No readings in this time range.</Text>
            )}
          </View>
        </>
      )}

      {viewAll && (
        <View style={[styles.card, !dark && shadow, { backgroundColor: palette.card, borderColor: palette.border, borderWidth: 1 }]}>
          <Text style={[styles.cardTitle, { color: palette.textStrong }]}>Historical readings</Text>
          <Text style={[styles.cardSub, { color: palette.mutedText }]}>
            {visibleLoading
              ? 'Loading...'
              : visibleError
                ? 'History unavailable'
                : `${visibleTotalCount.toLocaleString()} readings`}
          </Text>
          {visibleLoading ? (
            <Text style={[styles.message, { color: palette.mutedText }]}>Loading readings...</Text>
          ) : (source === 'cloud' && !isBackendConfigured) ? (
            <Text style={[styles.message, { color: palette.mutedText }]}>Configure Supabase to load readings.</Text>
          ) : !queryRange ? (
            <Text style={[styles.message, { color: palette.mutedText }]}>Apply a custom date range to view readings.</Text>
          ) : visibleRecords.length ? (
            visibleRecords.map((reading) => <ReadingRow key={reading.id} reading={reading} palette={palette} />)
          ) : visibleError ? (
            <Text style={[styles.message, { color: palette.mutedText }]}>These readings could not be loaded. Retry above.</Text>
          ) : (
            <Text style={[styles.message, { color: palette.mutedText }]}>No readings in this time range.</Text>
          )}

          <View style={styles.pagination}>
            <Pressable
              onPress={() => setPage((current) => Math.max(0, current - 1))}
              disabled={visibleLoading || page === 0 || !queryRange}
              accessibilityRole="button"
              style={[
                styles.pageButton,
                { backgroundColor: palette.surface },
                (visibleLoading || page === 0 || !queryRange) && styles.disabledButton,
              ]}
            >
              <Text style={[styles.pageText, { color: palette.text }]}>Previous</Text>
            </Pressable>
            <Text style={[styles.pageLabel, { color: palette.mutedText }]}>
              {visibleError ? 'History unavailable' : visibleTotalCount ? `${startItem}–${endItem} of ${visibleTotalCount}` : '0 readings'}
            </Text>
            <Pressable
              onPress={() => setPage((current) => current + 1)}
              disabled={visibleLoading || endItem >= visibleTotalCount || !queryRange}
              accessibilityRole="button"
              style={[
                styles.pageButton,
                { backgroundColor: palette.surface },
                (visibleLoading || endItem >= visibleTotalCount || !queryRange) && styles.disabledButton,
              ]}
            >
              <Text style={[styles.pageText, { color: palette.text }]}>Next</Text>
            </Pressable>
          </View>
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { paddingBottom: 96 },
  header: { marginHorizontal: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  headerText: { flex: 1 },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  title: { fontSize: 24, fontWeight: '700' },
  subtitle: { fontSize: 11, marginTop: 2 },
  clearHistoryButton: { paddingHorizontal: 9, paddingVertical: 8, borderRadius: 8, borderWidth: 1 },
  clearHistoryText: { fontSize: 11, fontWeight: '700' },
  clearHistoryNotice: { marginHorizontal: 12, marginTop: 8, fontSize: 11, lineHeight: 16 },
  cloudUnavailable: { marginHorizontal: 12, marginTop: 8 },
  cloudUnavailableText: { fontSize: 11, lineHeight: 16 },
  errorRetry: { marginHorizontal: 12, marginTop: 10 },
  retryButton: { alignSelf: 'flex-start', marginTop: 8, paddingHorizontal: 12 },
  backButton: { paddingHorizontal: 12, paddingVertical: 8 },
  backText: { fontSize: 13, fontWeight: '600' },
  filterSection: { marginHorizontal: 12, marginTop: 18 },
  filterLabel: { fontSize: 10, fontWeight: '700', letterSpacing: 0.8, marginBottom: 8 },
  filterRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  filterButton: { minHeight: 36, paddingHorizontal: 13, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  filterText: { fontSize: 11, fontWeight: '600' },
  card: { marginHorizontal: 12, marginTop: 12, borderRadius: 14, padding: 14 },
  cardTitle: { fontSize: 14, fontWeight: '600' },
  cardSub: { fontSize: 11, marginTop: 3, marginBottom: 8 },
  message: { fontSize: 12, lineHeight: 18, paddingVertical: 14 },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  viewAllButton: { paddingVertical: 4, paddingLeft: 12 },
  viewAllText: { fontSize: 12, fontWeight: '700' },
  readingRow: { minHeight: 58, borderTopWidth: 1, paddingTop: 10, marginTop: 10, flexDirection: 'row', alignItems: 'center', gap: 12 },
  readingDetails: { flex: 1, gap: 7, alignItems: 'flex-start' },
  badgeGroup: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  readingDate: { fontSize: 11 },
  measurementStatus: { alignSelf: 'center', fontSize: 10 },
  readingValue: { fontSize: 13, fontWeight: '700' },
  dateFields: { flexDirection: 'row', gap: 8, marginTop: 12 },
  dateInput: { flex: 1, minWidth: 0, height: 42, borderWidth: 1, borderRadius: 9, paddingHorizontal: 10, fontSize: 11 },
  errorText: { fontSize: 11, marginTop: 8 },
  applyButton: { alignSelf: 'flex-start', marginTop: 12, borderRadius: 9, paddingVertical: 10, paddingHorizontal: 14 },
  applyText: { fontSize: 12, fontWeight: '700' },
  pagination: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6, marginTop: 18 },
  pageButton: { borderRadius: 8, paddingVertical: 9, paddingHorizontal: 11 },
  pageText: { fontSize: 11, fontWeight: '600' },
  pageLabel: { flex: 1, textAlign: 'center', fontSize: 10 },
  disabledButton: { opacity: 0.45 },
});
