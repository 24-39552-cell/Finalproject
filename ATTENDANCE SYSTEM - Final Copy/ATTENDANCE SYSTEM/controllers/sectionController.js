/**
 * server/controllers/sectionController.js
 * Manages sections, grade levels, and subjects.
 */
const { supabase } = require('../backend/config/supabase');
const supabaseService = require('../backend/services/supabaseService');
const { toTitleCase } = require('../backend/utils/text');
const {
  validateSchedule,
  findScheduleConflict,
  formatScheduleConflict,
  mapScheduleDatabaseError,
} = require('../backend/utils/scheduleValidation');
const {
  getArchivedByLabel,
  buildArchivePatch,
  excludeArchived,
  isArchivedRow,
  mapArchiveSchemaError,
} = require('../backend/utils/archiveHelpers');

function hasAnyScheduleValue(schedule) {
  return ['day', 'start_time', 'late_after', 'end_time'].some((key) =>
    String(schedule && schedule[key] || '').trim() !== ''
  );
}

function getDbClient() {
  return typeof supabaseService.getAdminClient === 'function'
    ? supabaseService.getAdminClient()
    : supabase;
}

async function ensureGradeSubject(gradeLevel, subjectName) {
  const db = getDbClient();
  const { data: existing, error: readErr } = await db
    .from('grade_subjects')
    .select('id, grade_level, subject_name')
    .ilike('grade_level', gradeLevel)
    .ilike('subject_name', subjectName)
    .limit(1);
  if (readErr) throw readErr;
  if (existing && existing.length > 0) return existing[0];

  const { data: created, error: insertErr } = await db
    .from('grade_subjects')
    .insert([{ grade_level: gradeLevel, subject_name: subjectName }])
    .select('id, grade_level, subject_name')
    .single();
  if (insertErr) throw insertErr;
  return created;
}

