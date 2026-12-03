import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import mqtt from 'mqtt';
import { aquasenseDeviceId } from './supabase';

const MqttContext = createContext(null);
const TOPIC = 'aquasense/turbidity';
const MAX_LIVE_READINGS = 240;
const MAX_SEEN_IDS = 1000;
const wsUrl = process.env.EXPO_PUBLIC_EMQX_WS_URL || 'wss://xcc10f2a.ala.asia-southeast1.emqxsl.com:8084/mqtt';
const username = process.env.EXPO_PUBLIC_EMQX_USERNAME;
const password = process.env.EXPO_PUBLIC_EMQX_PASSWORD;
const configured = Boolean(username && password && aquasenseDeviceId);

function normalizeMessage(topic, bytes) {
  if (topic !== TOPIC) return null;
  let body;
  try { body = JSON.parse(bytes.toString()); } catch { return null; }
  const raw = Number(body?.raw_adc ?? body?.turbidity_value ?? body?.turbidity);
  const timestamp = body?.timestamp || body?.recorded_at;
  const createdAt = Date.parse(timestamp);
  const readingId = body?.reading_id;
  const validId = typeof readingId === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(readingId);
  if (!aquasenseDeviceId || body?.device_id !== aquasenseDeviceId || !validId ||
      !Number.isInteger(raw) || raw < 0 || raw > 4095 || !Number.isFinite(createdAt)) return null;
  return {
    id: `mqtt:${readingId}`,
    device_reading_id: readingId,
    device_id: body.device_id,
    turbidity_value: raw,
    water_status: typeof body.water_status === 'string' ? body.water_status : 'Uncalibrated',
    created_at: new Date(createdAt).toISOString(),
    data_source: 'physical_sensor',
  };
}

export function MqttProvider({ children }) {
  const [readings, setReadings] = useState([]);
  const [status, setStatus] = useState(configured ? 'connecting' : 'unconfigured');
  const [error, setError] = useState(configured ? '' : 'Set the read-only EMQX credentials and Supabase device ID in the local Expo environment.');
  const [now, setNow] = useState(0);
  const seenIds = useRef(new Set());

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!username || !password || !aquasenseDeviceId) {
      return undefined;
    }
    let active = true;
    const clientId = `AquaSenseMobile-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const client = mqtt.connect(wsUrl, {
      clientId,
      username,
      password,
      clean: true,
      keepalive: 30,
      connectTimeout: 12000,
      reconnectPeriod: 3000,
      reconnectOnConnackError: true,
      forceNativeWebSocket: true,
    });

    client.on('connect', () => {
      if (!active) return;
      client.subscribe(TOPIC, { qos: 0 }, (subscribeError) => {
        if (!active) return;
        if (subscribeError) {
          setError('Could not subscribe to the turbidity topic.');
          setStatus('error');
        } else {
          setError('');
          setStatus('connected');
        }
      });
    });
    client.on('message', (topic, payload) => {
      if (!active) return;
      const incoming = normalizeMessage(topic, payload);
      if (!incoming || seenIds.current.has(incoming.device_reading_id)) return;
      setNow(Date.now());
      seenIds.current.add(incoming.device_reading_id);
      if (seenIds.current.size > MAX_SEEN_IDS) {
        seenIds.current.delete(seenIds.current.values().next().value);
      }
      setReadings((current) => {
        return [...current, incoming]
          .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))
          .slice(-MAX_LIVE_READINGS);
      });
    });
    client.on('reconnect', () => active && setStatus('reconnecting'));
    client.on('offline', () => active && setStatus('disconnected'));
    client.on('close', () => active && setStatus('disconnected'));
    client.on('error', () => {
      if (!active) return;
      setError('EMQX connection failed. Check the broker account, network, and topic permissions.');
      setStatus('reconnecting');
    });
    return () => {
      active = false;
      client.end(true);
    };
  }, []);

  const clear = useCallback(() => setReadings([]), []);
  const value = useMemo(() => ({ readings, latest: readings[readings.length - 1] || null, status, error, clear, now }), [readings, status, error, clear, now]);
  return <MqttContext.Provider value={value}>{children}</MqttContext.Provider>;
}

export function useMqtt() {
  const value = useContext(MqttContext);
  if (!value) throw new Error('useMqtt must be used inside MqttProvider.');
  return value;
}
