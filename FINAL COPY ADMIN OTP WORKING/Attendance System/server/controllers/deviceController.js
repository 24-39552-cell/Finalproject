/**
 * Device management endpoints for the administrator portal.
 */
const crypto = require('crypto');
const { supabase } = require('../config/supabase');
const supabaseService = require('../services/supabaseService');
const {
  getArchivedByLabel,
  buildArchivePatch,
  excludeArchived,
  mapArchiveSchemaError,
} = require('../utils/archiveHelpers');

const DEVICE_STATUSES = new Set(['Online', 'Offline', 'Error', 'Maintenance']);

const deviceController = {
  async list(req, res, next) {
    try {
      const { data, error } = await supabase
        .from('devices')
        .select('*')
        .order('name');
      if (error) throw error;

      const devices = excludeArchived(data).map((device) => ({
        ...device,
        status: device.status === 'Online' && device.last_seen &&
          Date.now() - Date.parse(device.last_seen) > 5 * 60 * 1000
          ? 'Offline'
          : device.status,
      }));
      return res.json(devices);
    } catch (err) {
      next(err);
    }
  },

  async create(req, res, next) {
    try {
      const deviceCode = String(req.body.device_code || '').trim();
      const name = String(req.body.name || '').trim();
      const location = String(req.body.location || '').trim();
      const status = req.body.status || 'Offline';
      if (!deviceCode || !name) {
        return res.status(400).json({ error: 'Device code and name are required.' });
      }
      if (!DEVICE_STATUSES.has(status)) {
        return res.status(400).json({ error: 'Invalid device status.' });
      }

      const deviceKey = crypto.randomBytes(32).toString('hex');
      const { data, error } = await supabase
        .from('devices')
        .insert([{
          device_code: deviceCode,
          name,
          location,
          status,
          device_key: deviceKey,
        }])
        .select('id')
        .single();
      if (error) throw error;

      await supabaseService.createLog({
        user_id: req.user.id,
        user_name: req.user.full_name,
        role: req.user.role,
        action: 'DEVICE_REGISTERED',
        category: 'Devices',
        details: `${name} (${deviceCode})`,
        ip_address: req.ip,
      });
      return res.status(201).json({ ok: true, id: data.id, device_key: deviceKey });
    } catch (err) {
      next(err);
    }
  },

  async update(req, res, next) {
    try {
      const id = req.params.id || req.query.id || req.body.id;
      if (!id) return res.status(400).json({ error: 'Device ID is required.' });
      if (req.body.status !== undefined && !DEVICE_STATUSES.has(req.body.status)) {
        return res.status(400).json({ error: 'Invalid device status.' });
      }
      const update = {};
      if (req.body.name !== undefined) update.name = String(req.body.name).trim();
      if (req.body.location !== undefined) update.location = String(req.body.location).trim();
      if (req.body.status !== undefined) update.status = req.body.status;
      const { data, error } = await supabase
        .from('devices')
        .update(update)
        .eq('id', id)
        .select('id, name, device_code')
        .single();
      if (error) throw error;
      await supabaseService.createLog({
        user_id: req.user.id,
        user_name: req.user.full_name,
        role: req.user.role,
        action: 'DEVICE_UPDATED',
        category: 'Devices',
        details: `${data.name} (${data.device_code})`,
        ip_address: req.ip,
      });
      return res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  },

  async delete(req, res, next) {
    try {
      const id = req.params.id || req.query.id;
      if (!id) return res.status(400).json({ error: 'Device ID is required.' });
      const db = typeof supabaseService.getAdminClient === 'function' ? supabaseService.getAdminClient() : supabase;
      const { data: device } = await db
        .from('devices')
        .select('id, name, device_code')
        .eq('id', id)
        .maybeSingle();
      const { data: archivedRows, error } = await db
        .from('devices')
        .update(buildArchivePatch(getArchivedByLabel(req)))
        .eq('id', id)
        .select('id, is_archived');
      if (error) throw mapArchiveSchemaError(error);
      if (!archivedRows || !archivedRows.length) {
        return res.status(404).json({ error: 'Device could not be archived.' });
      }
      await supabaseService.createLog({
        user_id: req.user ? req.user.id : null,
        user_name: req.user ? req.user.full_name : 'Admin',
        role: req.user ? req.user.role : 'Administrator',
        action: 'ARCHIVE_DEVICE',
        category: 'Devices',
        details: device ? `Moved device to Archive: ${device.name} (${device.device_code}).` : `Moved device #${id} to Archive.`,
        ip_address: req.ip,
      });
      return res.json({ ok: true, archived: true, message: 'Device moved to Archive.' });
    } catch (err) {
      next(err);
    }
  },
};

module.exports = deviceController;
