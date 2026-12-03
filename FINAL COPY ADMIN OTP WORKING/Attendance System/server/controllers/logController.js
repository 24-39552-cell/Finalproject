/**
 * server/controllers/logController.js
 * Activity logs controller with category filtering.
 */
const { supabase } = require('../config/supabase');
const supabaseService = require('../services/supabaseService');
const { buildAttendanceReportDescription } = require('../utils/attendanceReportLog');

const logController = {
  async list(req, res, next) {
    try {
      const { category, cat, limit, page, offset: qOffset, q } = req.query;
      const catFilter = category || cat;
      const take = limit ? parseInt(limit, 10) : 10;
      const offset = qOffset !== undefined
        ? parseInt(qOffset, 10)
        : (page ? (parseInt(page, 10) - 1) * take : 0);

      let query = supabase
        .from('activity_logs')
        .select('*', { count: 'exact' })
        .order('created_at', { ascending: false })
        .range(offset, offset + take - 1);

      if (catFilter && catFilter !== 'all' && catFilter !== 'All Categories') {
        const normalizedCategory = String(catFilter).trim().toLowerCase();
        if (normalizedCategory === 'manual attendance modification' ||
            normalizedCategory === 'attendance correction or manual modification') {
          query = query.in('category', [
            'Manual Attendance Modification',
            'Attendance Correction or Manual Modification',
          ]);
        } else {
          query = query.ilike('category', `%${catFilter}%`);
        }
      }
      if (q) {
        query = query.or(`action.ilike.%${q}%,details.ilike.%${q}%,user_label.ilike.%${q}%`);
      }

      const { data, count, error } = await query;
      if (error) throw error;

      return res.json({
        total: count || (data ? data.length : 0),
        rows: data || [],
      });
    } catch (err) {
      next(err);
    }
  },

  async create(req, res, next) {
    try {
      const { action, category, details, result } = req.body;
      const newLog = await supabaseService.createLog({
        user_id: req.user ? req.user.id : null,
        user_name: req.user ? (req.user.full_name || req.user.username) : 'System',
        role: req.user ? req.user.role : 'System',
        action: action || 'Activity',
        category: category || 'System',
        details: details || '',
        result: result || 'Success',
        ip_address: req.ip,
      });

      return res.status(201).json({ ok: true, data: newLog });
    } catch (err) {
      next(err);
    }
  },

  async createAttendanceReport(req, res, next) {
    try {
      const { action } = req.body || {};
      if (!['Exported Excel', 'Generated Report', 'Copied Excel Data'].includes(action)) {
        return res.status(400).json({ error: 'Unsupported attendance report activity action.' });
      }

      const log = await supabaseService.createLog({
        user_id: req.user.id || req.user.user_id,
        user_name: req.user.full_name || req.user.email || 'Authenticated User',
        role: req.user.role,
        action,
        category: 'Attendance Report Generation',
        details: buildAttendanceReportDescription(action),
        ip_address: req.ip,
      });
      if (!log) {
        return res.status(503).json({ error: 'Unable to record the attendance report activity.' });
      }
      return res.status(201).json({ ok: true, data: log });
    } catch (err) {
      next(err);
    }
  },
};

module.exports = logController;
