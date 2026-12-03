
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { aquasenseDeviceId, getDeviceSnapshot, supabase } from './supabase';

const AquasenseContext = createContext(null);
const MAX_READINGS_IN_MEMORY = 200;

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

export function AquasenseProvider({ children, refreshMs = 30000 }) {
  const [snapshot, setSnapshot] = useState({ device: null, readings: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [lastSyncedAt, setLastSyncedAt] = useState(null);
  const [backendStatus, setBackendStatus] = useState('connecting');
  const inFlight = useRef(false);

  const refresh = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      const next = await getDeviceSnapshot();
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
      setError(e?.message || 'Could not load device data.');
      setBackendStatus((status) => status === 'connected' ? 'reconnecting' : 'disconnected');
    } finally {
      inFlight.current = false;
      setLoading(false);
    }
  }, []);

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
      })
      .subscribe((status) => {
        if (!active) return;
        if (status === 'SUBSCRIBED') setBackendStatus('connected');
        else if (status === 'CLOSED') setBackendStatus('disconnected');
        else setBackendStatus((current) => current === 'connected' ? 'reconnecting' : 'connecting');
      });

    return () => {
      active = false;
      clearTimeout(initial);
      clearInterval(timer);
      if (channel) void supabase.removeChannel(channel);
    };
  }, [refresh, refreshMs]);

  return (
    <AquasenseContext.Provider value={{ ...snapshot, loading, error, refresh, lastSyncedAt, backendStatus }}>
      {children}
    </AquasenseContext.Provider>
  );
}

export function useAquasense() {
  const value = useContext(AquasenseContext);
  if (!value) throw new Error('useAquasense must be used inside AquasenseProvider.');
  return value;
}
