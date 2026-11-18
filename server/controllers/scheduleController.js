/**
 * server/controllers/scheduleController.js
 * Manages school attendance schedules, late cutoff thresholds, and end times.
 */
const { supabase } = require('../config/supabase');
const supabaseService = require('../services/supabaseService');

const scheduleController = {
  async list(req, res, next) {
    try {
      const { section_id } = req.query;
      const schedules = await supabaseService.getSchedules(section_id);
      return res.json(schedules);
    } catch (err) {
      next(err);
    }
  },

  async update(req, res, next) {
    try {
      const { section_id, start_time, late_after, end_time } = req.body;

      if (!section_id) {
        return res.status(400).json({ error: 'section_id is required.' });
      }

      // Check if schedule exists for this section
      const existing = await supabaseService.getSchedules(section_id);

      let result;
      if (existing && existing.length > 0) {
        const { data, error } = await supabase
          .from('attendance_schedules')
          .update({
            ...(start_time && { start_time }),
            ...(late_after && { late_after }),
            ...(end_time !== undefined && { end_time }),
          })
          .eq('section_id', section_id)
          .select()
          .single();

        if (error) throw error;
        result = data;
      } else {
        const { data, error } = await supabase
          .from('attendance_schedules')
          .insert([{
            section_id: parseInt(section_id, 10),
            start_time: start_time || '07:00:00',
            late_after: late_after || '07:30:00',
            end_time: end_time || '17:00:00',
          }])
          .select()
          .single();

        if (error) throw error;
        result = data;
      }

      await supabaseService.createLog({
        user_id: req.user ? req.user.id : null,
        user_name: req.user ? req.user.full_name : 'Staff',
        role: req.user ? req.user.role : 'Staff',
        action: 'Update Schedule',
        category: 'Schedule',
        details: `Updated schedule for section #${section_id} (Late after: ${late_after}, End time: ${end_time}).`,
        ip_address: req.ip,
      });

      return res.json({ ok: true, data: result });
    } catch (err) {
      next(err);
    }
  },
};

module.exports = scheduleController;
