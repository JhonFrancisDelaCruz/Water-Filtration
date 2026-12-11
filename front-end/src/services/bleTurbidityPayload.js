import {
  normalizeClarityPercentage,
  normalizeSensorVoltage,
} from './ntuMeasurements.js';

const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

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

export function parseBleTurbidityPayload(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const version2 = raw.startsWith('T2|');
  if (!version2 && !raw.startsWith('T|')) return null;
  const parts = raw.split('|');
  if (parts.length < (version2 ? 10 : 8)) return null;

  const offset = version2 ? 0 : 1;
  let adc = null;
  if (!version2) {
    const adcText = parts[1].trim();
    if (!/^-?\d+$/.test(adcText)) return null;
    adc = Number(adcText);
  } else if (parts.length > 11) {
    const adcText = parts[11].trim();
    if (!/^\d+$/.test(adcText)) return null;
    adc = Number(adcText);
    if (adc > 4095) return null;
  }

  const validFlag = parts[2 + offset].trim();
  if (validFlag !== '0' && validFlag !== '1') return null;

  const spreadText = parts[3 + offset].trim();
  if (!/^-?\d+(\.\d+)?$/.test(spreadText)) return null;
  const spread = Number(spreadText);

  const epochText = parts[4 + offset].trim();
  const epoch = /^\d+$/.test(epochText) ? Number(epochText) : 0;

  const statusInfo = mapBleStatusCode(parts[1 + offset].trim());
  const readingId = parts[5 + offset] ? parts[5 + offset].trim() : '';
  const persist = parts[6 + offset].trim() === '1';
  const sensorVoltageText = parts[7 + offset]?.trim() || '';
  const sensorVoltage = /^-?\d+(\.\d+)?$/.test(sensorVoltageText)
    ? Number(sensorVoltageText)
    : null;
  const ntuText = parts[8 + offset]?.trim() || '';
  const ntuValue = /^-?\d+(\.\d+)?$/.test(ntuText)
    ? Number(ntuText)
    : null;
  const calibrationFlag = version2 ? parts[9].trim() : '0';
  if (calibrationFlag !== '0' && calibrationFlag !== '1') return null;
  const ntuCalibrated = calibrationFlag === '1'
    && Number.isFinite(ntuValue)
    && ntuValue >= 0
    && ntuValue <= 3000
    && normalizeSensorVoltage(sensorVoltage) !== null;
  const clarityText = version2 ? parts[10]?.trim() || '' : '';
  const clarityValue = /^-?\d+(\.\d+)?$/.test(clarityText)
    ? Number(clarityText)
    : null;

  const createdAt = Number.isFinite(epoch) && epoch > 1700000000
    ? new Date(epoch * 1000).toISOString()
    : new Date().toISOString();

  return {
    adc: Number.isInteger(adc) && adc >= 0 && adc <= 4095 ? adc : null,
    valid: validFlag === '1' && (version2 || (Number.isInteger(adc) && adc >= 0 && adc <= 4095)),
    waterStatus: statusInfo.waterStatus,
    fault: statusInfo.fault,
    sensorVoltage: normalizeSensorVoltage(sensorVoltage),
    ntuValue: ntuCalibrated ? ntuValue : null,
    ntuCalibrated,
    clarityPercentage: normalizeClarityPercentage(clarityValue),
    spread: Number.isFinite(spread) ? spread : 0,
    createdAt,
    readingId: UUID_V4_RE.test(readingId) ? readingId : '',
    persist,
  };
}
