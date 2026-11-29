import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { aquasenseDeviceId, getDeviceSnapshot, supabase } from './supabase';

const AquasenseContext = createContext(null);

export function AquasenseProvider({ children, refreshMs = 2500 }) {
  const [snapshot, setSnapshot] = useState({ device: null, readings: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [lastSyncedAt, setLastSyncedAt] = useState(null);
  const inFlight = useRef(false);

  const refresh = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      const next = await getDeviceSnapshot();
      setSnapshot(next);
      setLastSyncedAt(new Date());
      setError('');
    } catch (e) {
      setError(e?.message || 'Could not load device data.');
    } finally {
      inFlight.current = false;
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const initial = setTimeout(() => { void refresh(); }, 0);
    const timer = setInterval(() => { void refresh(); }, refreshMs);
    const channel = supabase?.channel(`sensor-readings-${aquasenseDeviceId}`)
      .on('postgres_changes', {
        event: 'INSERT',
        schema: 'public',
        table: 'sensor_readings',
        filter: `device_id=eq.${aquasenseDeviceId}`,
      }, () => { void refresh(); })
      .subscribe();
    return () => {
      clearTimeout(initial);
      clearInterval(timer);
      if (channel) void supabase.removeChannel(channel);
    };
  }, [refresh, refreshMs]);

  return (
    <AquasenseContext.Provider value={{ ...snapshot, loading, error, refresh, lastSyncedAt }}>
      {children}
    </AquasenseContext.Provider>
  );
}

export function useAquasense() {
  const value = useContext(AquasenseContext);
  if (!value) throw new Error('useAquasense must be used inside AquasenseProvider.');
  return value;
}
