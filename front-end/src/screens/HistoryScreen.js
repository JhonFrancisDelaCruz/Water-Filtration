import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, ScrollView, Pressable, TextInput, StyleSheet } from 'react-native';
import Badge from '../components/Badge';
import TurbidityChart from '../components/TurbidityChart';
import { TOP } from '../components/Header';
import { colors, getColors, shadow, useTheme } from '../constants/theme';
import {
  getReadingAverages, getReadingsPage, getRepresentativeReadings, isBackendConfigured,
} from '../services/supabase';
import {
  queryOfflineReadingAverages, queryOfflineReadingsPage, queryOfflineRepresentativeReadings,
} from '../services/offlineStorage';
import { useAquasense } from '../services/useAquasense';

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

function formatAdc(value) {
  const adc = Number(value);
  return Number.isFinite(adc) && adc >= 0 && adc <= 4095
    ? `${adc.toLocaleString(undefined, { maximumFractionDigits: 1 })} ADC`
    : '-- ADC';
}

function statusTone(status) {
  if (status === 'Good') return 'green';
  if (status === 'Poor') return 'red';
  if (status === 'Warning') return 'yellow';
  return 'blue';
}

function ReadingRow({ reading, palette, showSyncState = false }) {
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
          <Badge text={reading.water_status || 'Unknown'} tone={statusTone(reading.water_status)} />
          {showSyncState ? (
            <Badge text={reading.synced ? 'Synced' : 'Pending sync'} tone={reading.synced ? 'green' : 'yellow'} />
          ) : null}
        </View>
      </View>
      <Text style={[styles.readingValue, { color: palette.primary }]}>
        {formatAdc(reading.turbidity_value)}
      </Text>
    </View>
  );
}

