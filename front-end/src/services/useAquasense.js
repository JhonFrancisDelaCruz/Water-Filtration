import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { connectToAquaSenseWifi, disconnectAquaSenseWifi, getAquaSenseWifiJson, isAquaSenseWifiConnected } from './esp32Wifi';
import { useDevice } from './deviceContext';
import {
  clearOfflineAlert,
  clearOfflineReadings,
  deleteOfflineReading,
  getOfflineAlerts,
  getOfflineReadings,
  markAllOfflineAlertsRead,
  markOfflineAlertRead,
  saveOfflineReading,
} from './offlineStorage';
import { normalizeNtuValue } from './ntuMeasurements';

const AquasenseContext = createContext(null);
const MAX_READINGS_IN_MEMORY = 200;
const POLL_INTERVAL_MS = 2000;
const PERSIST_INTERVAL_MS = 5000;

function createReadingId() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (character) => {
    const random = Math.floor(Math.random() * 16);
    return (character === 'x' ? random : (random & 0x3) | 0x8).toString(16);
  });
}

function mergeReadings(...groups) {
  const byId = new Map();
  groups.flat().forEach((reading) => {
    const id = String(reading?.device_reading_id || reading?.id || '');
    if (id) byId.set(id, reading);
  });
  return [...byId.values()]
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
    .slice(0, MAX_READINGS_IN_MEMORY);
}

