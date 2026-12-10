/**
 * server/controllers/scheduleController.js
 * Manages school attendance schedules, late cutoff thresholds, and end times.
 */
const { supabase } = require('../backend/config/supabase');
const supabaseService = require('../backend/services/supabaseService');
const { toTitleCase } = require('../backend/utils/text');
const {
  validateSchedule,
  findScheduleConflict,
  findTeacherConflict,
  findClassroomConflict,
  formatScheduleConflict,
  mapScheduleDatabaseError,
} = require('../backend/utils/scheduleValidation');

function getDbClient() {
  return typeof supabaseService.getAdminClient === 'function'
    ? supabaseService.getAdminClient()
    : supabase;
}

function isMissingClassroomColumnError(error) {
  const code = String((error && error.code) || '');
  const msg = String((error && error.message) || '');
  return (code === '42703' || code === 'PGRST204' || /column.*classroom|Could not find the 'classroom' column/i.test(msg));
}

async function runWriteWithOptionalClassroom(buildQuery, payload, classroomValue) {
  if (classroomValue === undefined) {
    return buildQuery(payload);
  }
  const withClassroom = { ...payload, classroom: classroomValue || null };
  const res = await buildQuery(withClassroom);
  if (res.error && isMissingClassroomColumnError(res.error)) {
    return buildQuery(payload);
  }
  return res;
}

function hasAnyScheduleValue(schedule) {
  return ['day', 'start_time', 'late_after', 'end_time'].some((key) =>
    String(schedule && schedule[key] || '').trim() !== ''
  );
}

