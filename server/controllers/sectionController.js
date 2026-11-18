/**
 * server/controllers/sectionController.js
 * Manages sections, grade levels, and subjects.
 */
const { supabase } = require('../config/supabase');
const supabaseService = require('../services/supabaseService');

const sectionController = {
  async listSections(req, res, next) {
    try {
      const sections = await supabaseService.getSections();
      return res.json(sections);
    } catch (err) {
      next(err);
    }
  },

  async createSection(req, res, next) {
    try {
      const { name, grade_level } = req.body;
      if (!name) {
        return res.status(400).json({ error: 'Section name is required.' });
      }

      const { data, error } = await supabase
        .from('sections')
        .insert([{
          name: String(name).trim(),
          grade_level: grade_level || 'Grade 7',
        }])
        .select()
        .single();

      if (error) throw error;
      return res.status(201).json({ ok: true, data });
    } catch (err) {
      next(err);
    }
  },

  async updateSection(req, res, next) {
    try {
      const id = req.params.id;
      const { name, grade_level } = req.body;

      const { data, error } = await supabase
        .from('sections')
        .update({
          ...(name && { name: String(name).trim() }),
          ...(grade_level && { grade_level }),
        })
        .eq('id', id)
        .select()
        .single();

      if (error) throw error;
      return res.json({ ok: true, data });
    } catch (err) {
      next(err);
    }
  },

  async deleteSection(req, res, next) {
    try {
      const id = req.params.id;
      const { error } = await supabase.from('sections').delete().eq('id', id);
      if (error) throw error;
      return res.json({ ok: true, message: 'Section deleted.' });
    } catch (err) {
      next(err);
    }
  },

  async listSubjects(req, res, next) {
    try {
      const subjects = await supabaseService.getSubjects();
      return res.json(subjects);
    } catch (err) {
      next(err);
    }
  },

  async createSubject(req, res, next) {
    try {
      const { subject_name, grade_level } = req.body;
      if (!subject_name) {
        return res.status(400).json({ error: 'Subject name is required.' });
      }

      const { data, error } = await supabase
        .from('grade_subjects')
        .insert([{
          subject_name: String(subject_name).trim(),
          grade_level: grade_level || 'Grade 7',
        }])
        .select()
        .single();

      if (error) throw error;
      return res.status(201).json({ ok: true, data });
    } catch (err) {
      next(err);
    }
  },
};

module.exports = sectionController;