export default function HistoryScreen() {
  const { dark } = useTheme();
  const palette = getColors(dark);
  const {
    readings: cloudLiveReadings,
    bleReadings,
    offlineReadings,
    connectionMode,
    unsyncedCount,
    syncStatus,
    syncError,
    syncOfflineData,
    isAdmin,
  } = useAquasense();
  const [manualSource, setManualSource] = useState(null);
  const autoSource = connectionMode === 'wifi_online' && isBackendConfigured ? 'cloud' : 'offline';
  const source = manualSource ?? autoSource;
  const liveReadings = source === 'offline' ? bleReadings : cloudLiveReadings;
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
  const [totalCount, setTotalCount] = useState(0);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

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
      if (!queryRange) {
        setRecords([]);
        setTrendRecords([]);
        setTotalCount(0);
        setError('');
        setLoading(false);
        return;
      }

      setLoading(true);
      setError('');
      const fetchPage = source === 'offline' ? queryOfflineReadingsPage : getReadingsPage;
      const fetchRepresentative = source === 'offline' ? queryOfflineRepresentativeReadings : getRepresentativeReadings;
      const fetchAverages = source === 'offline' ? queryOfflineReadingAverages : getReadingAverages;

      try {
        if (viewAll) {
          const result = await fetchPage({
            ...queryRange,
            page,
            pageSize: PAGE_SIZE,
          });
          if (active) {
            setRecords(result.readings);
            setTotalCount(result.totalCount);
          }
        } else {
          const graphRequest = filter === 'custom'
            ? fetchRepresentative({ ...queryRange, maxPoints: 30 })
            : fetchAverages({
              ...queryRange,
              interval: filter === 'today' ? 'hour' : 'day',
            });
          const [latestResult, averages] = await Promise.all([
            fetchPage({ ...queryRange, page: 0, pageSize: 5 }),
            graphRequest,
          ]);
          if (active) {
            setRecords([...latestResult.readings].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)));
            setTrendRecords(filter === 'custom'
              ? averages.map((reading) => ({
                id: reading.id,
                timestamp: reading.created_at,
                value: Number(reading.turbidity_value),
                water_status: reading.water_status,
                aggregation: 'reading',
              }))
              : averages);
            setTotalCount(latestResult.totalCount);
          }
        }
      } catch (requestError) {
        if (active) setError(requestError?.message || 'Could not load reading history.');
      } finally {
        if (active) setLoading(false);
      }
    }, 0);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [queryRange, viewAll, page, filter, source, offlineReadings.length]);

  const trendData = useMemo(() => {
    if (!queryRange) return [];
    const queryEnd = Date.parse(queryRange.to);
    const rangeStart = Date.parse(queryRange.from);
    const displayEnd = queryRange.includeLive
      ? Math.max(queryEnd, Math.min(queryRange.liveUntil, nowMs))
      : queryEnd;

    if (filter === 'custom') {
      const points = new Map(trendRecords.map((reading) => [String(reading.id), reading]));
      const singleDayRange = manilaDayStart(rangeStart) === manilaDayStart(displayEnd);
      if (queryRange.includeLive) {
        liveReadings.forEach((reading) => {
          const time = Date.parse(reading.created_at);
          const value = Number(reading.turbidity_value);
          if (Number.isFinite(time)
            && time > queryEnd
            && time >= rangeStart
            && time <= displayEnd
            && Number.isFinite(value)
            && value >= 0
            && value <= 4095) {
            points.set(String(reading.id), {
              id: reading.id,
              timestamp: reading.created_at,
              value,
              water_status: reading.water_status,
              aggregation: 'reading',
            });
          }
        });
      }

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
    }

    const buckets = new Map(trendRecords.map((reading) => {
      const time = Date.parse(reading.timestamp);
      return [time, {
        time,
        sum: reading.value * (reading.count || 1),
        count: reading.count || 1,
        sampleTimestamp: reading.sampleTimestamp,
        waterStatus: reading.water_status,
        aggregation: reading.aggregation,
      }];
    }));

    liveReadings.forEach((reading) => {
      const time = Date.parse(reading.created_at);
      const value = Number(reading.turbidity_value);
      if (!Number.isFinite(time)
        || time <= queryEnd
        || time > displayEnd
        || time < rangeStart
        || !Number.isFinite(value)
        || value < 0
        || value > 4095) return;

      const manilaDate = new Date(time + MANILA_OFFSET_MS);
      if (filter === 'today') manilaDate.setUTCMinutes(0, 0, 0);
      else manilaDate.setUTCHours(0, 0, 0, 0);
      const bucketTime = manilaDate.getTime() - MANILA_OFFSET_MS;
      const bucket = buckets.get(bucketTime) || { time: bucketTime, sum: 0, count: 0 };
      bucket.sum += value;
      bucket.count += 1;
      if (!bucket.sampleTimestamp || time > Date.parse(bucket.sampleTimestamp)) {
        bucket.sampleTimestamp = reading.created_at;
        bucket.waterStatus = reading.water_status;
      }
      bucket.aggregation = filter === 'today' ? 'hour' : 'day';
      buckets.set(bucketTime, bucket);
    });

    return [...buckets.values()]
      .sort((a, b) => a.time - b.time)
      .filter((bucket) => bucket.time >= rangeStart && bucket.time <= displayEnd)
      .map((bucket) => {
        const date = new Date(bucket.time);
        return {
          timestamp: date.toISOString(),
          value: bucket.sum / bucket.count,
          count: bucket.count,
          sampleTimestamp: bucket.sampleTimestamp,
          water_status: bucket.waterStatus,
          aggregation: bucket.aggregation,
          label: filter === 'today'
            ? date.toLocaleTimeString([], { hour: 'numeric', timeZone: MANILA_TIME_ZONE })
            : date.toLocaleDateString([], { month: 'short', day: 'numeric', timeZone: MANILA_TIME_ZONE }),
        };
      });
  }, [trendRecords, liveReadings, queryRange, filter, nowMs]);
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
    const byId = new Map(records.filter(inRange).map((reading) => [String(reading.id), reading]));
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
  }, [records, liveReadings, queryRange, viewAll, nowMs]);
  const startItem = totalCount ? page * PAGE_SIZE + 1 : 0;
  const endItem = Math.min((page + 1) * PAGE_SIZE, totalCount);
  const trendDescription = filter === 'today'
    ? 'Hourly average · raw ADC counts'
    : filter === 'custom'
      ? 'Raw readings · raw ADC counts'
      : 'Daily average · raw ADC counts';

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

  return (
    <ScrollView
      style={[styles.screen, { backgroundColor: palette.background }]}
      contentContainerStyle={[styles.content, { paddingTop: TOP + 28 }]}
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
              ? 'Local Bluetooth offline readings stored on this phone'
              : viewAll
                ? 'Historical sensor measurements'
                : 'Turbidity trends and latest readings'}
          </Text>
        </View>
        {viewAll && (
          <Pressable onPress={toggleViewAll} accessibilityRole="button" style={styles.backButton}>
            <Text style={[styles.backText, { color: palette.primary }]}>Back</Text>
          </Pressable>
        )}
      </View>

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
                style={[
                  styles.filterButton,
                  { backgroundColor: selected ? palette.primary : palette.card },
                ]}
              >
                <Text style={[styles.filterText, { color: selected ? '#FFFFFF' : palette.text }]}>
                  {option.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      {isAdmin && unsyncedCount > 0 ? (
        <View style={[styles.card, shadow, { backgroundColor: palette.card }]}>
          <View style={styles.sectionHeader}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.cardTitle, { color: palette.textStrong }]}>
                {syncStatus === 'syncing' ? 'Synchronizing Data…' : `${unsyncedCount} unsynced offline record${unsyncedCount === 1 ? '' : 's'}`}
              </Text>
              <Text style={[styles.cardSub, { color: palette.mutedText, marginBottom: 0 }]}>
                {syncError || 'Offline readings remain separate from cloud records until synced.'}
              </Text>
            </View>
            <Pressable
              onPress={() => { void syncOfflineData(); }}
              disabled={syncStatus === 'syncing'}
              accessibilityRole="button"
              style={[styles.applyButton, { marginTop: 0, backgroundColor: palette.primary }, syncStatus === 'syncing' && styles.disabledButton]}
            >
              <Text style={styles.applyText}>{syncStatus === 'syncing' ? 'Syncing…' : 'Sync Now'}</Text>
            </Pressable>
          </View>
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
                  { backgroundColor: selected ? palette.primary : palette.card },
                ]}
              >
                <Text style={[styles.filterText, { color: selected ? '#FFFFFF' : palette.text }]}>
                  {option.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      {filter === 'custom' && (
        <View style={[styles.card, shadow, { backgroundColor: palette.card }]}>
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
            style={[styles.applyButton, { backgroundColor: palette.primary }]}
          >
            <Text style={styles.applyText}>Apply range</Text>
          </Pressable>
        </View>
      )}

      {!viewAll && (
        <>
          <View style={[styles.card, shadow, { backgroundColor: palette.card }]}>
            <Text style={[styles.cardTitle, { color: palette.textStrong }]}>Turbidity trend</Text>
            <Text style={[styles.cardSub, { color: palette.mutedText }]}>
              {trendDescription}
            </Text>
            {loading ? (
              <Text style={[styles.message, { color: palette.mutedText }]}>Loading readings...</Text>
            ) : error ? (
              <Text style={[styles.message, { color: palette.danger }]}>{error}</Text>
            ) : (source === 'cloud' && !isBackendConfigured) ? (
              <Text style={[styles.message, { color: palette.mutedText }]}>Configure Supabase to load history.</Text>
            ) : !queryRange ? (
              <Text style={[styles.message, { color: palette.mutedText }]}>Apply a custom date range to view this trend.</Text>
            ) : trendData.length ? (
              <TurbidityChart data={trendData} />
            ) : (
              <Text style={[styles.message, { color: palette.mutedText }]}>No readings in this time range.</Text>
            )}
          </View>

          <View style={[styles.card, shadow, { backgroundColor: palette.card }]}>
            <View style={styles.sectionHeader}>
              <Text style={[styles.cardTitle, { color: palette.textStrong }]}>Latest 5 readings</Text>
              <Pressable onPress={toggleViewAll} accessibilityRole="button" style={styles.viewAllButton}>
                <Text style={[styles.viewAllText, { color: palette.primary }]}>View All</Text>
              </Pressable>
            </View>
            {loading ? (
              <Text style={[styles.message, { color: palette.mutedText }]}>Loading latest readings...</Text>
            ) : error ? (
              <Text style={[styles.message, { color: palette.danger }]}>{error}</Text>
            ) : (source === 'cloud' && !isBackendConfigured) ? (
              <Text style={[styles.message, { color: palette.mutedText }]}>Configure Supabase to load readings.</Text>
            ) : !queryRange ? (
              <Text style={[styles.message, { color: palette.mutedText }]}>Apply a custom date range to view readings.</Text>
            ) : visibleRecords.length ? (
              visibleRecords.map((reading) => <ReadingRow key={reading.id} reading={reading} palette={palette} showSyncState={source === 'offline'} />)
            ) : (
              <Text style={[styles.message, { color: palette.mutedText }]}>No readings in this time range.</Text>
            )}
          </View>
        </>
      )}

      {viewAll && (
        <View style={[styles.card, shadow, { backgroundColor: palette.card }]}>
          <Text style={[styles.cardTitle, { color: palette.textStrong }]}>Historical readings</Text>
          <Text style={[styles.cardSub, { color: palette.mutedText }]}>
            {loading ? 'Loading...' : `${totalCount.toLocaleString()} readings`}
          </Text>
          {loading ? (
            <Text style={[styles.message, { color: palette.mutedText }]}>Loading readings...</Text>
          ) : error ? (
            <Text style={[styles.message, { color: palette.danger }]}>{error}</Text>
          ) : (source === 'cloud' && !isBackendConfigured) ? (
            <Text style={[styles.message, { color: palette.mutedText }]}>Configure Supabase to load readings.</Text>
          ) : !queryRange ? (
            <Text style={[styles.message, { color: palette.mutedText }]}>Apply a custom date range to view readings.</Text>
          ) : visibleRecords.length ? (
            visibleRecords.map((reading) => <ReadingRow key={reading.id} reading={reading} palette={palette} showSyncState={source === 'offline'} />)
          ) : (
            <Text style={[styles.message, { color: palette.mutedText }]}>No readings in this time range.</Text>
          )}

          <View style={styles.pagination}>
            <Pressable
              onPress={() => setPage((current) => Math.max(0, current - 1))}
              disabled={loading || page === 0 || !queryRange}
              accessibilityRole="button"
              style={[
                styles.pageButton,
                { backgroundColor: palette.surface },
                (loading || page === 0 || !queryRange) && styles.disabledButton,
              ]}
            >
              <Text style={[styles.pageText, { color: palette.text }]}>Previous</Text>
            </Pressable>
            <Text style={[styles.pageLabel, { color: palette.mutedText }]}>
              {totalCount ? `${startItem}–${endItem} of ${totalCount}` : '0 readings'}
            </Text>
            <Pressable
              onPress={() => setPage((current) => current + 1)}
              disabled={loading || endItem >= totalCount || !queryRange}
              accessibilityRole="button"
              style={[
                styles.pageButton,
                { backgroundColor: palette.surface },
                (loading || endItem >= totalCount || !queryRange) && styles.disabledButton,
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
  screen: { flex: 1, backgroundColor: colors.background },
  content: { paddingBottom: 96 },
  header: { marginHorizontal: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  headerText: { flex: 1 },
  title: { fontSize: 24, fontWeight: '700' },
  subtitle: { fontSize: 11, marginTop: 2 },
  backButton: { paddingHorizontal: 12, paddingVertical: 8 },
  backText: { fontSize: 13, fontWeight: '600' },
  filterSection: { marginHorizontal: 12, marginTop: 18 },
  filterLabel: { fontSize: 10, fontWeight: '700', letterSpacing: 0.8, marginBottom: 8 },
  filterRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  filterButton: { minHeight: 36, paddingHorizontal: 13, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  filterText: { fontSize: 11, fontWeight: '600' },
  card: { marginHorizontal: 12, marginTop: 12, borderRadius: 16, padding: 14 },
  cardTitle: { fontSize: 14, fontWeight: '600' },
  cardSub: { fontSize: 11, marginTop: 3, marginBottom: 8 },
  message: { fontSize: 12, lineHeight: 18, paddingVertical: 14 },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  viewAllButton: { paddingVertical: 4, paddingLeft: 12 },
  viewAllText: { fontSize: 12, fontWeight: '700' },
  readingRow: { minHeight: 58, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 10, marginTop: 10, flexDirection: 'row', alignItems: 'center', gap: 12 },
  readingDetails: { flex: 1, gap: 7, alignItems: 'flex-start' },
  badgeGroup: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  readingDate: { fontSize: 11 },
  readingValue: { fontSize: 13, fontWeight: '700' },
  dateFields: { flexDirection: 'row', gap: 8, marginTop: 12 },
  dateInput: { flex: 1, minWidth: 0, height: 42, borderWidth: 1, borderRadius: 9, paddingHorizontal: 10, fontSize: 11 },
  errorText: { fontSize: 11, marginTop: 8 },
  applyButton: { alignSelf: 'flex-start', marginTop: 12, borderRadius: 9, paddingVertical: 10, paddingHorizontal: 14 },
  applyText: { color: '#FFFFFF', fontSize: 12, fontWeight: '700' },
  pagination: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6, marginTop: 18 },
  pageButton: { borderRadius: 8, paddingVertical: 9, paddingHorizontal: 11 },
  pageText: { fontSize: 11, fontWeight: '600' },
  pageLabel: { flex: 1, textAlign: 'center', fontSize: 10 },
  disabledButton: { opacity: 0.45 },
});