const scheduleController = {
  async list(req, res, next) {
    try {
      if (req.user && req.user.role === 'Teacher') {
        const assignments = await supabaseService.getTeacherAssignments(req.user.id || req.user.user_id);
        return res.json(assignments.map((assignment) => ({
          id: assignment.id,
          assignment_id: assignment.id,
          section_id: assignment.section_id,
          section_name: assignment.sections ? assignment.sections.name : '',
          grade_level: assignment.sections ? assignment.sections.grade_level : '',
          subject_name: assignment.subject_name || '',
          day: assignment.day || 'Monday - Friday',
          start_time: assignment.start_time,
          late_after: assignment.late_after,
          end_time: assignment.end_time || null,
        })));
      }
      const { section_id } = req.query;
      const schedules = await supabaseService.getSchedules(section_id);
      return res.json(schedules);
    } catch (err) {
      next(err);
    }
  },

  async update(req, res, next) {
    try {
      const db = getDbClient();
      const {
        section_id,
        start_time,
        late_after,
        end_time,
        day,
        subject_name,
        original_subject_name,
        original_day,
        assignment_ids,
        schedule_source,
        schedule_id,
        teacher_id,
        classroom,
        is_create,
      } = req.body;
      const creatingSchedule = is_create === true || is_create === 'true';
      const requestedSource = String(schedule_source || '').trim();
      const hasClassroomField = Object.prototype.hasOwnProperty.call(req.body || {}, 'classroom');
      const cleanClassroom = hasClassroomField ? String(classroom || '').trim() : undefined;
      const hasTeacherField = Object.prototype.hasOwnProperty.call(req.body || {}, 'teacher_id');
      const cleanTeacherId = hasTeacherField && teacher_id !== '' && teacher_id !== null && teacher_id !== undefined
        ? parseInt(teacher_id, 10)
        : null;
      if (hasTeacherField && teacher_id !== '' && teacher_id !== null && teacher_id !== undefined && Number.isNaN(cleanTeacherId)) {
        return res.status(400).json({ error: 'Invalid teacher_id.' });
      }

      if (!section_id) {
        return res.status(400).json({ error: 'section_id is required.' });
      }
      const targetDay = String(day || '').trim();
      const cleanSubject = toTitleCase(subject_name);
      const lookupSubject = toTitleCase(original_subject_name || subject_name);
      const schedule = {
        section_id,
        subject_name: cleanSubject,
        day: targetDay,
        start_time,
        late_after,
        end_time,
        classroom: cleanClassroom || '',
      };
      const validationError = validateSchedule(schedule);
      if (validationError) {
        return res.status(422).json({ error: validationError });
      }

      const { data: sectionRow, error: sectionError } = await db
        .from('sections')
        .select('id, name, subject_name')
        .eq('id', section_id)
        .maybeSingle();
      if (sectionError) throw sectionError;
      if (!sectionRow) {
        return res.status(404).json({ error: 'Section not found.' });
      }
      if (requestedSource && !['teacher_sections', 'attendance_schedules'].includes(requestedSource)) {
        return res.status(400).json({ error: 'Invalid schedule source.' });
      }

      const { data: subjectLinks, error: subjectLinksError } = await db
        .from('section_subjects')
        .select('grade_subject_id, subject_key')
        .eq('section_id', section_id);
      if (subjectLinksError) throw subjectLinksError;
      const linkedSubjectIds = Array.from(new Set((subjectLinks || [])
        .map((link) => link.grade_subject_id)
        .filter((id) => id !== null && id !== undefined)));
      const linkedSubjects = linkedSubjectIds.length
        ? await db.from('grade_subjects').select('id, subject_name').in('id', linkedSubjectIds)
        : { data: [], error: null };
      if (linkedSubjects.error) throw linkedSubjects.error;

      const { data: allActiveAssignments, error: allAssignmentsError } = await db
        .from('teacher_sections')
        .select('*')
        .eq('is_active', true);
      if (allAssignmentsError) throw allAssignmentsError;
      const activeAssignmentsList = (allActiveAssignments || []).filter((item) => !item.is_archived);
      const allSectionAssignments = activeAssignmentsList.filter((assignment) =>
        String(assignment.section_id) === String(section_id)
      );

      const subjectAssignments = allSectionAssignments.filter((assignment) =>
        lookupSubject && String(assignment.subject_name || '').trim().toLowerCase() === lookupSubject.toLowerCase()
      );
      const targetSubjectAssignments = allSectionAssignments.filter((assignment) =>
        cleanSubject && String(assignment.subject_name || '').trim().toLowerCase() === cleanSubject.toLowerCase()
      );
      const sectionSubjects = new Set([
        ...(subjectLinks || []).map((link) => link.subject_key),
        ...(linkedSubjects.data || []).map((subject) => subject.subject_name),
        ...allSectionAssignments.map((assignment) => assignment.subject_name),
        sectionRow.subject_name,
      ].map((subject) => String(subject || '').trim().toLowerCase()).filter(Boolean));
      if (cleanSubject && !sectionSubjects.has(cleanSubject.toLowerCase())) {
        return res.status(400).json({ error: 'The selected subject does not belong to this section.' });
      }
      if (!cleanSubject && sectionSubjects.size > 0) {
        return res.status(400).json({ error: 'Select a subject that belongs to this section.' });
      }

      const existingFallbackSchedules = await supabaseService.getSchedules(section_id);
      const requestedFallback = requestedSource === 'attendance_schedules';
      const fallbackToUpdateById = schedule_id
        ? existingFallbackSchedules.find((item) => String(item.id) === String(schedule_id))
        : null;
      if (!creatingSchedule && requestedFallback && schedule_id && !fallbackToUpdateById) {
        return res.status(409).json({ error: 'The schedule being edited no longer exists. Refresh and try again.' });
      }

      const requestedIds = Array.isArray(assignment_ids)
        ? Array.from(new Set(assignment_ids.map(String)))
        : [];
      let assignmentsToUpdate;

      if (!creatingSchedule && requestedFallback) {
        assignmentsToUpdate = [];
      } else if (requestedIds.length) {
        assignmentsToUpdate = subjectAssignments.filter((assignment) =>
          requestedIds.includes(String(assignment.id))
        );
        if (assignmentsToUpdate.length !== requestedIds.length) {
          return res.status(400).json({ error: 'The selected schedule assignment no longer exists.' });
        }
        if (creatingSchedule && assignmentsToUpdate.some(hasAnyScheduleValue)) {
          return res.status(409).json({ error: 'This subject already has a schedule. Use Edit Schedule to update it.' });
        }
      } else if (creatingSchedule) {
        if (targetSubjectAssignments.some(hasAnyScheduleValue)) {
          return res.status(409).json({ error: 'This subject already has a schedule. Use Edit Schedule to update it.' });
        }
        assignmentsToUpdate = targetSubjectAssignments;
      } else if (original_day) {
        const originalDay = String(original_day).trim().toLowerCase();
        assignmentsToUpdate = subjectAssignments.filter((assignment) =>
          String(assignment.day || '').trim().toLowerCase() === originalDay
        );
      } else {
        assignmentsToUpdate = subjectAssignments;
      }

      if (!creatingSchedule && !requestedFallback && subjectAssignments.length && !assignmentsToUpdate.length) {
        return res.status(409).json({ error: 'The schedule being edited no longer exists. Refresh and try again.' });
      }

      const isPrimarySubject = Boolean(cleanSubject && sectionRow.subject_name &&
        cleanSubject.toLowerCase() === String(sectionRow.subject_name).trim().toLowerCase());
      const canUseSectionFallback = !cleanSubject
        ? sectionSubjects.size === 0
        : (isPrimarySubject || sectionSubjects.size === 1);
      const canStoreUnassignedSubject = Boolean(cleanSubject);
      const useSectionFallback = assignmentsToUpdate.length === 0 &&
        targetSubjectAssignments.length === 0 &&
        !cleanTeacherId &&
        !canStoreUnassignedSubject;
      if (useSectionFallback && !canUseSectionFallback) {
        return res.status(409).json({
          error: 'Select a subject before creating its schedule.'
        });
      }
      const fallbackSubject = sectionRow.subject_name ||
        (sectionSubjects.size === 1 ? Array.from(sectionSubjects)[0] : '');
      const fallbackBelongsToTarget = cleanSubject
        ? String(fallbackSubject || '').trim().toLowerCase() === cleanSubject.toLowerCase()
        : sectionSubjects.size === 0;
      if (creatingSchedule && fallbackBelongsToTarget &&
          existingFallbackSchedules.some(hasAnyScheduleValue)) {
        return res.status(409).json({ error: 'This subject already has a schedule. Use Edit Schedule to update it.' });
      }

      const fallbackHasAssignmentSchedule = Boolean(
        fallbackSubject &&
        allSectionAssignments.some((assignment) =>
          hasAnyScheduleValue(assignment) &&
          String(assignment.subject_name || '').trim().toLowerCase() === String(fallbackSubject).trim().toLowerCase()
        )
      );
      const conflictSchedules = [
        ...allSectionAssignments.map((assignment) => ({
          ...assignment,
          schedule_source: 'teacher_sections',
        })),
        ...(!fallbackHasAssignmentSchedule
          ? (existingFallbackSchedules || [])
              .filter((fallback) => !fallback.is_archived)
              .map((fallback) => ({
                ...fallback,
                section_id: fallback.section_id || section_id,
                subject_name: fallbackSubject,
                schedule_source: 'attendance_schedules',
                is_active: true,
              }))
          : []),
      ];
      const excludedIds = assignmentsToUpdate.map((assignment) => ({
        source: 'teacher_sections',
        id: assignment.id,
      }));
      const fallbackToUpdate = requestedFallback
        ? (fallbackToUpdateById || existingFallbackSchedules[0])
        : (useSectionFallback && existingFallbackSchedules[0]);
      if (fallbackToUpdate && !creatingSchedule) {
        excludedIds.push({ source: 'attendance_schedules', id: fallbackToUpdate.id });
      }
      if (!creatingSchedule && !useSectionFallback && fallbackSubject &&
          fallbackSubject.toLowerCase() === cleanSubject.toLowerCase() &&
          existingFallbackSchedules[0]) {
        excludedIds.push({ source: 'attendance_schedules', id: existingFallbackSchedules[0].id });
      }
      const conflict = findScheduleConflict(schedule, conflictSchedules, excludedIds);
      if (conflict) {
        return res.status(409).json({ error: formatScheduleConflict(conflict, schedule) });
      }

      const effectiveTeacherId = cleanTeacherId ||
        (assignmentsToUpdate[0] && assignmentsToUpdate[0].user_id) ||
        null;
      if (effectiveTeacherId) {
        const teacherConflict = findTeacherConflict(
          { ...schedule, teacher_id: effectiveTeacherId },
          activeAssignmentsList.map((item) => ({ ...item, schedule_source: 'teacher_sections' })),
          excludedIds
        );
        if (teacherConflict) {
          return res.status(409).json({ error: formatScheduleConflict(teacherConflict, schedule) });
        }
      }

      if (cleanClassroom) {
        const { data: allFallbacks } = await db.from('attendance_schedules').select('*');
        const allClassroomSchedules = [
          ...activeAssignmentsList.map((item) => ({ ...item, schedule_source: 'teacher_sections' })),
          ...((allFallbacks || []).filter((item) => !item.is_archived).map((item) => ({
            ...item,
            schedule_source: 'attendance_schedules',
            is_active: true,
          }))),
        ];
        const classroomConflict = findClassroomConflict(
          { ...schedule, classroom: cleanClassroom },
          allClassroomSchedules,
          excludedIds
        );
        if (classroomConflict) {
          return res.status(409).json({ error: formatScheduleConflict(classroomConflict, schedule) });
        }
      }

      if ((assignmentsToUpdate.length || cleanTeacherId) && fallbackHasAssignmentSchedule &&
          existingFallbackSchedules && existingFallbackSchedules.length > 0) {
        const staleFallbackIds = existingFallbackSchedules.map((row) => row.id).filter(Boolean);
        if (staleFallbackIds.length) {
          await db.from('attendance_schedules').delete().in('id', staleFallbackIds);
        }
      }

      let result;
      if (assignmentsToUpdate.length) {
        const assignmentIdsToUpdate = assignmentsToUpdate.map((assignment) => assignment.id);
        const assignmentPatch = { start_time, late_after, end_time, day: targetDay };
        if (cleanSubject) assignmentPatch.subject_name = cleanSubject;
        if (hasTeacherField) assignmentPatch.user_id = cleanTeacherId;
        const { data: updatedAssignments, error: assignmentUpdateError } = await runWriteWithOptionalClassroom(
          (payload) => db
            .from('teacher_sections')
            .update(payload)
            .in('id', assignmentIdsToUpdate)
            .select(),
          assignmentPatch,
          cleanClassroom
        );
        if (assignmentUpdateError) throw assignmentUpdateError;
        result = updatedAssignments && updatedAssignments[0];
        if (fallbackBelongsToTarget && existingFallbackSchedules && existingFallbackSchedules.length > 0) {
          const fallbackIds = existingFallbackSchedules.map((row) => row.id).filter(Boolean);
          if (fallbackIds.length) {
            await db.from('attendance_schedules').delete().in('id', fallbackIds);
          }
        }
      } else if (cleanTeacherId || cleanSubject) {
        const newAssignmentPayload = {
          user_id: cleanTeacherId || null,
          section_id: parseInt(section_id, 10),
          subject_name: cleanSubject || sectionRow.subject_name || '',
          day: targetDay,
          start_time,
          late_after,
          end_time,
          is_active: true,
        };
        const { data: insertedAssignments, error: insertAssignmentError } = await runWriteWithOptionalClassroom(
          (payload) => db
            .from('teacher_sections')
            .insert([payload])
            .select(),
          newAssignmentPayload,
          cleanClassroom
        );
        if (insertAssignmentError) throw insertAssignmentError;
        result = insertedAssignments && insertedAssignments[0];
        if (!creatingSchedule && fallbackToUpdate) {
          await db.from('attendance_schedules').delete().eq('id', fallbackToUpdate.id);
        }
      } else {
        if (fallbackToUpdate || (existingFallbackSchedules && existingFallbackSchedules.length > 0)) {
          const fallbackRow = fallbackToUpdate || existingFallbackSchedules[0];
          const { data, error } = await runWriteWithOptionalClassroom(
            (payload) => db
              .from('attendance_schedules')
              .update(payload)
              .eq('id', fallbackRow.id)
              .select()
              .single(),
            {
              start_time,
              late_after,
              end_time,
              day: targetDay,
            },
            cleanClassroom
          );

          if (error) throw error;
          result = data;
        } else {
          const { data, error } = await runWriteWithOptionalClassroom(
            (payload) => db
              .from('attendance_schedules')
              .insert([payload])
              .select()
              .single(),
            {
              section_id: parseInt(section_id, 10),
              start_time,
              late_after,
              end_time,
              day: targetDay,
            },
            cleanClassroom
          );

          if (error) throw error;
          result = data;
        }
      }

      const scheduleLabel = `${sectionRow.name}${cleanSubject ? ` — ${cleanSubject}` : ''}`;
      await supabaseService.createLog({
        user_id: req.user ? req.user.id : null,
        user_name: req.user ? req.user.full_name : 'Staff',
        role: req.user ? req.user.role : 'Staff',
        action: creatingSchedule ? 'Add Schedule' : 'Update Schedule',
        category: 'Schedule Creation and Modification',
        details: creatingSchedule
          ? `Added schedule for ${scheduleLabel}.`
          : `Updated an attendance schedule: ${scheduleLabel}.`,
        ip_address: req.ip,
      });

      return res.json({ ok: true, data: result });
    } catch (err) {
      next(mapScheduleDatabaseError(err));
    }
  },

  async delete(req, res, next) {
    try {
      const section_id = req.query.section_id || req.body.section_id;
      const subject_name = req.query.subject_name || req.body.subject_name || '';

      if (!section_id) {
        return res.status(400).json({ error: 'section_id is required.' });
      }

      const cleanSubject = subject_name ? toTitleCase(subject_name) : '';

      const { data: sectionRow, error: sectionReadError } = await supabase
        .from('sections')
        .select('id, name, subject_name')
        .eq('id', section_id)
        .limit(1)
        .single();
      if (sectionReadError) throw sectionReadError;
      const sectionName = sectionRow ? sectionRow.name : `#${section_id}`;
      const isPrimarySubject = Boolean(cleanSubject && sectionRow && sectionRow.subject_name &&
        cleanSubject.toLowerCase() === String(sectionRow.subject_name).trim().toLowerCase());
      const { data: sectionSubjectLinks, error: subjectLinksError } = await supabase
        .from('section_subjects')
        .select('grade_subject_id, subject_key')
        .eq('section_id', section_id);
      if (subjectLinksError) throw subjectLinksError;
      const gradeSubjectIds = Array.from(new Set((sectionSubjectLinks || [])
        .map((link) => link.grade_subject_id)
        .filter((id) => id !== null && id !== undefined)));
      const linkedSubjects = gradeSubjectIds.length
        ? await supabase.from('grade_subjects').select('id, subject_name').in('id', gradeSubjectIds)
        : { data: [], error: null };
      if (linkedSubjects.error) throw linkedSubjects.error;
      const sectionSubjects = new Set([
        ...(sectionSubjectLinks || []).map((link) => link.subject_key),
        ...(linkedSubjects.data || []).map((subject) => subject.subject_name),
        sectionRow && sectionRow.subject_name,
      ].map((subject) => String(subject || '').trim().toLowerCase()).filter(Boolean));
      const isOnlySubject = Boolean(cleanSubject && sectionSubjects.size === 1 &&
        sectionSubjects.has(cleanSubject.toLowerCase()));

      // Remove per-subject schedule from teacher_sections
      if (cleanSubject) {
        const { error: delUnassignedErr } = await supabase
          .from('teacher_sections')
          .delete()
          .eq('section_id', section_id)
          .ilike('subject_name', cleanSubject)
          .is('user_id', null);
        if (delUnassignedErr) throw delUnassignedErr;

        const { error: assignmentErr } = await supabase
          .from('teacher_sections')
          .update({ start_time: null, late_after: null, end_time: null, day: null })
          .eq('section_id', section_id)
          .ilike('subject_name', cleanSubject)
          .not('user_id', 'is', null);
        if (assignmentErr) throw assignmentErr;
      } else {
        const { error: delUnassignedErr } = await supabase
          .from('teacher_sections')
          .delete()
          .eq('section_id', section_id)
          .is('user_id', null);
        if (delUnassignedErr) throw delUnassignedErr;

        const { error: assignmentErr } = await supabase
          .from('teacher_sections')
          .update({ start_time: null, late_after: null, end_time: null, day: null })
          .eq('section_id', section_id)
          .not('user_id', 'is', null);
        if (assignmentErr) throw assignmentErr;
      }

      // The fallback schedule belongs to the primary or sole subject, not every subject in the section.
      if (!cleanSubject || isPrimarySubject || isOnlySubject) {
        const { error: scheduleErr } = await supabase
          .from('attendance_schedules')
          .delete()
          .eq('section_id', section_id);
        if (scheduleErr) throw scheduleErr;
      }

      await supabaseService.createLog({
        user_id: req.user ? req.user.id : null,
        user_label: req.user ? (req.user.full_name || req.user.username || 'Administrator') : 'Administrator',
        role: req.user ? req.user.role : 'Administrator',
        action: 'Remove Schedule',
        category: 'Schedule Creation and Modification',
        details: `Removed an attendance schedule: ${sectionName}${cleanSubject ? ' — ' + cleanSubject : ''}.`,
        ip_address: req.ip,
      });

      return res.json({ ok: true, message: 'Schedule successfully removed.' });
    } catch (err) {
      next(err);
    }
  },
};

module.exports = scheduleController;
