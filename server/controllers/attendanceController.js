/**
 * server/controllers/attendanceController.js
 * Controller for attendance records and IoT device scans (ESP32/ESP32-CAM).
 */
const { supabase } = require('../config/supabase');
const attendanceService = require('../services/attendanceService');
const supabaseService = require('../services/supabaseService');

const attendanceController = {
  /**
   * IoT Device Scan endpoint for ESP32 and ESP32-CAM
   * Accepts { student_id, method, timestamp, assignment_id, device_key }
   */
  async deviceScan(req, res, next) {
    try {
      const payload = req.body || {};
      const result = await attendanceService.processDeviceScan(payload);

      if (result.already_recorded) {
        return res.status(409).json(result);
      }
      return res.status(200).json(result);
    } catch (err) {
      if (err.status) {
        return res.status(err.status).json({ error: err.message });
      }
      next(err);
    }
  },

  /**
   * List attendance records with optional filters (date, section_id, status)
   */
  async list(req, res, next) {
    try {
      // Check if this is a query-based device_scan from legacy code (e.g. ?action=device_scan)
      if (req.query && req.query.action === 'device_scan' && req.method === 'POST') {
        return attendanceController.deviceScan(req, res, next);
      }

      const { date, section_id, status, limit } = req.query;
      const records = await supabaseService.getAttendanceRecords({
        date: date || new Date().toISOString().slice(0, 10),
        section_id: section_id ? parseInt(section_id, 10) : undefined,
        status,
        limit: limit ? parseInt(limit, 10) : 100,
      });

      return res.json(records);
    } catch (err) {
      next(err);
    }
  },

  /**
   * Manual attendance creation (from Teacher or Admin portal)
   */
  async create(req, res, next) {
    try {
      const { student_id, section_id, date, status, method, notes, assignment_id } = req.body;

      if (!student_id || !status) {
        return res.status(400).json({ error: 'student_id and status are required.' });
      }

      const scanDate = date || new Date().toISOString().slice(0, 10);
      const scanTime = new Date().toTimeString().slice(0, 8);

      // Check duplicate
      const duplicate = await supabaseService.checkDuplicateAttendance(student_id, scanDate, assignment_id);
      if (duplicate) {
        return res.status(409).json({
          error: 'Attendance already recorded for this student today.',
          already_recorded: true,
        });
      }

      const newRecord = await supabaseService.recordAttendance({
        student_id,
        assignment_id: assignment_id || null,
        date: scanDate,
        time_in: scanTime,
        status,
        method: method || 'Manual',
        device_id: null,
      });

      await supabaseService.createLog({
        user_id: req.user ? req.user.id : null,
        user_name: req.user ? req.user.full_name : 'Staff',
        role: req.user ? req.user.role : 'Staff',
        action: 'Manual Attendance',
        category: 'Attendance',
        details: `Marked student #${student_id} as ${status}.`,
        ip_address: req.ip,
      });

      return res.status(201).json({ ok: true, data: newRecord });
    } catch (err) {
      next(err);
    }
  },

  /**
   * Correct or update existing attendance status
   */
  async update(req, res, next) {
    try {
      const id = req.params.id || req.query.id;
      const { status, notes } = req.body;

      if (!id) {
        return res.status(400).json({ error: 'Attendance ID is required.' });
      }

      const { data, error } = await supabase
        .from('attendance')
        .update({
          ...(status && { status }),
          ...(notes !== undefined && { notes }),
        })
        .eq('id', id)
        .select()
        .single();

      if (error) throw error;

      await supabaseService.createLog({
        user_id: req.user ? req.user.id : null,
        user_name: req.user ? req.user.full_name : 'Staff',
        role: req.user ? req.user.role : 'Staff',
        action: 'Update Attendance',
        category: 'Attendance',
        details: `Updated attendance #${id} to ${status}.`,
        ip_address: req.ip,
      });

      return res.json({ ok: true, data });
    } catch (err) {
      next(err);
    }
  },

  /**
   * Delete attendance record
   */
  async delete(req, res, next) {
    try {
      const id = req.params.id || req.query.id;
      if (!id) {
        return res.status(400).json({ error: 'Attendance ID is required.' });
      }

      const { error } = await supabase.from('attendance').delete().eq('id', id);
      if (error) throw error;

      return res.json({ ok: true, message: 'Attendance record deleted.' });
    } catch (err) {
      next(err);
    }
  },
};

module.exports = attendanceController;
