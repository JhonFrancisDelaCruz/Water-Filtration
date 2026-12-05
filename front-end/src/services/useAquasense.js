import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import {
  aquasenseDeviceId,
  checkInternetReachable,
  getDeviceActivity,
  getDeviceSnapshot,
  isBackendConfigured,
  supabase,
  syncOfflineBatch,
} from './supabase';
import {
  BLE_CYCLE,
  BLE_MODE,
  BLE_STATUS,
  BLE_TURBIDITY,
  authorizeBleAdminSession,
  clearBleAdminSession,
  connectDevice,
  disconnectDevice,
  getAvailableCharacteristics,
  isBleConnected,
  newOperationId,
  readBleCharacteristic,
  subscribeBleCharacteristic,
  subscribeBleDisconnect,
  subscribeBleStatus,
  writeBleCommand,
} from './provisioning';
import {
  getOfflineAlerts,
  getOfflineCycles,
  getOfflineReadings,
  getUnsyncedOfflineAlerts,
  getLastKnownDeviceOnline,
  getUnsyncedOfflineCycles,
  getUnsyncedOfflineReadings,
  clearOfflineAlert,
  markAllOfflineAlertsRead,
  markOfflineAlertRead,
  markOfflineCyclesSynced,
  markOfflineAlertsSynced,
  markOfflineReadingsSynced,
  saveOfflineAlert,
  saveOfflineReading,
  saveLastKnownDeviceOnline,
  upsertOfflineCycle,
} from './offlineStorage';
import { recordAlertEvent, recordCloudSyncFailure } from './alertEvents';
import { useAuth } from './auth';

const AquasenseContext = createContext(null);
const MAX_READINGS_IN_MEMORY = 200;
const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function readingKey(row) {
  return String(row.id ?? row.device_reading_id ?? `${row.device_id}:${row.created_at}:${row.turbidity_value}`);
}

function mergeReading(readings, incoming) {
  const byId = new Map(readings.map((row) => [readingKey(row), row]));
  byId.set(readingKey(incoming), incoming);
  return [...byId.values()]
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at) || Number(b.id) - Number(a.id))
    .slice(0, MAX_READINGS_IN_MEMORY);
}

function mapBleStatusCode(code) {
  switch (code) {
    case 'G': return { waterStatus: 'Good', fault: '' };
    case 'W': return { waterStatus: 'Warning', fault: '' };
    case 'P': return { waterStatus: 'Poor', fault: '' };
    case 'U': return { waterStatus: 'Uncalibrated', fault: '' };
    case 'C': return { waterStatus: 'Uncalibrated', fault: 'Check sensor' };
    case 'X': return { waterStatus: 'Uncalibrated', fault: 'Unstable' };
    case 'S': return { waterStatus: 'Uncalibrated', fault: 'Starting' };
    default: return { waterStatus: 'Uncalibrated', fault: '' };
  }
}

function parseBleTurbidityPayload(raw) {
  if (!raw || typeof raw !== 'string' || !raw.startsWith('T|')) return null;
  const parts = raw.split('|');
  if (parts.length < 8) return null;

  const adcText = parts[1].trim();
  if (!/^-?\d+$/.test(adcText)) return null;
  const adc = Number(adcText);

  const validFlag = parts[3].trim();
  if (validFlag !== '0' && validFlag !== '1') return null;

  const spreadText = parts[4].trim();
  if (!/^-?\d+(\.\d+)?$/.test(spreadText)) return null;
  const spread = Number(spreadText);

  const epochText = parts[5].trim();
  const epoch = /^\d+$/.test(epochText) ? Number(epochText) : 0;

  const statusInfo = mapBleStatusCode(parts[2].trim());
  const readingId = parts[6] ? parts[6].trim() : '';
  const persist = parts[7].trim() === '1';

  const createdAt = Number.isFinite(epoch) && epoch > 1700000000
    ? new Date(epoch * 1000).toISOString()
    : new Date().toISOString();

  return {
    adc: Number.isInteger(adc) ? adc : -1,
    valid: validFlag === '1' && Number.isInteger(adc) && adc >= 0 && adc <= 4095,
    waterStatus: statusInfo.waterStatus,
    fault: statusInfo.fault,
    spread: Number.isFinite(spread) ? spread : 0,
    createdAt,
    readingId: UUID_V4_RE.test(readingId) ? readingId : '',
    persist,
  };
}

function parseBleCyclePayload(raw) {
  if (!raw || typeof raw !== 'string' || !raw.startsWith('C|')) return null;
  const parts = raw.split('|');
  if (parts.length < 9) return null;
  const state = parts[1] || 'idle';
  const cycleNumber = Number(parts[2]) || 0;
  const initialAdc = Number(parts[3]);
  const finalAdc = Number(parts[4]);
  const startedEpoch = Number(parts[5]) || 0;
  const endedEpoch = Number(parts[6]) || 0;
  const operationId = parts[7] || '';
  const mode = parts[8] || 'offline';

  return {
    state,
    cycleNumber,
    initialAdc: Number.isFinite(initialAdc) && initialAdc >= 0 ? initialAdc : null,
    finalAdc: Number.isFinite(finalAdc) && finalAdc >= 0 ? finalAdc : null,
    startedAt: startedEpoch > 1700000000 ? new Date(startedEpoch * 1000).toISOString() : null,
    endedAt: endedEpoch > 1700000000 ? new Date(endedEpoch * 1000).toISOString() : null,
    operationId,
    mode,
  };
}

