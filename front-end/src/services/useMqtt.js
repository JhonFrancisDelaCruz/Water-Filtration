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
let localReadingSequence = 0;

function optionalNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : NaN;
}

function normalizeMode(value) {
  const mode = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (mode === 'analog' || mode === 'a') return 'analog';
  if (mode === 'digital' || mode === 'd') return 'digital';
  return null;
}

function normalizeMessage(topic, bytes) {
  if (topic !== TOPIC) return null;
  let body;
  try { body = JSON.parse(bytes.toString()); } catch { return null; }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;

  const mode = normalizeMode(body.mode);
  const raw = optionalNumber(body.raw_adc ?? body.turbidity_value ?? body.turbidity);
  const ntu = optionalNumber(body.ntu);
  const voltage = optionalNumber(body.voltage);
  const rawDigitalState = body.digitalState ?? body.digital_state;
  const digitalState = rawDigitalState === null || rawDigitalState === undefined
    ? null
    : Number(rawDigitalState);
  const timestamp = body.timestamp || body.recorded_at;
  const createdAt = timestamp ? Date.parse(timestamp) : Date.now();
  const deviceId = body.device_id || aquasenseDeviceId;
  const readingId = body.reading_id;
  const validId = typeof readingId === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(readingId);
  if (!aquasenseDeviceId || deviceId !== aquasenseDeviceId ||
      (readingId && !validId) || !Number.isFinite(createdAt)) return null;

  if (raw !== null && (!Number.isInteger(raw) || raw < 0 || raw > 4095)) return null;
  if (ntu !== null && (!Number.isFinite(ntu) || ntu < 0)) return null;
  if (voltage !== null && (!Number.isFinite(voltage) || voltage < 0 || voltage > 5)) return null;
  if (digitalState !== null && digitalState !== 0 && digitalState !== 1) return null;
  if (!mode && (raw === null || !Number.isInteger(raw))) return null;

  const effectiveReadingId = readingId || `local-${Date.now()}-${++localReadingSequence}`;
  return {
    id: `mqtt:${effectiveReadingId}`,
    device_reading_id: effectiveReadingId,
    device_id: deviceId,
    mode,
    ntu: mode === 'digital' ? null : ntu,
    voltage: mode === 'digital' ? null : voltage,
    digital_state: mode === 'digital' ? digitalState : null,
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
