import {
  getOfflineAlerts,
  saveOfflineAlert,
} from './offlineStorage';
import { aquasenseDeviceId } from './supabase';

export const ALERT_DEFINITIONS = {
  device_offline: {
    title: 'Device Offline',
    description: 'The ESP32 heartbeat stopped or its connection was lost.',
    severity: 'critical',
  },
  device_online: {
    title: 'Device Online',
    description: 'The ESP32 heartbeat has resumed and the device is online.',
    severity: 'info',
  },
  sensor_disconnected: {
    title: 'Sensor Disconnected',
    description: 'The turbidity sensor returned an invalid reading. Check its connection.',
    severity: 'warning',
  },
  sensor_uncalibrated: {
    title: 'Sensor Uncalibrated',
    description: 'Calibration is not configured, so water quality cannot be reliably interpreted.',
    severity: 'warning',
  },
  cloud_sync_successful: {
    title: 'Cloud Sync Successful',
    description: 'Queued offline readings were uploaded to Supabase.',
    severity: 'info',
  },
  cloud_sync_failed: {
    title: 'Cloud Sync Failed',
    description: 'Queued readings could not be uploaded. They remain saved on this device.',
    severity: 'warning',
  },
  filtration_cycle_started: {
    title: 'Filtration Cycle Started',
    description: 'A manual filtration cycle has started.',
    severity: 'info',
  },
  filtration_cycle_completed: {
    title: 'Filtration Cycle Completed',
    description: 'A manual filtration cycle has completed.',
    severity: 'info',
  },
};

export async function recordAlertEvent(eventType, eventKey, createdAt = new Date().toISOString()) {
  const definition = ALERT_DEFINITIONS[eventType];
  if (!definition || typeof eventKey !== 'string' || !eventKey) {
    throw new Error('A valid alert type and event key are required.');
  }

  const alert = {
    id: `local-alert:${eventKey}`,
    device_id: aquasenseDeviceId || null,
    event_type: eventType,
    event_key: eventKey,
    title: definition.title,
    description: definition.description,
    message: definition.description,
    severity: definition.severity,
    is_read: false,
    is_synced: false,
    created_at: createdAt,
    source_mode: 'app_event',
  };
  await saveOfflineAlert(alert);
  return alert;
}

export async function recordCloudSyncFailure() {
  const alerts = await getOfflineAlerts();
  const latestFailure = alerts.find((alert) => alert.event_type === 'cloud_sync_failed');
  const latestSuccess = alerts.find((alert) => alert.event_type === 'cloud_sync_successful');
  const failureIsActive = latestFailure
    && (!latestSuccess || Date.parse(latestFailure.created_at) > Date.parse(latestSuccess.created_at));
  const eventKey = failureIsActive
    ? latestFailure.event_key
    : `cloud-sync-failed:${Date.now()}`;
  return recordAlertEvent('cloud_sync_failed', eventKey);
}
