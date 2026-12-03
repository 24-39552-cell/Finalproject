const crypto = require('crypto');
const { getFingerprintSupabase } = require('../config/fingerprintSupabase');

function safeEqual(left, right) {
  const a = Buffer.from(String(left || ''));
  const b = Buffer.from(String(right || ''));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function configuredDeviceKey(deviceId) {
  let keys;
  try {
    keys = JSON.parse(process.env.FINGERPRINT_DEVICE_KEYS_JSON || '{}');
  } catch (err) {
    const configError = new Error('FINGERPRINT_DEVICE_KEYS_JSON must contain a valid JSON object.');
    configError.status = 503;
    throw configError;
  }
  return keys && typeof keys === 'object' && !Array.isArray(keys) ? keys[deviceId] : null;
}

async function fingerprintDeviceAuth(req, res, next) {
  const body = req.body || {};
  const deviceId = String(req.params.deviceId || body.device_id || req.headers['x-device-id'] || '').trim();
  const providedKey = String(req.headers['x-device-key'] || '').trim();
  if (!deviceId || !providedKey) {
    return res.status(401).json({ error: 'Device ID and X-Device-Key are required.' });
  }

  let expectedKey;
  try {
    expectedKey = configuredDeviceKey(deviceId);
  } catch (err) {
    return next(err);
  }
  if (!expectedKey || !safeEqual(providedKey, expectedKey)) {
    return res.status(401).json({ error: 'Unauthorized fingerprint device.' });
  }

  try {
    const supabase = getFingerprintSupabase();
    const { data: device, error } = await supabase
      .from('fingerprint_devices')
      .select('device_id, is_active')
      .eq('device_id', deviceId)
      .maybeSingle();
    if (error) throw error;
    if (!device || !device.is_active) {
      return res.status(401).json({ error: 'Fingerprint device is not registered or is disabled.' });
    }

    const { error: updateError } = await supabase
      .from('fingerprint_devices')
      .update({ last_seen_at: new Date().toISOString(), updated_at: new Date().toISOString() })
      .eq('device_id', deviceId);
    if (updateError) throw updateError;

    req.fingerprintDevice = { deviceId, deviceKey: providedKey };
    return next();
  } catch (err) {
    return next(err);
  }
}

module.exports = fingerprintDeviceAuth;