const sectionController = {
  async listSections(req, res, next) {
    try {
      const [sectionsRes, assignmentsRes, studentsRes, schedulesRes, linksRes, subjectsRes] = await Promise.all([
        supabase.from('sections').select('*').order('grade_level', { ascending: true }),
        supabase.from('teacher_sections')
          .select('*, users(full_name)')
          .eq('is_active', true),
        supabaseService.getAllRows(supabase.from('students').select('*').eq('is_active', true)),
        supabase.from('attendance_schedules').select('*'),
        supabase.from('section_subjects').select('*'),
        supabase.from('grade_subjects').select('id, subject_name'),
      ]);
      for (const result of [sectionsRes, assignmentsRes, schedulesRes, linksRes, subjectsRes]) {
        if (result.error) throw result.error;
      }

      let sections = excludeArchived(sectionsRes.data);
      let assignments = excludeArchived(assignmentsRes.data);
      const activeStudents = excludeArchived(studentsRes);
      const allLinks = linksRes.data || [];
      const activeLinks = excludeArchived(allLinks);
      if (req.user && req.user.role === 'Teacher') {
        const teacherAssignments = await supabaseService.getTeacherAssignments(req.user.id || req.user.user_id);
        const allowed = new Set(teacherAssignments.map((assignment) => String(assignment.section_id)));
        sections = sections.filter((section) => allowed.has(String(section.id)));
        assignments = assignments.filter((assignment) =>
          String(assignment.user_id) === String(req.user.id || req.user.user_id)
        );
      }

      const subjectById = new Map((subjectsRes.data || []).map((subject) =>
        [String(subject.id), subject.subject_name]
      ));
      const result = sections.map((section) => {
        const sectionAssignments = assignments.filter((assignment) =>
          String(assignment.section_id) === String(section.id)
        );
        const archivedSubjectKeys = new Set(
          allLinks
            .filter((link) => String(link.section_id) === String(section.id) && isArchivedRow(link))
            .map((link) => String(link.subject_key || '').trim().toLowerCase())
            .filter(Boolean)
        );
        const linkedSubjects = activeLinks
          .filter((link) => String(link.section_id) === String(section.id))
          .map((link) => subjectById.get(String(link.grade_subject_id)) || link.subject_key)
          .filter(Boolean);
        const fallbackSectionSubject = section.subject_name &&
          !archivedSubjectKeys.has(String(section.subject_name).trim().toLowerCase())
          ? section.subject_name
          : null;
        const subjectMap = new Map();
        [
          ...sectionAssignments.map((assignment) => assignment.subject_name),
          ...linkedSubjects,
          fallbackSectionSubject,
        ].filter(Boolean).forEach((sub) => {
          const formatted = toTitleCase(sub);
          const key = formatted.toLowerCase();
          if (formatted && !subjectMap.has(key)) subjectMap.set(key, formatted);
        });
        const subjects = Array.from(subjectMap.values());
        const schedule = (schedulesRes.data || []).find((item) =>
          String(item.section_id) === String(section.id)
        ) || {};
        const teachers = Array.from(new Set(sectionAssignments
          .map((assignment) => assignment.users && toTitleCase(assignment.users.full_name))
          .filter(Boolean)));
        const subjectSchedules = {};
        const subjectTeachers = {};
        const subjectAssignmentIds = {};
        subjects.forEach((subject) => {
          const matchingAssignments = sectionAssignments.filter((item) =>
            String(item.subject_name || '').trim().toLowerCase() === String(subject).toLowerCase()
          );
          const scheduledAssignments = matchingAssignments.filter((item) =>
            hasAnyScheduleValue(item)
          );
          const assignment = scheduledAssignments[0] || matchingAssignments[0];
          const usesSectionFallback = String(subject).trim().toLowerCase() ===
            String(section.subject_name || '').trim().toLowerCase() || subjects.length === 1;
          subjectAssignmentIds[subject] = matchingAssignments
            .filter((item) => !hasAnyScheduleValue(item))
            .map((item) => item.id);
          subjectTeachers[subject] = assignment && assignment.users
            ? toTitleCase(assignment.users.full_name)
            : 'Unassigned';
          subjectSchedules[subject] = scheduledAssignments.length
            ? {
              id: assignment.id,
              schedule_source: 'teacher_sections',
              teacher_id: assignment.user_id || null,
              teacher_name: assignment.users ? toTitleCase(assignment.users.full_name) : '',
              classroom: assignment.classroom || '',
              start_time: assignment.start_time,
              late_after: assignment.late_after,
              end_time: assignment.end_time || (usesSectionFallback ? schedule.end_time : null) || null,
              day: assignment.day || (usesSectionFallback ? schedule.day : null) || null,
              assignment_ids: scheduledAssignments
                .filter((item) =>
                  String(item.day || '') === String(assignment.day || '') &&
                  String(item.start_time || '') === String(assignment.start_time || '') &&
                  String(item.late_after || '') === String(assignment.late_after || '') &&
                  String(item.end_time || '') === String(assignment.end_time || '')
                )
                .map((item) => item.id),
            }
            : (hasAnyScheduleValue(schedule) &&
              (String(subject).trim().toLowerCase() === String(section.subject_name || '').trim().toLowerCase() ||
                subjects.length === 1)
              ? {
                id: schedule.id || null,
                schedule_source: 'attendance_schedules',
                teacher_id: assignment && assignment.user_id ? assignment.user_id : null,
                teacher_name: assignment && assignment.users ? toTitleCase(assignment.users.full_name) : '',
                classroom: schedule.classroom || '',
                start_time: schedule.start_time,
                late_after: schedule.late_after,
                end_time: schedule.end_time || null,
                day: schedule.day || null,
              }
              : null);
        });
        const firstSubjectSchedule = subjects.length ? subjectSchedules[subjects[0]] : null;
        return {
          ...section,
          name: toTitleCase(section.name),
          grade_level: toTitleCase(section.grade_level),
          subject_name: section.subject_name ? toTitleCase(section.subject_name) : section.subject_name,
          subjects,
          subject_names: subjects.join(', '),
          subject_schedules: subjectSchedules,
          subject_assignment_ids: subjectAssignmentIds,
          schedule_id: schedule.id || null,
          schedule_source: schedule.id ? 'attendance_schedules' : null,
          subject_teachers: subjectTeachers,
          teachers: teachers.join(', '),
          active_students: activeStudents.filter((student) =>
            String(student.section_id) === String(section.id)
          ).length,
          day: (firstSubjectSchedule && firstSubjectSchedule.day) || schedule.day || null,
          start_time: (firstSubjectSchedule && firstSubjectSchedule.start_time) || schedule.start_time || null,
          late_after: (firstSubjectSchedule && firstSubjectSchedule.late_after) || schedule.late_after || null,
          end_time: (firstSubjectSchedule && firstSubjectSchedule.end_time) || schedule.end_time || null,
        };
      });
      return res.json(result);
    } catch (err) {
      next(err);
    }
  },

  async createSection(req, res, next) {
    try {
      const { name, grade_level, subject_name, school_year, start_time, late_after, end_time, day } = req.body;
      const sectionName = toTitleCase(name);
      const gradeLevel = toTitleCase(grade_level);
      const subjectName = toTitleCase(subject_name);
      const hasSchedule = [start_time, late_after, end_time, day]
        .some((value) => value !== undefined && value !== null && value !== '');
      if (!sectionName || sectionName.length > 100 || !gradeLevel || gradeLevel.length > 50 ||
          !subjectName || subjectName.length > 120 || String(school_year || '').length > 20) {
        return res.status(400).json({ error: 'A valid section name, grade level, subject, and school year are required.' });
      }
      const schedule = {
        subject_name: subjectName,
        day,
        start_time,
        late_after,
        end_time,
      };
      if (hasSchedule) {
        const validationError = validateSchedule(schedule);
        if (validationError) return res.status(422).json({ error: validationError });
      }

      const db = getDbClient();
      const gradeSubject = await ensureGradeSubject(gradeLevel, subjectName);
      if (!gradeSubject || !gradeSubject.id) throw new Error('Grade subject could not be saved.');

      let sectionCreated = false;
      let subjectAdded = false;

      const { data: existingSectionsRaw, error: secReadErr } = await db
        .from('sections')
        .select('*')
        .ilike('name', sectionName)
        .ilike('grade_level', gradeLevel)
        .eq('school_year', school_year || '');
      if (secReadErr) throw secReadErr;

      const existingSections = excludeArchived(existingSectionsRaw);
      let sectionRow = existingSections.length > 0 ? existingSections[0] : null;
      if (!sectionRow) {
        const { data: insertedSection, error: secInsertErr } = await db
          .from('sections')
          .insert([{
            name: sectionName,
            grade_level: gradeLevel,
            school_year: school_year || '',
            subject_name: subjectName,
            grade_subject_id: gradeSubject.id,
          }])
          .select('id, name, grade_level, school_year')
          .single();
        if (secInsertErr) throw secInsertErr;
        sectionRow = insertedSection;
        sectionCreated = true;
      }

      if (hasSchedule) {
        const { data: existingAssignments, error: existingAssignmentsError } = await db
          .from('teacher_sections')
          .select('*')
          .eq('section_id', sectionRow.id)
          .eq('is_active', true);
        if (existingAssignmentsError) throw existingAssignmentsError;
        const conflict = findScheduleConflict(
          { ...schedule, section_id: sectionRow.id },
          excludeArchived(existingAssignments)
        );
        if (conflict) {
          return res.status(409).json({ error: formatScheduleConflict(conflict, schedule) });
        }
      }

      const subjectKey = subjectName.toLowerCase();
      const { data: existingLinksRaw, error: linkReadErr } = await db
        .from('section_subjects')
        .select('*')
        .eq('section_id', sectionRow.id)
        .eq('subject_key', subjectKey);
      if (linkReadErr) throw linkReadErr;

      const activeExistingLinks = excludeArchived(existingLinksRaw);
      if (!sectionCreated && activeExistingLinks.length > 0) {
        return res.status(409).json({
          error: 'This section and subject already exist for the selected grade level and school year.',
        });
      }

      if (existingLinksRaw && existingLinksRaw.length > 0) {
        // Re-activate archived link if the same subject was previously archived on this section
        const { error: linkReactivateErr } = await db
          .from('section_subjects')
          .update({
            grade_subject_id: gradeSubject.id,
            is_archived: false,
            archived_at: null,
            archived_by: null,
          })
          .eq('section_id', sectionRow.id)
          .eq('subject_key', subjectKey);
        if (linkReactivateErr) throw linkReactivateErr;
        subjectAdded = true;
      } else {
        const { error: linkInsertErr } = await db
          .from('section_subjects')
          .insert([{
            section_id: sectionRow.id,
            grade_subject_id: gradeSubject.id,
            subject_key: subjectKey,
          }]);
        if (linkInsertErr) throw linkInsertErr;
        subjectAdded = true;
      }

      const result = {
        section_id: sectionRow.id,
        section_created: sectionCreated,
        subject_added: subjectAdded,
      };

      if (hasSchedule) {
        const { data: existingSchedule, error: scheduleReadError } = await supabase
          .from('attendance_schedules')
          .select('id')
          .eq('section_id', result.section_id)
          .limit(1);
        if (scheduleReadError) throw scheduleReadError;
        const schedule = {
          section_id: result.section_id,
          start_time,
          late_after,
          end_time,
          day,
        };
        const scheduleRequest = existingSchedule && existingSchedule.length
          ? supabase.from('attendance_schedules').update(schedule).eq('section_id', result.section_id)
          : supabase.from('attendance_schedules').insert([schedule]);
        const { error: scheduleError } = await scheduleRequest;
        if (scheduleError) throw scheduleError;
      }
      return res.status(201).json({
        ok: true,
        id: result.section_id,
        section_created: Boolean(result.section_created),
        subject_added: Boolean(result.subject_added),
      });
    } catch (err) {
      next(mapScheduleDatabaseError(err));
    }
  },

  async updateSection(req, res, next) {
    try {
      const id = req.params.id || req.query.id || req.body.id;
      if (!id) return res.status(400).json({ error: 'Section ID is required.' });
      const { name, grade_level, school_year, subject_name, old_subject_name } = req.body;
      const sectionName = toTitleCase(name);
      const gradeLevel = toTitleCase(grade_level);
      const subjectName = toTitleCase(subject_name);
      if (!sectionName || sectionName.length > 100 || !gradeLevel || gradeLevel.length > 50 ||
          !subjectName || subjectName.length > 120 || String(school_year || '').length > 20) {
        return res.status(400).json({ error: 'A valid section name, grade level, subject, and school year are required.' });
      }

      const db = getDbClient();
      const { data: dupSectionsRaw, error: dupErr } = await db
        .from('sections')
        .select('*')
        .ilike('name', sectionName)
        .ilike('grade_level', gradeLevel)
        .eq('school_year', school_year || '')
        .neq('id', id);
      if (dupErr) throw dupErr;
      if (excludeArchived(dupSectionsRaw).length > 0) {
        return res.status(409).json({
          error: 'A section with this name already exists in the selected grade level and school year.',
        });
      }

      const gradeSubject = await ensureGradeSubject(gradeLevel, subjectName);
      if (!gradeSubject || !gradeSubject.id) throw new Error('Grade subject could not be saved.');

      const { data: currentSection, error: currentReadErr } = await db
        .from('sections')
        .select('id, name, grade_level, subject_name, grade_subject_id')
        .eq('id', id)
        .maybeSingle();
      if (currentReadErr) throw currentReadErr;
      if (!currentSection) return res.status(404).json({ error: 'Section not found.' });

      const sectionUpdate = {
        name: sectionName,
        grade_level: gradeLevel,
        school_year: school_year || '',
        grade_subject_id: gradeSubject.id,
      };
      if (!currentSection.subject_name || !old_subject_name ||
          String(currentSection.subject_name).trim().toLowerCase() === String(old_subject_name).trim().toLowerCase()) {
        sectionUpdate.subject_name = subjectName;
      }

      const { data, error } = await db
        .from('sections')
        .update(sectionUpdate)
        .eq('id', id)
        .select()
        .single();

      if (error) throw error;

      if (old_subject_name) {
        const oldKey = String(old_subject_name).trim().toLowerCase();
        const { error: linkError } = await db
          .from('section_subjects')
          .update({ grade_subject_id: gradeSubject.id, subject_key: subjectName.toLowerCase() })
          .eq('section_id', id)
          .eq('subject_key', oldKey);
        if (linkError) throw linkError;
        if (String(old_subject_name).toLowerCase() !== subjectName.toLowerCase()) {
          const { error: assignmentError } = await db
            .from('teacher_sections')
            .update({ subject_name: subjectName })
            .eq('section_id', id)
            .ilike('subject_name', old_subject_name);
          if (assignmentError) throw assignmentError;
        }
      }

      await supabaseService.createLog({
        user_id: req.user ? req.user.id : null,
        user_label: req.user ? (req.user.full_name || req.user.username) : 'System Administrator',
        role: req.user ? req.user.role : 'Administrator',
        action: 'SECTION_UPDATED',
        category: 'Schedule Creation and Modification',
        details: `Updated class information or settings: ${sectionName}.`,
        result: 'Success',
        ip_address: req.ip,
      });

      return res.json({ ok: true, data });
    } catch (err) {
      next(mapScheduleDatabaseError(err));
    }
  },

  async deleteSection(req, res, next) {
    try {
      const id = req.params.id || req.query.id;
      if (!id) return res.status(400).json({ error: 'Section ID is required.' });
      const subjectName = String(req.query.subject_name || req.body.subject_name || '').trim();

      // Retrieve section info before deletion for logging
      const { data: sectionRow } = await supabase
        .from('sections')
        .select('*')
        .eq('id', id)
        .limit(1)
        .single();
      const sectionName = sectionRow ? sectionRow.name : `#${id}`;

      // Check remaining active subjects for this section across both section_subjects and teacher_sections
      const { data: linkedSubjects } = await supabase
        .from('section_subjects')
        .select('*')
        .eq('section_id', id);

      const { data: sectionAssignments } = await supabase
        .from('teacher_sections')
        .select('*')
        .eq('section_id', id);

      const activeLinkedSubjects = excludeArchived(linkedSubjects);
      const activeSectionSubjects = new Set([
        ...activeLinkedSubjects.map((ls) => String(ls.subject_key || '').trim().toLowerCase()),
        ...(sectionAssignments || []).map((ts) => String(ts.subject_name || '').trim().toLowerCase()),
      ].filter(Boolean));
      const hasOtherSubjects = Array.from(activeSectionSubjects).some(
        (key) => key !== subjectName.toLowerCase()
      );

      const db = typeof supabaseService.getAdminClient === 'function' ? supabaseService.getAdminClient() : supabase;
      const cleanSubject = subjectName ? toTitleCase(subjectName) : (sectionRow && sectionRow.subject_name ? toTitleCase(sectionRow.subject_name) : '');
      const archivePatch = buildArchivePatch(getArchivedByLabel(req));

      if (subjectName && hasOtherSubjects) {
        const { data: archivedLinks, error: linkError } = await db
          .from('section_subjects')
          .update(archivePatch)
          .eq('section_id', id)
          .eq('subject_key', subjectName.toLowerCase())
          .select('section_id, subject_key');
        if (linkError) throw mapArchiveSchemaError(linkError);

        const { data: matchingAssigns, error: matchErr } = await db
          .from('teacher_sections')
          .select('*')
          .eq('section_id', id)
          .ilike('subject_name', subjectName);
        if (matchErr) throw mapArchiveSchemaError(matchErr);

        if ((!archivedLinks || !archivedLinks.length) && (!matchingAssigns || !matchingAssigns.length)) {
          return res.status(404).json({ error: 'Class subject could not be archived.' });
        }

        if (matchingAssigns && matchingAssigns.length) {
          if (typeof db.rpc === 'function') {
            for (const a of matchingAssigns) {
              const { error: rpcErr } = await db.rpc('archive_teacher_section_tx', {
                p_id: Number(a.id),
                p_archived_by: archivePatch.archived_by,
              });
              if (rpcErr && rpcErr.code !== 'PGRST202') throw mapArchiveSchemaError(rpcErr);
            }
          } else {
            const toInsert = matchingAssigns.map((a) => ({ ...a, ...archivePatch, is_active: false }));
            const { error: tsInsErr } = await db.from('archived_teacher_sections').insert(toInsert);
            if (tsInsErr) throw mapArchiveSchemaError(tsInsErr);
            const { error: tsDelErr } = await db
              .from('teacher_sections')
              .delete()
              .eq('section_id', id)
              .ilike('subject_name', subjectName);
            if (tsDelErr) throw mapArchiveSchemaError(tsDelErr);
          }
        }

        await supabaseService.createLog({
          user_id: req.user ? req.user.id : null,
          user_label: req.user ? (req.user.full_name || req.user.username) : 'System Administrator',
          role: req.user ? req.user.role : 'Administrator',
          action: 'ARCHIVE_CLASS',
          category: 'Schedule Creation and Modification',
          details: `Moved class to Archive: ${sectionName} — ${cleanSubject}.`,
          ip_address: req.ip,
        });

        return res.json({ ok: true, archived: true, message: 'Class or subject moved to Archive.' });
      }

      // Archive the entire section + its teacher_sections into archived_sections & archived_teacher_sections
      let archivedViaRpc = false;
      if (typeof db.rpc === 'function') {
        const { error: rpcErr } = await db.rpc('archive_section_tx', {
          p_id: Number(id),
          p_archived_by: archivePatch.archived_by,
        });
        if (!rpcErr) {
          archivedViaRpc = true;
        } else if (rpcErr.code === 'P0002') {
          return res.status(404).json({ error: 'Class could not be found.' });
        } else if (rpcErr.code !== 'PGRST202') {
          throw mapArchiveSchemaError(rpcErr);
        }
      }

      if (!archivedViaRpc) {
        const { error: subArchErr } = await db
          .from('section_subjects')
          .update(archivePatch)
          .eq('section_id', id);
        if (subArchErr) throw mapArchiveSchemaError(subArchErr);

        const { data: secAssigns } = await db
          .from('teacher_sections')
          .select('*')
          .eq('section_id', id);
        if (secAssigns && secAssigns.length) {
          const toInsert = secAssigns.map((a) => ({ ...a, ...archivePatch, is_active: false }));
          const { error: tsInsErr } = await db.from('archived_teacher_sections').insert(toInsert);
          if (tsInsErr) throw mapArchiveSchemaError(tsInsErr);
          const { error: tsDelErr } = await db.from('teacher_sections').delete().eq('section_id', id);
          if (tsDelErr) throw mapArchiveSchemaError(tsDelErr);
        }

        if (!sectionRow) return res.status(404).json({ error: 'Class could not be archived.' });
        const { error: sInsErr } = await db.from('archived_sections').insert([{ ...sectionRow, ...archivePatch }]);
        if (sInsErr) throw mapArchiveSchemaError(sInsErr);
        const { error: sDelErr } = await db.from('sections').delete().eq('id', id);
        if (sDelErr) {
          try { await db.from('archived_sections').delete().eq('id', id); } catch (_e) {}
          throw mapArchiveSchemaError(sDelErr);
        }
      }

      await supabaseService.createLog({
        user_id: req.user ? req.user.id : null,
        user_label: req.user ? (req.user.full_name || req.user.username) : 'System Administrator',
        role: req.user ? req.user.role : 'Administrator',
        action: 'ARCHIVE_CLASS',
        category: 'Schedule Creation and Modification',
        details: cleanSubject
          ? `Moved class to Archive: ${sectionName} — ${cleanSubject}.`
          : `Moved class to Archive: ${sectionName}.`,
        ip_address: req.ip,
      });

      return res.json({ ok: true, archived: true, message: 'Class or subject moved to Archive.' });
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

      const { data, error } = await supabase.rpc('admin_create_grade_subject', {
        p_grade_level: String(grade_level || 'Grade 7').trim(),
        p_subject_name: String(subject_name).trim(),
      });

      if (error) throw error;
      const created = Array.isArray(data) ? data[0] : data;
      if (!created) throw new Error('Subject could not be saved.');
      return res.status(201).json({ ok: true, ...created, data: created });
    } catch (err) {
      next(err);
    }
  },

  async deleteSubject(req, res, next) {
    try {
      const id = req.params.id || req.query.id;
      if (!id) return res.status(400).json({ error: 'Subject ID is required.' });
      const { error } = await supabase.from('grade_subjects').delete().eq('id', id);
      if (error) throw error;
      return res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  },
};

module.exports = sectionController;