function parseBleDeviceState(raw) {
  if (!raw || typeof raw !== 'string' || !raw.startsWith('STATE|')) return null;
  const values = {};
  raw.split('|').slice(1).forEach((part) => {
    const [key, value] = part.split('=');
    if (['WIFI', 'MQTT', 'BLE'].includes(key) && (value === '0' || value === '1')) {
      values[key.toLowerCase()] = value === '1';
    }
  });
  if (!Object.prototype.hasOwnProperty.call(values, 'wifi') ||
      !Object.prototype.hasOwnProperty.call(values, 'mqtt') ||
      !Object.prototype.hasOwnProperty.call(values, 'ble')) {
    return null;
  }
  return values;
}

export function AquasenseProvider({ children, refreshMs = 30000 }) {
  const { isAdmin } = useAuth();
  const [snapshot, setSnapshot] = useState({ device: null, readings: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [lastSyncedAt, setLastSyncedAt] = useState(null);
  const [backendStatus, setBackendStatus] = useState(isBackendConfigured ? 'connecting' : 'unconfigured');

  // BLE Offline Live Monitoring state
  const [bleStatus, setBleStatus] = useState('disconnected'); // 'disconnected' | 'connecting' | 'connected' | 'error'
  const [bleError, setBleError] = useState('');
  const [deviceLinkState, setDeviceLinkState] = useState(null);
  const [bleReadings, setBleReadings] = useState([]);
  const [bleSensorValid, setBleSensorValid] = useState(false);
  const [bleSensorFault, setBleSensorFault] = useState('');
  const [bleLastReceivedAt, setBleLastReceivedAt] = useState(null);
  const [bleHeartbeatAt, setBleHeartbeatAt] = useState(null);
  const [bleCycleState, setBleCycleState] = useState(null);
  const [cycleNotification, setCycleNotification] = useState(null);
  const [suggestionDismissed, setSuggestionDismissed] = useState(false);

  // Offline local history & synchronization state
  const [offlineReadings, setOfflineReadings] = useState([]);
  const [offlineAlerts, setOfflineAlerts] = useState([]);
  const [deviceStatusReady, setDeviceStatusReady] = useState(false);
  const [unsyncedCount, setUnsyncedCount] = useState(0);
  const [syncStatus, setSyncStatus] = useState('idle'); // 'idle' | 'syncing' | 'synced' | 'error'
  const [syncError, setSyncError] = useState('');
  const [lastCloudSyncAt, setLastCloudSyncAt] = useState(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const inFlight = useRef(false);
  const syncInFlight = useRef(false);
  const bleConnecting = useRef(false);
  const manualBleDisconnect = useRef(false);
  const bleAutoReconnectRef = useRef(false);
  const reconnectTimerRef = useRef(null);
  const reconnectAttemptsRef = useRef(0);
  const turbiditySubRef = useRef(null);
  const cycleSubRef = useRef(null);
  const statusSubRef = useRef(null);
  const lastSavedPersistMsRef = useRef(0);
  const lastAlertStatusRef = useRef(null);
  const sensorAlertStateRef = useRef(null);
  const cloudCalibrationAlertedRef = useRef(false);
  const previousDeviceOnlineRef = useRef(null);
  const prevCycleStateRef = useRef(null);
  const mountedRef = useRef(true);
  const wasAdminRef = useRef(isAdmin);

  const reloadLocalCounts = useCallback(async () => {
    try {
      const [readings, unsyncedR, unsyncedC, alerts, unsyncedA] = await Promise.all([
        getOfflineReadings(),
        getUnsyncedOfflineReadings(),
        getUnsyncedOfflineCycles(),
        getOfflineAlerts(),
        getUnsyncedOfflineAlerts(),
      ]);
      if (!mountedRef.current) return { readings: [], unsyncedTotal: 0 };
      setOfflineReadings(readings);
      setOfflineAlerts(alerts);
      const total = unsyncedR.length + unsyncedC.length + unsyncedA.length;
      setUnsyncedCount(total);
      return { readings, unsyncedTotal: total, error: null };
    } catch (queueError) {
      if (mountedRef.current) {
        setSyncStatus('error');
        setSyncError(`Could not read the local synchronization queue: ${queueError?.message || 'storage error'}`);
      }
      return { readings: [], unsyncedTotal: null, error: queueError };
    }
  }, []);

  const refresh = useCallback(async () => {
    if (!isBackendConfigured) {
      setBackendStatus('unconfigured');
      setLoading(false);
      return;
    }
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      const next = await getDeviceSnapshot();
      if (!mountedRef.current) return;
      setSnapshot((current) => {
        const rows = new Map(current.readings.map((row) => [readingKey(row), row]));
        for (const row of next.readings) rows.set(readingKey(row), row);
        const readings = [...rows.values()]
          .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at) || Number(b.id) - Number(a.id))
          .slice(0, MAX_READINGS_IN_MEMORY);
        return { ...next, readings };
      });
      setLastSyncedAt(new Date());
      setError('');
      setBackendStatus('connected');
    } catch (e) {
      if (!mountedRef.current) return;
      setError(e?.message || 'Could not load device data.');
      setBackendStatus((status) => (status === 'connected' ? 'reconnecting' : 'disconnected'));
    } finally {
      inFlight.current = false;
      if (mountedRef.current) setLoading(false);
    }
  }, []);

  const syncOfflineData = useCallback(async ({ silent = false } = {}) => {
    if (!isAdmin) return false;
    if (!isBackendConfigured || syncInFlight.current) return false;
    syncInFlight.current = true;
    if (mountedRef.current) {
      setSyncStatus('syncing');
      if (!silent) setSyncError('');
    }

    let readingUploadFailed = false;
    let unsyncedReadings = [];
    const failureMessages = [];
    try {
      const [readings, cycles] = await Promise.all([
        getUnsyncedOfflineReadings(),
        getUnsyncedOfflineCycles(),
      ]);
      unsyncedReadings = readings;
      if (!readings.length && !cycles.length && !(await getUnsyncedOfflineAlerts()).length) {
        if (mountedRef.current) {
          setUnsyncedCount(0);
          setSyncStatus('idle');
          setSyncError('');
        }
        return true;
      }

      const reachable = await checkInternetReachable();
      if (!reachable) {
        failureMessages.push('Internet connection is not reachable yet.');
        if (mountedRef.current) {
          setSyncStatus('error');
          if (!silent) setSyncError(failureMessages[0]);
        }
        return false;
      }

      const confirmedReadingIds = new Set();
      for (let i = 0; i < unsyncedReadings.length; i += 50) {
        const batch = unsyncedReadings.slice(i, i + 50);
        let results;
        try {
          ({ readings: results } = await syncOfflineBatch({ readings: batch }));
        } catch (error) {
          readingUploadFailed = true;
          failureMessages.push(error?.message || 'Reading synchronization failed.');
          break;
        }

        const syncedIds = [];
        batch.forEach((reading, index) => {
          const result = results[index];
          const id = String(reading.device_reading_id);
          if (result?.synced === true && result.id === id) {
            syncedIds.push(id);
            confirmedReadingIds.add(id);
          } else {
            readingUploadFailed = true;
            failureMessages.push(result?.reason || 'A queued reading was not confirmed by the server.');
          }
        });
        if (syncedIds.length) {
          await markOfflineReadingsSynced(syncedIds);
        }
      }

      if (unsyncedReadings.length
          && unsyncedReadings.every((reading) => confirmedReadingIds.has(String(reading.device_reading_id)))) {
        const firstId = unsyncedReadings[0].device_reading_id;
        const lastId = unsyncedReadings[unsyncedReadings.length - 1].device_reading_id;
        try {
          await recordAlertEvent(
            'cloud_sync_successful',
            `cloud-sync-success:${firstId}:${lastId}`,
          );
        } catch (error) {
          failureMessages.push(`Could not save the cloud-sync success alert: ${error?.message || 'storage error'}`);
        }
      }

      for (let i = 0; i < cycles.length; i += 50) {
        const batch = cycles.slice(i, i + 50);
        try {
          const { cycles: results } = await syncOfflineBatch({ cycles: batch });
          const acknowledged = [];
          batch.forEach((cycle, index) => {
            const result = results[index];
            if (result?.synced === true && result.id === String(cycle.start_operation_id)) {
              acknowledged.push(cycle);
            } else {
              failureMessages.push(result?.reason || 'A queued filtration cycle was not confirmed by the server.');
            }
          });
          if (acknowledged.length) await markOfflineCyclesSynced(acknowledged);
        } catch (error) {
          failureMessages.push(error?.message || 'Filtration-cycle synchronization failed.');
          break;
        }
      }

      const unsyncedAlerts = await getUnsyncedOfflineAlerts();
      for (let i = 0; i < unsyncedAlerts.length; i += 50) {
        const batch = unsyncedAlerts.slice(i, i + 50);
        try {
          const { alerts: results } = await syncOfflineBatch({ alerts: batch });
          const acknowledgedIds = [];
          batch.forEach((alert, index) => {
            const result = results[index];
            if (result?.synced === true && result.id === String(alert.event_key)) {
              acknowledgedIds.push(alert.id);
            } else {
              failureMessages.push(result?.reason || 'A queued alert was not confirmed by the server.');
            }
          });
          if (acknowledgedIds.length) await markOfflineAlertsSynced(acknowledgedIds);
        } catch (error) {
          failureMessages.push(error?.message || 'Alert synchronization failed.');
          break;
        }
      }

      if (readingUploadFailed && unsyncedReadings.length) {
        try {
          await recordCloudSyncFailure();
        } catch (error) {
          failureMessages.push(`Could not save the cloud-sync failure alert: ${error?.message || 'storage error'}`);
        }
      }

      const counts = await reloadLocalCounts();
      if (counts.error) return false;
      if (counts.unsyncedTotal > 0) {
        if (mountedRef.current) {
          setSyncStatus('error');
          setSyncError(failureMessages[0] || `${counts.unsyncedTotal} record(s) remain pending confirmation.`);
        }
        return false;
      }

      await refresh();
      if (mountedRef.current) {
        setSyncStatus('synced');
        setSyncError('');
        setLastCloudSyncAt(new Date());
      }
      return true;
    } catch (error) {
      failureMessages.push(error?.message || 'Synchronization failed.');
      if (readingUploadFailed && unsyncedReadings.length) {
        try {
          await recordCloudSyncFailure();
        } catch (alertError) {
          failureMessages.push(`Could not save the cloud-sync failure alert: ${alertError?.message || 'storage error'}`);
        }
      }
      if (mountedRef.current) {
        setSyncStatus('error');
        setSyncError(failureMessages[0]);
      }
      await reloadLocalCounts();
      return false;
    } finally {
      syncInFlight.current = false;
    }
  }, [isAdmin, refresh, reloadLocalCounts]);

  const cleanupBleSubscriptions = useCallback(async () => {
    const subT = turbiditySubRef.current;
    const subC = cycleSubRef.current;
    const subS = statusSubRef.current;
    turbiditySubRef.current = null;
    cycleSubRef.current = null;
    statusSubRef.current = null;
    if (subT) await subT.remove().catch(() => {});
    if (subC) await subC.remove().catch(() => {});
    if (subS) await subS.remove().catch(() => {});
  }, []);

  const clearReconnectTimer = useCallback(() => {
    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
  }, []);

  const resetLiveBleReadings = useCallback(() => {
    setBleReadings([]);
    setBleSensorValid(false);
    setBleSensorFault('');
    setBleLastReceivedAt(null);
    setBleHeartbeatAt(null);
    setDeviceLinkState(null);
  }, []);

  useEffect(() => {
    if (wasAdminRef.current && !isAdmin) {
      void clearBleAdminSession().catch(async () => {
        await disconnectDevice().catch(() => {});
        if (mountedRef.current) {
          setBleStatus('disconnected');
          setDeviceLinkState(null);
          resetLiveBleReadings();
        }
      });
    }
    wasAdminRef.current = isAdmin;
  }, [isAdmin, resetLiveBleReadings]);

  const handleIncomingTurbidity = useCallback((rawMessage) => {
    console.log(`[BLE] Decoded notification: ${rawMessage}`);
    const parsed = parseBleTurbidityPayload(rawMessage);
    if (!parsed || !mountedRef.current) return;

    console.log(`[BLE] Parsed ADC: ${parsed.adc}`);
    console.log(`[BLE] Parsed valid: ${parsed.valid}`);
    const now = Date.now();
    setNowMs(now);
    setBleLastReceivedAt(new Date(now));
    setBleHeartbeatAt(new Date(now));
    setBleSensorValid(parsed.valid);
    setBleSensorFault(parsed.fault);
    console.log('[BLE] Monitor state updated successfully');

    if (!parsed.valid) {
      if (sensorAlertStateRef.current !== 'invalid') {
        sensorAlertStateRef.current = 'invalid';
        void recordAlertEvent('sensor_disconnected', `sensor-disconnected:${newOperationId()}`)
          .then(() => reloadLocalCounts())
          .catch((alertError) => console.warn('[Alerts] Could not save sensor alert:', alertError));
      }
      return;
    }

    if (parsed.waterStatus === 'Uncalibrated') {
      if (sensorAlertStateRef.current !== 'uncalibrated') {
        sensorAlertStateRef.current = 'uncalibrated';
        void recordAlertEvent('sensor_uncalibrated', `sensor-uncalibrated:${newOperationId()}`)
          .then(() => reloadLocalCounts())
          .catch((alertError) => console.warn('[Alerts] Could not save calibration alert:', alertError));
      }
    } else {
      sensorAlertStateRef.current = 'valid';
    }

    const readingId = parsed.readingId || newOperationId();
    const row = {
      id: `ble:${readingId}`,
      device_reading_id: readingId,
      device_id: aquasenseDeviceId || 'local-esp32',
      turbidity_value: parsed.adc,
      water_status: parsed.waterStatus,
      created_at: parsed.createdAt,
      data_source: 'physical_sensor',
      source_mode: 'ble_offline',
    };

    setBleReadings((current) => mergeReading(current, row));

    // Persist readings every 5 seconds (matching ESP32 queue cadence & sharing the same reading_id).
    const shouldPersist = parsed.persist || (now - lastSavedPersistMsRef.current >= 5000);
    if (shouldPersist) {
      lastSavedPersistMsRef.current = now;
      void saveOfflineReading(row).then(() => {
        if (!mountedRef.current) return;
        void reloadLocalCounts();
      }).catch((storageError) => {
        if (mountedRef.current) {
          setSyncStatus('error');
          setSyncError(`Could not save an offline sensor reading: ${storageError?.message || 'storage error'}`);
        }
      });

      if ((parsed.waterStatus === 'Warning' || parsed.waterStatus === 'Poor') &&
          lastAlertStatusRef.current !== parsed.waterStatus) {
        const alertRecord = {
          id: `ble-alert:${readingId}`,
          device_reading_id: readingId,
          device_id: aquasenseDeviceId || 'local-esp32',
          message: parsed.waterStatus === 'Poor'
            ? 'Turbidity reached the poor water quality range. Check the water and filter.'
            : 'Turbidity reached the warning range. Monitor the filter and water quality.',
          severity: parsed.waterStatus.toLowerCase(),
          is_read: false,
          created_at: parsed.createdAt,
          source_mode: 'ble_offline',
        };
        void saveOfflineAlert(alertRecord).then((alerts) => {
          if (mountedRef.current) setOfflineAlerts(alerts);
        });
      }
      lastAlertStatusRef.current = parsed.waterStatus;
    }
  }, [reloadLocalCounts]);

  const handleIncomingDeviceState = useCallback((rawMessage) => {
    const parsed = parseBleDeviceState(rawMessage);
    if (parsed && mountedRef.current) {
      const now = Date.now();
      setNowMs(now);
      setBleHeartbeatAt(new Date(now));
      setDeviceLinkState(parsed);
    }
  }, []);

  const handleIncomingCycleState = useCallback((rawMessage) => {
    const parsed = parseBleCyclePayload(rawMessage);
    if (!parsed || !mountedRef.current) return;

    setBleCycleState(parsed);
    const prevState = prevCycleStateRef.current;
    prevCycleStateRef.current = parsed.state;

    if (prevState && prevState !== parsed.state) {
      if (parsed.state === 'completed') {
        setCycleNotification({
          type: 'completed',
          cycleNumber: parsed.cycleNumber,
          initialAdc: parsed.initialAdc,
          finalAdc: parsed.finalAdc,
          timestamp: new Date().toISOString(),
          message: `Filtration cycle #${parsed.cycleNumber} completed.`,
        });
      } else if (parsed.state === 'in_progress') {
        setCycleNotification({
          type: 'started',
          cycleNumber: parsed.cycleNumber,
          initialAdc: parsed.initialAdc,
          timestamp: new Date().toISOString(),
          message: `Filtration cycle #${parsed.cycleNumber} started.`,
        });
      } else if (parsed.state === 'cancelled') {
        setCycleNotification({
          type: 'cancelled',
          cycleNumber: parsed.cycleNumber,
          timestamp: new Date().toISOString(),
          message: `Filtration cycle #${parsed.cycleNumber} cancelled.`,
        });
      }
    }

    if (parsed.mode === 'offline' && parsed.operationId && parsed.state !== 'idle') {
      void (async () => {
        const currentCycles = await getOfflineCycles();
        const existing = currentCycles.find((item) => (
          item.start_operation_id === parsed.operationId ||
          item.completion_operation_id === parsed.operationId ||
          item.cancellation_operation_id === parsed.operationId
        ));
        if (existing && existing.status !== 'in_progress' && parsed.state === 'in_progress') {
          return;
        }
        if (existing && existing.status !== 'in_progress' && parsed.state !== existing.status) {
          console.warn('[BLE] Ignoring a conflicting terminal cycle snapshot.');
          return;
        }
        if (parsed.state === 'in_progress' && !existing) {
          await upsertOfflineCycle({
            id: `offline-cycle-${parsed.operationId}`,
            device_id: aquasenseDeviceId || 'local-esp32',
            cycle_number: parsed.cycleNumber || currentCycles.length + 1,
            start_operation_id: parsed.operationId,
            completion_operation_id: null,
            cancellation_operation_id: null,
            started_at: parsed.startedAt || new Date().toISOString(),
            completed_at: null,
            cancelled_at: null,
            initial_turbidity: parsed.initialAdc,
            final_turbidity: null,
            status: 'in_progress',
            source_mode: 'ble_offline',
            synced: false,
          });
        } else if (existing && parsed.state !== existing.status) {
          await upsertOfflineCycle({
            ...existing,
            status: parsed.state,
            completed_at: parsed.state === 'completed' ? (parsed.endedAt || new Date().toISOString()) : existing.completed_at,
            cancelled_at: parsed.state === 'cancelled' ? (parsed.endedAt || new Date().toISOString()) : existing.cancelled_at,
            final_turbidity: parsed.state === 'completed' ? (parsed.finalAdc ?? existing.final_turbidity) : existing.final_turbidity,
            completion_operation_id: parsed.state === 'completed' ? (parsed.operationId || existing.completion_operation_id) : existing.completion_operation_id,
            cancellation_operation_id: parsed.state === 'cancelled' ? (parsed.operationId || existing.cancellation_operation_id) : existing.cancellation_operation_id,
            synced: false,
          });
        }
      })();
    }
  }, []);

  const connectBle = useCallback(async () => {
    if (bleConnecting.current) return;
    if (isBleConnected() && turbiditySubRef.current) {
      setBleStatus('connected');
      return;
    }

    clearReconnectTimer();
    bleConnecting.current = true;
    manualBleDisconnect.current = false;
    bleAutoReconnectRef.current = true;
    setBleStatus('connecting');
    setDeviceLinkState(null);
    setBleError('');
    setSuggestionDismissed(true);

    try {
      await connectDevice();
      const chars = await getAvailableCharacteristics();
      if (!chars.includes(BLE_TURBIDITY.toLowerCase())) {
        throw new Error('ESP32 firmware does not expose BLE live turbidity monitoring. Flash the updated firmware.');
      }

      await cleanupBleSubscriptions();

      // Read initial snapshot values before subscribing to live notifications.
      try {
        const initialTurb = await readBleCharacteristic(BLE_TURBIDITY);
        handleIncomingTurbidity(initialTurb);
      } catch {
        // Live notifications will deliver readings shortly.
      }
      if (chars.includes(BLE_CYCLE.toLowerCase())) {
        try {
          const initialCycle = await readBleCharacteristic(BLE_CYCLE);
          handleIncomingCycleState(initialCycle);
        } catch {
          // Cycle state will update on next event.
        }
      }
      if (chars.includes(BLE_MODE.toLowerCase())) {
        try {
          await readBleCharacteristic(BLE_MODE);
        } catch {
          // Mode characteristic is informational.
        }
      }

      turbiditySubRef.current = await subscribeBleCharacteristic(BLE_TURBIDITY, handleIncomingTurbidity);
      if (chars.includes(BLE_CYCLE.toLowerCase())) {
        cycleSubRef.current = await subscribeBleCharacteristic(BLE_CYCLE, handleIncomingCycleState);
      }
      if (chars.includes(BLE_STATUS.toLowerCase())) {
        statusSubRef.current = await subscribeBleStatus(handleIncomingDeviceState);
        try {
          await writeBleCommand('PING');
        } catch {
          // Status is informational; sensor notifications remain available.
        }
      }

      if (isAdmin) {
        try {
          await authorizeBleAdminSession();
          await writeBleCommand(`TIME|${Math.floor(Date.now() / 1000)}`);
        } catch (timeSyncError) {
          console.info('[BLE] Admin clock sync unavailable:', timeSyncError?.message || timeSyncError);
        }
      }

      reconnectAttemptsRef.current = 0;
      if (mountedRef.current) {
        setBleHeartbeatAt(new Date());
        setBleStatus('connected');
        setBleError('');
      }
    } catch (e) {
      await cleanupBleSubscriptions();
      if (mountedRef.current) {
        setBleStatus('error');
        setBleError(e?.message || 'Could not connect to ESP32-S3 via Bluetooth.');
      }
      throw e;
    } finally {
      bleConnecting.current = false;
    }
  }, [cleanupBleSubscriptions, clearReconnectTimer, handleIncomingCycleState, handleIncomingDeviceState, handleIncomingTurbidity, isAdmin]);

  const disconnectBle = useCallback(async () => {
    manualBleDisconnect.current = true;
    bleAutoReconnectRef.current = false;
    reconnectAttemptsRef.current = 0;
    clearReconnectTimer();
    await cleanupBleSubscriptions();
    await disconnectDevice().catch(() => {});
    if (mountedRef.current) {
      setBleStatus('disconnected');
      resetLiveBleReadings();
      setBleError('');
    }
  }, [cleanupBleSubscriptions, clearReconnectTimer, resetLiveBleReadings]);

  const markLocalAlertRead = useCallback(async (alertId) => {
    const next = await markOfflineAlertRead(alertId);
    if (mountedRef.current) setOfflineAlerts(next);
  }, []);

  const markAllLocalAlertsRead = useCallback(async () => {
    const next = await markAllOfflineAlertsRead();
    if (mountedRef.current) setOfflineAlerts(next);
  }, []);

  const clearLocalAlert = useCallback(async (alertId) => {
    const next = await clearOfflineAlert(alertId);
    if (mountedRef.current) setOfflineAlerts(next);
  }, []);

  const dismissBleSuggestion = useCallback(() => setSuggestionDismissed(true), []);
  const clearCycleNotification = useCallback(() => setCycleNotification(null), []);

  // Load initial local offline storage on mount and clean up BLE on unmount.
  useEffect(() => {
    mountedRef.current = true;
    const timer = setTimeout(() => { void reloadLocalCounts(); }, 0);
    return () => {
      clearTimeout(timer);
      mountedRef.current = false;
      bleAutoReconnectRef.current = false;
      clearReconnectTimer();
      void cleanupBleSubscriptions();
      void disconnectDevice().catch(() => {});
    };
  }, [cleanupBleSubscriptions, clearReconnectTimer, reloadLocalCounts]);

  useEffect(() => {
    let active = true;
    void getLastKnownDeviceOnline()
      .then((previous) => {
        if (!active) return;
        previousDeviceOnlineRef.current = previous;
        setDeviceStatusReady(true);
      })
      .catch((storageError) => {
        console.warn('[Alerts] Could not restore device status:', storageError);
        if (active) setDeviceStatusReady(true);
      });
    return () => { active = false; };
  }, []);

  // Listen for unexpected BLE disconnections and schedule bounded auto-reconnection.
  useEffect(() => {
    return subscribeBleDisconnect((_deviceId, interrupted, disconnectErr) => {
      void cleanupBleSubscriptions();
      if (!mountedRef.current) return;
      if (manualBleDisconnect.current) {
        setBleStatus('disconnected');
        resetLiveBleReadings();
        setBleError('');
        return;
      }

      setBleStatus('disconnected');
      resetLiveBleReadings();
      setBleError(
        interrupted
          ? (disconnectErr?.message || 'Bluetooth connection to ESP32-S3 was lost. Reconnecting…')
          : 'ESP32-S3 Bluetooth disconnected.'
      );

      if (bleAutoReconnectRef.current && reconnectAttemptsRef.current < 5 && !reconnectTimerRef.current) {
        const attempt = reconnectAttemptsRef.current;
        const backoffMs = Math.min(15000, 2000 * (2 ** attempt));
        reconnectAttemptsRef.current += 1;
        reconnectTimerRef.current = setTimeout(() => {
          reconnectTimerRef.current = null;
          if (!mountedRef.current || manualBleDisconnect.current || !bleAutoReconnectRef.current) return;
          void connectBle().catch(() => {});
        }, backoffMs);
      }
    });
  }, [cleanupBleSubscriptions, connectBle, resetLiveBleReadings]);

  // Refresh the ESP32's Wi-Fi/MQTT state without changing the existing sensor payload.
  useEffect(() => {
    if (bleStatus !== 'connected') return undefined;
    const timer = setInterval(() => {
      if (isBleConnected()) {
        void writeBleCommand('PING').catch(() => {});
      }
    }, 15000);
    return () => clearInterval(timer);
  }, [bleStatus]);

  // Periodic clock tick for freshness calculations + automatic sync checks when unsynced records exist.
  useEffect(() => {
    const intervalMs = bleStatus === 'connected' ? 4000 : 15000;
    const timer = setInterval(() => {
      setNowMs(Date.now());
      if (isAdmin && unsyncedCount > 0 && isBackendConfigured) {
        void syncOfflineData({ silent: true });
      }
    }, intervalMs);
    return () => clearInterval(timer);
  }, [bleStatus, isAdmin, syncOfflineData, unsyncedCount]);

  // Reconcile BLE & sync when app returns to foreground.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        setNowMs(Date.now());
        if (bleStatus === 'connected' && !isBleConnected()) {
          void cleanupBleSubscriptions();
          setBleStatus('disconnected');
          setDeviceLinkState(null);
          setBleError('Bluetooth connection was closed while the app was in the background.');
        }
        void refresh();
        if (isAdmin && unsyncedCount > 0) {
          void syncOfflineData({ silent: true });
        }
      }
    });
    return () => sub.remove();
  }, [bleStatus, cleanupBleSubscriptions, isAdmin, refresh, syncOfflineData, unsyncedCount]);

  // Existing Supabase polling + realtime subscription.
  useEffect(() => {
    let active = true;
    const initial = setTimeout(() => { void refresh(); }, 0);
    const timer = setInterval(() => { void refresh(); }, refreshMs);

    const channel = supabase?.channel(`sensor-readings-${aquasenseDeviceId}`)
      .on('postgres_changes', {
        event: 'INSERT',
        schema: 'public',
        table: 'sensor_readings',
        filter: `device_id=eq.${aquasenseDeviceId}`,
      }, ({ new: row }) => {
        if (!active || !row || row.data_source !== 'physical_sensor') return;

        setSnapshot((current) => ({
          ...current,
          readings: mergeReading(current.readings, row),
        }));

        setLastSyncedAt(new Date());
        setBackendStatus('connected');
      })
      .subscribe((status) => {
        if (!active) return;
        if (status === 'SUBSCRIBED') setBackendStatus('connected');
        else if (status === 'CLOSED') setBackendStatus('disconnected');
        else setBackendStatus((current) => (current === 'connected' ? 'reconnecting' : 'connecting'));
      });

    return () => {
      active = false;
      clearTimeout(initial);
      clearInterval(timer);
      if (channel) void supabase.removeChannel(channel);
    };
  }, [refresh, refreshMs]);

  // Trigger sync as soon as Supabase transitions to connected and there are unsynced offline records.
  useEffect(() => {
    if (!isAdmin || backendStatus !== 'connected' || unsyncedCount <= 0) return undefined;
    const timer = setTimeout(() => { void syncOfflineData({ silent: true }); }, 0);
    return () => clearTimeout(timer);
  }, [backendStatus, isAdmin, syncOfflineData, unsyncedCount]);

  const cloudLatest = snapshot.readings[0] || null;
  const cloudActivity = useMemo(
    () => getDeviceActivity(snapshot.device, cloudLatest, nowMs),
    [snapshot.device, cloudLatest, nowMs],
  );
  const wifiOnline = backendStatus === 'connected' && cloudActivity.isOnline;

  const connectionMode = useMemo(() => {
    if (bleStatus === 'connected') return 'bluetooth_offline';
    if (backendStatus === 'connected') return 'wifi_online';
    return 'disconnected';
  }, [backendStatus, bleStatus]);

  const activeReadings = connectionMode === 'bluetooth_offline' ? bleReadings : snapshot.readings;
  const activeLatest = activeReadings[0] || null;
  const activeActivity = useMemo(() => {
    if (connectionMode === 'bluetooth_offline') {
      const lastBeat = bleHeartbeatAt || bleLastReceivedAt;
      const fresh = Boolean(lastBeat && nowMs - lastBeat.getTime() < 20000);
      return { lastSeen: bleLastReceivedAt || lastBeat, isOnline: bleStatus === 'connected' && fresh };
    }
    return cloudActivity;
  }, [bleHeartbeatAt, bleLastReceivedAt, bleStatus, cloudActivity, connectionMode, nowMs]);

  const deviceOnlineKnown = (bleStatus === 'connected' && Boolean(bleHeartbeatAt))
    || (backendStatus === 'connected' && Boolean(snapshot.device?.last_seen));
  const deviceIsOnline = activeActivity.isOnline || cloudActivity.isOnline;

  useEffect(() => {
    if (!deviceOnlineKnown || !deviceStatusReady) return;
    const previous = previousDeviceOnlineRef.current;
    if (previous !== null && previous !== deviceIsOnline) {
      const eventType = deviceIsOnline ? 'device_online' : 'device_offline';
      void recordAlertEvent(eventType, `device-${deviceIsOnline ? 'online' : 'offline'}:${newOperationId()}`)
        .then(() => reloadLocalCounts())
        .catch((alertError) => console.warn('[Alerts] Could not save device status alert:', alertError));
    }
    previousDeviceOnlineRef.current = deviceIsOnline;
    void saveLastKnownDeviceOnline(deviceIsOnline)
      .catch((storageError) => console.warn('[Alerts] Could not save device status:', storageError));
  }, [deviceIsOnline, deviceOnlineKnown, deviceStatusReady, reloadLocalCounts]);

  const deviceConnectionStatus = bleStatus === 'connected'
    ? 'ble_connected'
    : wifiOnline
      ? 'cloud_online'
      : 'offline';

  const sensorStatus = connectionMode === 'bluetooth_offline'
    ? (bleSensorValid
        ? (activeLatest?.water_status === 'Uncalibrated' ? 'uncalibrated' : 'valid')
        : (bleSensorFault ? bleSensorFault.toLowerCase().replace(/\s+/g, '_') : 'invalid'))
    : (activeLatest
        ? (activeLatest.water_status === 'Uncalibrated' ? 'uncalibrated' : 'valid')
        : 'waiting');

  useEffect(() => {
    if (connectionMode === 'bluetooth_offline') return;
    const uncalibrated = activeLatest?.water_status === 'Uncalibrated';
    if (uncalibrated && !cloudCalibrationAlertedRef.current) {
      cloudCalibrationAlertedRef.current = true;
      const readingKeyValue = activeLatest?.id ?? activeLatest?.created_at ?? newOperationId();
      void recordAlertEvent('sensor_uncalibrated', `sensor-uncalibrated:${readingKeyValue}`)
        .then(() => reloadLocalCounts())
        .catch((alertError) => console.warn('[Alerts] Could not save calibration alert:', alertError));
    } else if (!uncalibrated && activeLatest) {
      cloudCalibrationAlertedRef.current = false;
    }
  }, [activeLatest, connectionMode, reloadLocalCounts]);

  const cloudConnectionStatus = syncStatus === 'syncing' ? 'synchronizing' : backendStatus;

  const suggestBluetooth = !loading
    && bleStatus === 'disconnected'
    && !suggestionDismissed
    && (backendStatus === 'disconnected' || !cloudActivity.isOnline);

  const value = useMemo(() => ({
    ...snapshot,
    isAdmin,
    loading,
    error,
    refresh,
    lastSyncedAt,
    backendStatus,
    // Connection state management
    connectionMode,
    deviceConnectionStatus,
    sensorStatus,
    cloudConnectionStatus,
    wifiOnline,
    activeReadings,
    activeLatest,
    activeActivity,
    // BLE Offline state & actions
    bleStatus,
    bleError,
    deviceLinkState,
    bleReadings,
    bleSensorValid,
    bleSensorFault,
    bleLastReceivedAt,
    bleHeartbeatAt,
    bleCycleState,
    cycleNotification,
    clearCycleNotification,
    connectBle,
    disconnectBle,
    suggestBluetooth,
    dismissBleSuggestion,
    // Offline history & synchronization
    offlineReadings,
    offlineAlerts,
    markLocalAlertRead,
    markAllLocalAlertsRead,
    clearLocalAlert,
    unsyncedCount,
    syncStatus,
    syncError,
    lastCloudSyncAt,
    syncOfflineData,
  }), [
    snapshot, isAdmin, loading, error, refresh, lastSyncedAt, backendStatus,
    connectionMode, deviceConnectionStatus, sensorStatus, cloudConnectionStatus,
    wifiOnline, activeReadings, activeLatest, activeActivity,
    bleStatus, bleError, deviceLinkState, bleReadings, bleSensorValid, bleSensorFault,
    bleLastReceivedAt, bleHeartbeatAt, bleCycleState, cycleNotification, clearCycleNotification,
    connectBle, disconnectBle, suggestBluetooth, dismissBleSuggestion,
    offlineReadings, offlineAlerts, markLocalAlertRead,
    markAllLocalAlertsRead, clearLocalAlert,
    unsyncedCount, syncStatus, syncError, lastCloudSyncAt, syncOfflineData,
  ]);

  return (
    <AquasenseContext.Provider value={value}>
      {children}
    </AquasenseContext.Provider>
  );
}

export function useAquasense() {
  const value = useContext(AquasenseContext);
  if (!value) throw new Error('useAquasense must be used inside AquasenseProvider.');
  return value;
}
