import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { connectToAquaSenseWifi, disconnectAquaSenseWifi } from './esp32Wifi';
import { normalizeDeviceId } from './deviceScope';

const DeviceContext = createContext(null);
const DEVICE_KEY = 'aquasense.localDevice.v2';
const ACTIVE_KEY = 'aquasense.activeDeviceId.v2';

export function DeviceProvider({ children }) {
  const [activeDevice, setActiveDevice] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadDevices = useCallback(async () => {
    setLoading(true);
    try {
      const raw = await AsyncStorage.getItem(DEVICE_KEY);
      const saved = raw ? JSON.parse(raw) : null;
      const id = normalizeDeviceId(saved?.id || saved?.device_id);
      const device = id ? { ...saved, id, device_name: saved?.device_name || 'AquaSense ESP32' } : null;
      setActiveDevice(device);
      setError('');
      return device ? [device] : [];
    } catch (e) {
      setError(e?.message || 'Could not load the saved AquaSense device.');
      return [];
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void loadDevices(); }, [loadDevices]);

  const connectLocalDevice = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const physical = await connectToAquaSenseWifi();
      const id = normalizeDeviceId(physical?.device_id);
      if (!id) throw new Error('The ESP32 did not provide a valid device ID.');
      const device = {
        id,
        device_name: physical?.name || physical?.device_name || 'AquaSense ESP32',
        is_online: true,
        last_seen: new Date().toISOString(),
        connection_type: 'direct_wifi',
      };
      await AsyncStorage.setItem(DEVICE_KEY, JSON.stringify(device));
      await AsyncStorage.setItem(ACTIVE_KEY, id);
      setActiveDevice(device);
      return device;
    } catch (e) {
      setError(e?.message || 'Could not connect to AquaSense-ESP32.');
      throw e;
    } finally {
      setLoading(false);
    }
  }, []);

  const selectDevice = useCallback(async (deviceId) => {
    const id = normalizeDeviceId(deviceId);
    if (!activeDevice || activeDevice.id !== id) throw new Error('Connect to your AquaSense ESP32 first.');
    return activeDevice;
  }, [activeDevice]);

  const clearActiveDevice = useCallback(async () => {
    await disconnectAquaSenseWifi();
    await AsyncStorage.multiRemove([DEVICE_KEY, ACTIVE_KEY, 'aquasense.activeDeviceId']);
    setActiveDevice(null);
  }, []);

  const setOfflineModeEnabled = useCallback(async () => true, []);
  const refreshSelectedDevice = useCallback(async () => loadDevices(), [loadDevices]);

  const value = useMemo(() => ({
    devices: activeDevice ? [activeDevice] : [],
    activeDevice,
    activeDeviceId: activeDevice?.id || '',
    isOwner: Boolean(activeDevice),
    ownershipOffline: true,
    loading,
    loadedUserId: 'local',
    assignmentStatus: activeDevice ? 'confirmed' : 'unavailable',
    offlineModeEnabled: true,
    offlineModeLoading: false,
    offlineModeError: '',
    setOfflineModeEnabled,
    connectLocalDevice,
    error,
    loadDevices,
    selectDevice,
    clearActiveDevice,
    refreshSelectedDevice,
  }), [activeDevice, loading, setOfflineModeEnabled, connectLocalDevice, error, loadDevices, selectDevice, clearActiveDevice, refreshSelectedDevice]);

  return <DeviceContext.Provider value={value}>{children}</DeviceContext.Provider>;
}

export function useDevice() {
  const value = useContext(DeviceContext);
  if (!value) throw new Error('useDevice must be used inside DeviceProvider.');
  return value;
}
