/**
 * server/controllers/logController.js
 * Activity logs controller with category filtering.
 */
const { supabase } = require('../config/supabase');
const supabaseService = require('../services/supabaseService');

const logController = {
  async list(req, res, next) {
    try {
      const { category, limit, page } = req.query;
      const take = limit ? parseInt(limit, 10) : 50;
      const offset = page ? (parseInt(page, 10) - 1) * take : 0;

      let query = supabase
        .from('activity_logs')
        .select('*', { count: 'exact' })
        .order('created_at', { ascending: false })
        .range(offset, offset + take - 1);

      if (category && category !== 'all') {
        query = query.ilike('category', `%${category}%`);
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
      const { action, category, details } = req.body;
      const newLog = await supabaseService.createLog({
        user_id: req.user ? req.user.id : null,
        user_name: req.user ? req.user.full_name : 'System',
        role: req.user ? req.user.role : 'System',
        action: action || 'Activity',
        category: category || 'System',
        details: details || '',
        ip_address: req.ip,
      });

      return res.status(201).json({ ok: true, data: newLog });
    } catch (err) {
      next(err);
    }
  },
};

module.exports = logController;