export function AquasenseProvider({ children }) {
  const {
    activeDevice,
    activeDeviceId,
    connectLocalDevice,
    loading: deviceLoading,
  } = useDevice();

  const [wifiApStatus, setWifiApStatus] = useState('disconnected');
  const [wifiApError, setWifiApError] = useState('');
  const [wifiApReadings, setWifiApReadings] = useState([]);
  const [wifiApSensorValid, setWifiApSensorValid] = useState(false);
  const [wifiApLastReceivedAt, setWifiApLastReceivedAt] = useState(null);
  const [wifiApCycleState, setWifiApCycleState] = useState(null);
  const [offlineReadings, setOfflineReadings] = useState([]);
  const [offlineAlerts, setOfflineAlerts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const activeDeviceIdRef = useRef(activeDeviceId);
  const pollTimerRef = useRef(null);
  const connectPromiseRef = useRef(null);
  const lastPersistedAtRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    activeDeviceIdRef.current = activeDeviceId;
  }, [activeDeviceId]);

  const reloadLocalData = useCallback(async (deviceId = activeDeviceId) => {
    if (!deviceId) {
      if (mountedRef.current) {
        setOfflineReadings([]);
        setOfflineAlerts([]);
      }
      return;
    }
    const [readings, alerts] = await Promise.all([
      getOfflineReadings(deviceId),
      getOfflineAlerts(deviceId),
    ]);
    if (mountedRef.current && activeDeviceIdRef.current === deviceId) {
      setOfflineReadings(readings);
      setOfflineAlerts(alerts);
    }
  }, [activeDeviceId]);

  const pollWifiApOnce = useCallback(async (deviceId) => {
    const [reading, status, cycle] = await Promise.all([
      getAquaSenseWifiJson('/api/v1/readings/current', { deviceId, timeoutMs: 5000 }),
      getAquaSenseWifiJson('/api/v1/status', { timeoutMs: 5000 }),
      getAquaSenseWifiJson('/api/v1/cycles', { timeoutMs: 5000 }),
    ]);
    if (activeDeviceIdRef.current !== deviceId) return;
    if (status?.connected !== true || status?.wifi_ap !== true) {
      throw new Error('The AquaSense ESP32 access point is not responding.');
    }

    const ntuValue = normalizeNtuValue(reading?.ntu_value);
    const receivedAt = new Date();
    setWifiApLastReceivedAt(receivedAt);
    setWifiApSensorValid(reading?.valid === true && ntuValue !== null);
    setWifiApCycleState(cycle && typeof cycle === 'object' ? { ...cycle, device_id: deviceId } : null);

    if (reading?.valid === true && ntuValue !== null
        && receivedAt.getTime() - lastPersistedAtRef.current >= PERSIST_INTERVAL_MS) {
      lastPersistedAtRef.current = receivedAt.getTime();
      const epoch = Number(reading.created_at_epoch);
      const createdAt = Number.isFinite(epoch) && epoch > 1700000000
        ? new Date(epoch * 1000).toISOString()
        : receivedAt.toISOString();
      const id = createReadingId();
      const row = {
        id: `wifi-ap:${id}`,
        device_reading_id: id,
        device_id: deviceId,
        ntu_value: ntuValue,
        water_status: ['Good', 'Warning', 'Poor', 'Uncalibrated'].includes(reading.water_status)
          ? reading.water_status
          : 'Uncalibrated',
        created_at: createdAt,
        data_source: 'physical_sensor',
        source_mode: 'wifi_ap_local',
      };
      setWifiApReadings((current) => mergeReadings([row], current));
      await saveOfflineReading(row);
      await reloadLocalData(deviceId);
    }
  }, [reloadLocalData]);

  const connectWifiAp = useCallback(() => {
    if (connectPromiseRef.current) return connectPromiseRef.current;
    const operation = (async () => {
      if (pollTimerRef.current) {
        clearInterval(pollTimerRef.current);
        pollTimerRef.current = null;
      }
      setWifiApStatus('connecting');
      setWifiApError('');
      setLoading(true);
      try {
        let physicalDevice;
        if (!activeDeviceId) {
          physicalDevice = await connectLocalDevice();
        } else if (await isAquaSenseWifiConnected()) {
          physicalDevice = await getAquaSenseWifiJson('/api/v1/device', { timeoutMs: 5000 });
        } else {
          physicalDevice = await connectLocalDevice();
        }
        const deviceId = String(physicalDevice?.device_id || physicalDevice?.id || '').toLowerCase();
        if (!deviceId) throw new Error('The ESP32 did not provide its device ID.');
        if (activeDeviceId && activeDeviceId !== deviceId) {
          throw new Error('The connected ESP32 is different from the device saved on this phone.');
        }
        activeDeviceIdRef.current = deviceId;
        await reloadLocalData(deviceId);
        await pollWifiApOnce(deviceId);
        setWifiApStatus('connected');
        setWifiApError('');
        pollTimerRef.current = setInterval(() => {
          void pollWifiApOnce(deviceId).catch((pollError) => {
            if (activeDeviceIdRef.current !== deviceId) return;
            if (pollTimerRef.current) {
              clearInterval(pollTimerRef.current);
              pollTimerRef.current = null;
            }
            setWifiApStatus('error');
            setWifiApError(pollError?.message || 'The ESP32 Wi-Fi connection was lost.');
            setWifiApSensorValid(false);
          });
        }, POLL_INTERVAL_MS);
      } catch (connectionError) {
        if (pollTimerRef.current) {
          clearInterval(pollTimerRef.current);
          pollTimerRef.current = null;
        }
        await disconnectAquaSenseWifi();
        setWifiApStatus('error');
        setWifiApError(connectionError?.message || 'Could not connect to AquaSense-ESP32.');
        setError(connectionError?.message || 'Could not connect to AquaSense-ESP32.');
        throw connectionError;
      } finally {
        setLoading(false);
      }
    })();
    const tracked = operation.finally(() => {
      if (connectPromiseRef.current === tracked) connectPromiseRef.current = null;
    });
    connectPromiseRef.current = tracked;
    return tracked;
  }, [activeDeviceId, connectLocalDevice, pollWifiApOnce, reloadLocalData]);

  const disconnectWifiAp = useCallback(async () => {
    if (pollTimerRef.current) {
      clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    await disconnectAquaSenseWifi();
    if (mountedRef.current) {
      setWifiApStatus('disconnected');
      setWifiApSensorValid(false);
    }
  }, []);

  const refresh = useCallback(async () => {
    if (!activeDeviceId) return connectWifiAp();
    await pollWifiApOnce(activeDeviceId);
    await reloadLocalData(activeDeviceId);
  }, [activeDeviceId, connectWifiAp, pollWifiApOnce, reloadLocalData]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (pollTimerRef.current) clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
      void disconnectAquaSenseWifi();
    };
  }, []);

  useEffect(() => {
    if (!activeDeviceId) return;
    void reloadLocalData(activeDeviceId).catch((storageError) => {
      setError(storageError?.message || 'Could not load local AquaSense data.');
    });
  }, [activeDeviceId, reloadLocalData]);

  useEffect(() => {
    if (deviceLoading || wifiApStatus === 'connected' || wifiApStatus === 'connecting') return;
    void connectWifiAp().catch((connectionError) => {
      console.warn('[AquaSense] ESP32 AP auto-connect:', connectionError?.message || connectionError);
    });
  }, [connectWifiAp, deviceLoading, wifiApStatus]);

  const activeReadings = useMemo(
    () => mergeReadings(wifiApReadings, offlineReadings),
    [wifiApReadings, offlineReadings],
  );
  const activeLatest = activeReadings[0] || null;

  const clearLocalHistory = useCallback(async () => {
    if (!activeDeviceId) return 0;
    const deleted = await clearOfflineReadings(activeDeviceId);
    setOfflineReadings([]);
    setWifiApReadings([]);
    return deleted;
  }, [activeDeviceId]);

  const deleteLocalReading = useCallback(async (readingId) => {
    if (!activeDeviceId) return 0;
    const result = await deleteOfflineReading(activeDeviceId, readingId);
    setOfflineReadings(result.readings);
    setWifiApReadings((rows) => rows.filter((row) => String(row.device_reading_id || row.id) !== String(readingId)));
    return result.deleted;
  }, [activeDeviceId]);

  const markLocalAlertRead = useCallback(async (alertId) => {
    if (!activeDeviceId) return;
    const next = await markOfflineAlertRead(activeDeviceId, alertId);
    setOfflineAlerts(next);
  }, [activeDeviceId]);

  const markAllLocalAlertsRead = useCallback(async () => {
    if (!activeDeviceId) return;
    const next = await markAllOfflineAlertsRead(activeDeviceId);
    setOfflineAlerts(next);
  }, [activeDeviceId]);

  const clearLocalAlert = useCallback(async (alertId) => {
    if (!activeDeviceId) return;
    const next = await clearOfflineAlert(activeDeviceId, alertId);
    setOfflineAlerts(next);
  }, [activeDeviceId]);

  const value = useMemo(() => ({
    activeDeviceId,
    activeDevice,
    isOwner: Boolean(activeDevice),
    offlineModeEnabled: true,
    offlineModeLoading: false,
    connectionMode: 'wifi_ap_offline',
    deviceConnectionStatus: wifiApStatus === 'connected' ? 'wifi_ap_connected' : 'offline',
    backendStatus: 'offline',
    wifiOnline: false,
    wifiApStatus,
    wifiApError,
    wifiApReadings,
    wifiApSensorValid,
    wifiApLastReceivedAt,
    wifiApCycleState,
    connectWifiAp,
    disconnectWifiAp,
    activeReadings,
    activeLatest,
    offlineReadings,
    offlineAlerts,
    loading,
    error,
    refresh,
    clearLocalHistory,
    deleteLocalReading,
    markLocalAlertRead,
    markAllLocalAlertsRead,
    clearLocalAlert,
    sensorStatus: wifiApSensorValid ? 'valid' : 'waiting',
    cloudConnectionStatus: 'offline',
  }), [
    activeDeviceId, activeDevice, wifiApStatus, wifiApError, wifiApReadings,
    wifiApSensorValid, wifiApLastReceivedAt, wifiApCycleState, connectWifiAp,
    disconnectWifiAp, activeReadings, activeLatest, offlineReadings, offlineAlerts,
    loading, error, refresh, clearLocalHistory, deleteLocalReading,
    markLocalAlertRead, markAllLocalAlertsRead, clearLocalAlert,
  ]);

  return <AquasenseContext.Provider value={value}>{children}</AquasenseContext.Provider>;
}

export function useAquasense() {
  const value = useContext(AquasenseContext);
  if (!value) throw new Error('useAquasense must be used inside AquasenseProvider.');
  return value;
}
