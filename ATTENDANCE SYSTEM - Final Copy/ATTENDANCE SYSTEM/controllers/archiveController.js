/**
 * server/controllers/archiveController.js
 * Administrator-only Archive, Restore, and Permanent Delete controller.
 */
const { supabase } = require('../backend/config/supabase');
const supabaseService = require('../backend/services/supabaseService');
const { toTitleCase } = require('../backend/utils/text');
const {
  buildRestorePatch,
  isArchivedRow,
  mapArchiveSchemaError,
} = require('../backend/utils/archiveHelpers');

function parseSectionSubjectCompositeId(rawId) {
  const str = String(rawId || '');
  const sepIndex = str.indexOf('::');
  if (sepIndex <= 0) return null;
  const sectionId = str.slice(0, sepIndex);
  const subjectKey = decodeURIComponent(str.slice(sepIndex + 2));
  if (!sectionId || !subjectKey) return null;
  return { sectionId, subjectKey };
}

function getActorLabel(req) {
  if (!req || !req.user) return 'System Administrator';
  return req.user.full_name || req.user.username || req.user.email || 'System Administrator';
}

function getDbClient() {
  return typeof supabaseService.getAdminClient === 'function'
    ? supabaseService.getAdminClient()
    : supabase;
}

const archiveController = {
  async list(req, res, next) {
    try {
      const db = getDbClient();
      const typeFilter = String(req.query.type || 'All').trim();
      const searchQ = String(req.query.q || '').trim().toLowerCase();

      const [
        studentsRes,
        usersRes,
        sectionsRes,
        teacherSectionsRes,
        sectionSubjectsRes,
        gradeSubjectsRes,
        devicesRes,
        activeSectionsRes,
        activeUsersRes,
      ] = await Promise.all([
        db.from('archived_students').select('*'),
        db.from('archived_users').select('*'),
        db.from('archived_sections').select('*'),
        db.from('archived_teacher_sections').select('*'),
        db.from('section_subjects').select('*').eq('is_archived', true),
        db.from('grade_subjects').select('id, subject_name, grade_level'),
        db.from('devices').select('*').eq('is_archived', true),
        db.from('sections').select('id, name, grade_level, school_year'),
        db.from('users').select('id, full_name, username, email'),
      ]);

      for (const result of [
        studentsRes,
        usersRes,
        sectionsRes,
        teacherSectionsRes,
        sectionSubjectsRes,
        gradeSubjectsRes,
        devicesRes,
        activeSectionsRes,
        activeUsersRes,
      ]) {
        if (result.error) throw mapArchiveSchemaError(result.error);
      }

      const sectionById = new Map();
      (sectionsRes.data || []).forEach((s) => sectionById.set(String(s.id), s));
      (activeSectionsRes.data || []).forEach((s) => sectionById.set(String(s.id), s));

      const userById = new Map();
      (usersRes.data || []).forEach((u) => userById.set(String(u.id), u));
      (activeUsersRes.data || []).forEach((u) => userById.set(String(u.id), u));

      const archivedSectionIds = new Set((sectionsRes.data || []).map((s) => String(s.id)));
      const archivedUserIds = new Set((usersRes.data || []).map((u) => String(u.id)));
      const gradeSubjectById = new Map((gradeSubjectsRes.data || []).map((gs) => [String(gs.id), gs]));

      const items = [];

      // 1. Students (from archived_students)
      (studentsRes.data || []).forEach((stu) => {
        const sec = stu.section_id ? sectionById.get(String(stu.section_id)) : null;
        const secLabel = sec ? `${toTitleCase(sec.name)}${sec.grade_level ? ` (${toTitleCase(sec.grade_level)})` : ''}` : 'Unassigned';
        items.push({
          id: `student:${stu.id}`,
          entity: 'student',
          record_id: stu.id,
          record_type: 'Students',
          record_name: `${stu.full_name || 'Student'}${stu.student_id ? ` (${stu.student_id})` : ''}`,
          details: `Section: ${secLabel}`,
          archived_at: stu.archived_at || stu.updated_at || stu.created_at || null,
          archived_by: stu.archived_by || 'Administrator',
        });
      });

      // 2. Teachers (from archived_users)
      (usersRes.data || []).forEach((user) => {
        if (String(user.role || '').toLowerCase() === 'administrator') return;
        items.push({
          id: `teacher:${user.id}`,
          entity: 'teacher',
          record_id: user.id,
          record_type: 'Teachers',
          record_name: `${toTitleCase(user.full_name || user.username || 'Teacher')}${user.email ? ` (${user.email})` : ''}`,
          details: `Role: ${user.role || 'Teacher'}`,
          archived_at: user.archived_at || user.updated_at || user.created_at || null,
          archived_by: user.archived_by || 'Administrator',
        });
      });

      // 3. Classes (from archived_sections)
      (sectionsRes.data || []).forEach((sec) => {
        const subText = sec.subject_name ? ` — ${toTitleCase(sec.subject_name)}` : '';
        items.push({
          id: `section:${sec.id}`,
          entity: 'section',
          record_id: sec.id,
          record_type: 'Classes',
          record_name: `${toTitleCase(sec.name)}${subText}`,
          details: `${sec.grade_level ? toTitleCase(sec.grade_level) : 'Class'}${sec.school_year ? ` (${sec.school_year})` : ''}`,
          archived_at: sec.archived_at || sec.created_at || null,
          archived_by: sec.archived_by || 'Administrator',
        });
      });

      // 4. Classes (Individual Subjects archived from an active section)
      (sectionSubjectsRes.data || []).forEach((link) => {
        if (archivedSectionIds.has(String(link.section_id))) return;
        const parentSec = sectionById.get(String(link.section_id));
        const gs = gradeSubjectById.get(String(link.grade_subject_id));
        const subjectLabel = toTitleCase((gs && gs.subject_name) || link.subject_key || 'Subject');
        const sectionLabel = parentSec ? toTitleCase(parentSec.name) : `Section #${link.section_id}`;
        const compositeId = `${link.section_id}::${encodeURIComponent(String(link.subject_key || ''))}`;
        items.push({
          id: `section_subject:${compositeId}`,
          entity: 'section_subject',
          record_id: compositeId,
          record_type: 'Classes',
          record_name: `${sectionLabel} — ${subjectLabel}`,
          details: parentSec && parentSec.grade_level
            ? `${toTitleCase(parentSec.grade_level)}${parentSec.school_year ? ` (${parentSec.school_year})` : ''}`
            : 'Class Subject',
          archived_at: link.archived_at || null,
          archived_by: link.archived_by || 'Administrator',
        });
      });

      // 5. Teacher-Section Assignments (standalone archived assignments whose parent section & teacher are active)
      (teacherSectionsRes.data || []).forEach((ts) => {
        if (archivedSectionIds.has(String(ts.section_id)) || archivedUserIds.has(String(ts.user_id))) return;
        const sec = sectionById.get(String(ts.section_id));
        const teacher = userById.get(String(ts.user_id));
        const secLabel = sec ? `${toTitleCase(sec.name)}${sec.grade_level ? ` (${toTitleCase(sec.grade_level)})` : ''}` : `Section #${ts.section_id}`;
        const teacherLabel = teacher ? toTitleCase(teacher.full_name || teacher.username || teacher.email) : `Teacher #${ts.user_id}`;
        const subLabel = ts.subject_name ? ` — ${toTitleCase(ts.subject_name)}` : '';
        items.push({
          id: `teacher_section:${ts.id}`,
          entity: 'teacher_section',
          record_id: ts.id,
          record_type: 'Teacher Assignments',
          record_name: `${teacherLabel}: ${secLabel}${subLabel}`,
          details: ts.day ? `Schedule: ${ts.day}` : 'Teacher-Section Assignment',
          archived_at: ts.archived_at || null,
          archived_by: ts.archived_by || 'Administrator',
        });
      });

      // 5. Devices
      (devicesRes.data || []).forEach((dev) => {
        items.push({
          id: `device:${dev.id}`,
          entity: 'device',
          record_id: dev.id,
          record_type: 'Devices',
          record_name: `${dev.name || 'IoT Device'}${dev.device_code ? ` (${dev.device_code})` : ''}`,
          details: dev.location ? `Location: ${dev.location}` : 'IoT Device',
          archived_at: dev.archived_at || dev.created_at || null,
          archived_by: dev.archived_by || 'Administrator',
        });
      });

      let filtered = items;
      if (typeFilter && typeFilter.toLowerCase() !== 'all') {
        filtered = filtered.filter((item) =>
          item.record_type.toLowerCase() === typeFilter.toLowerCase()
        );
      }

      if (searchQ) {
        filtered = filtered.filter((item) =>
          String(item.record_name || '').toLowerCase().includes(searchQ) ||
          String(item.record_type || '').toLowerCase().includes(searchQ) ||
          String(item.details || '').toLowerCase().includes(searchQ) ||
          String(item.archived_by || '').toLowerCase().includes(searchQ)
        );
      }

      filtered.sort((a, b) => {
        const ta = a.archived_at ? Date.parse(a.archived_at) : 0;
        const tb = b.archived_at ? Date.parse(b.archived_at) : 0;
        return tb - ta;
      });

      return res.json({ rows: filtered, total: filtered.length });
    } catch (err) {
      next(mapArchiveSchemaError(err));
    }
  },

  async restore(req, res, next) {
    try {
      const db = getDbClient();
      const entity = String(req.params.entity || req.query.entity || req.body.entity || '').trim();
      const rawId = req.params.id || req.query.id || req.body.id;
      if (!entity || !rawId) {
        return res.status(400).json({ error: 'Archive entity and record ID are required.' });
      }

      const restorePatch = buildRestorePatch();
      const actor = getActorLabel(req);

      if (entity === 'student') {
        const { data: archivedStu, error: archReadErr } = await db
          .from('archived_students')
          .select('*')
          .eq('id', rawId)
          .maybeSingle();
        if (archReadErr) throw mapArchiveSchemaError(archReadErr);
        if (!archivedStu) {
          const activeStu = await supabaseService.getStudentById(rawId, { includeArchived: false });
          if (activeStu) return res.status(409).json({ error: 'Student is already active.' });
          return res.status(404).json({ error: 'Archived student not found.' });
        }

        let restoredViaRpc = false;
        if (typeof db.rpc === 'function') {
          const { error: rpcErr } = await db.rpc('restore_student_tx', { p_id: Number(rawId) });
          if (!rpcErr) {
            restoredViaRpc = true;
          } else if (rpcErr.code === 'P0002') {
            return res.status(404).json({ error: 'Archived student not found.' });
          } else if (rpcErr.code === '23505') {
            return res.status(409).json({ error: 'An active student with this ID or Student ID already exists.' });
          } else if (rpcErr.code !== 'PGRST202') {
            throw mapArchiveSchemaError(rpcErr);
          }
        }

        if (!restoredViaRpc) {
          const { data: existingActive } = await db
            .from('students')
            .select('id')
            .eq('id', rawId)
            .maybeSingle();
          if (existingActive) return res.status(409).json({ error: 'Student is already active.' });

          const { error: insErr } = await db
            .from('students')
            .insert([{ ...archivedStu, ...restorePatch }]);
          if (insErr) throw mapArchiveSchemaError(insErr);

          const { error: delErr } = await db
            .from('archived_students')
            .delete()
            .eq('id', rawId);
          if (delErr) {
            try { await db.from('students').delete().eq('id', rawId); } catch (_e) {}
            throw mapArchiveSchemaError(delErr);
          }
        }

        await supabaseService.createLog({
          user_id: req.user ? req.user.id : null,
          user_label: actor,
          role: 'Administrator',
          action: 'RESTORE_STUDENT',
          category: 'Student Registration and Modification',
          details: `Restored student record from Archive: ${archivedStu.full_name} (${archivedStu.student_id}).`,
          ip_address: req.ip,
        });

        return res.json({ ok: true, message: 'Student restored successfully.' });
      }

      if (entity === 'teacher') {
        const { data: user, error: readErr } = await db
          .from('archived_users')
          .select('*')
          .eq('id', rawId)
          .maybeSingle();
        if (readErr) throw mapArchiveSchemaError(readErr);
        if (!user) {
          const { data: activeUser } = await db.from('users').select('id').eq('id', rawId).maybeSingle();
          if (activeUser) return res.status(409).json({ error: 'Teacher account is already active.' });
          return res.status(404).json({ error: 'Archived teacher not found.' });
        }

        let restoredViaRpc = false;
        if (typeof db.rpc === 'function') {
          const { error: rpcErr } = await db.rpc('restore_teacher_tx', { p_id: Number(rawId) });
          if (!rpcErr) {
            restoredViaRpc = true;
          } else if (rpcErr.code === 'P0002') {
            return res.status(404).json({ error: 'Archived teacher not found.' });
          } else if (rpcErr.code === '23505') {
            return res.status(409).json({ error: 'An active user with this ID, email, or username already exists.' });
          } else if (rpcErr.code !== 'PGRST202') {
            throw mapArchiveSchemaError(rpcErr);
          }
        }

        if (!restoredViaRpc) {
          const { error: userInsErr } = await db
            .from('users')
            .insert([{ ...user, ...restorePatch, is_active: true }]);
          if (userInsErr) throw mapArchiveSchemaError(userInsErr);

          const { data: archivedAssignments } = await db
            .from('archived_teacher_sections')
            .select('*')
            .eq('user_id', rawId);

          for (const assignment of (archivedAssignments || [])) {
            const { error: aErr } = await db
              .from('teacher_sections')
              .insert([{ ...assignment, ...restorePatch, is_active: true }]);
            if (aErr) {
              try {
                await db.from('teacher_sections').insert([{
                  ...assignment,
                  ...restorePatch,
                  is_active: true,
                  start_time: null,
                  late_after: null,
                  end_time: null,
                  day: null,
                }]);
              } catch (_fallbackErr) {}
            }
          }

          await db.from('archived_teacher_sections').delete().eq('user_id', rawId);
          await db.from('archived_users').delete().eq('id', rawId);
        }

        await supabaseService.createLog({
          user_id: req.user ? req.user.id : null,
          user_label: actor,
          role: 'Administrator',
          action: 'RESTORE_TEACHER',
          category: 'Account Creation and Modification',
          details: `Restored teacher account from Archive: ${user.full_name || user.email}.`,
          ip_address: req.ip,
        });

        return res.json({ ok: true, message: 'Teacher account restored successfully.' });
      }

      if (entity === 'section') {
        const { data: sec, error: readErr } = await db
          .from('archived_sections')
          .select('*')
          .eq('id', rawId)
          .maybeSingle();
        if (readErr) throw mapArchiveSchemaError(readErr);
        if (!sec) {
          const { data: activeSec } = await db.from('sections').select('id').eq('id', rawId).maybeSingle();
          if (activeSec) return res.status(409).json({ error: 'Class is already active.' });
          return res.status(404).json({ error: 'Archived class not found.' });
        }

        let restoredViaRpc = false;
        if (typeof db.rpc === 'function') {
          const { error: rpcErr } = await db.rpc('restore_section_tx', { p_id: Number(rawId) });
          if (!rpcErr) {
            restoredViaRpc = true;
          } else if (rpcErr.code === 'P0002') {
            return res.status(404).json({ error: 'Archived class not found.' });
          } else if (rpcErr.code === '23505') {
            return res.status(409).json({ error: 'An active class with this ID already exists.' });
          } else if (rpcErr.code !== 'PGRST202') {
            throw mapArchiveSchemaError(rpcErr);
          }
        }

        if (!restoredViaRpc) {
          const { error: secErr } = await db
            .from('sections')
            .insert([{ ...sec, ...restorePatch }]);
          if (secErr) throw mapArchiveSchemaError(secErr);

          await db
            .from('section_subjects')
            .update(restorePatch)
            .eq('section_id', rawId)
            .eq('is_archived', true);

          const { data: archivedAssigns } = await db
            .from('archived_teacher_sections')
            .select('*')
            .eq('section_id', rawId);

          for (const assignment of (archivedAssigns || [])) {
            const { error: aErr } = await db
              .from('teacher_sections')
              .insert([{ ...assignment, ...restorePatch, is_active: true }]);
            if (aErr) {
              try {
                await db.from('teacher_sections').insert([{
                  ...assignment,
                  ...restorePatch,
                  is_active: true,
                  start_time: null,
                  late_after: null,
                  end_time: null,
                  day: null,
                }]);
              } catch (_fallbackErr) {}
            }
          }

          await db.from('archived_teacher_sections').delete().eq('section_id', rawId);
          await db.from('archived_sections').delete().eq('id', rawId);
        }

        await supabaseService.createLog({
          user_id: req.user ? req.user.id : null,
          user_label: actor,
          role: 'Administrator',
          action: 'RESTORE_CLASS',
          category: 'Schedule Creation and Modification',
          details: `Restored class from Archive: ${sec.name}.`,
          ip_address: req.ip,
        });

        return res.json({ ok: true, message: 'Class restored successfully.' });
      }

      if (entity === 'teacher_section') {
        const { data: ts, error: readErr } = await db
          .from('archived_teacher_sections')
          .select('*')
          .eq('id', rawId)
          .maybeSingle();
        if (readErr) throw mapArchiveSchemaError(readErr);
        if (!ts) {
          const { data: activeTs } = await db.from('teacher_sections').select('id').eq('id', rawId).maybeSingle();
          if (activeTs) return res.status(409).json({ error: 'Teacher assignment is already active.' });
          return res.status(404).json({ error: 'Archived teacher assignment not found.' });
        }

        const [{ data: activeSec }, { data: activeUser }] = await Promise.all([
          db.from('sections').select('id').eq('id', ts.section_id).maybeSingle(),
          db.from('users').select('id').eq('id', ts.user_id).maybeSingle(),
        ]);
        if (!activeSec) {
          return res.status(409).json({
            error: 'Cannot restore this assignment while its class/section is archived. Restore the class first.'
          });
        }
        if (!activeUser) {
          return res.status(409).json({
            error: 'Cannot restore this assignment while its teacher account is archived. Restore the teacher first.'
          });
        }

        let restoredViaRpc = false;
        if (typeof db.rpc === 'function') {
          const { error: rpcErr } = await db.rpc('restore_teacher_section_tx', { p_id: Number(rawId) });
          if (!rpcErr) {
            restoredViaRpc = true;
          } else if (rpcErr.code === 'P0002') {
            return res.status(404).json({ error: 'Archived teacher assignment not found.' });
          } else if (rpcErr.code === '23505') {
            return res.status(409).json({ error: 'An active teacher assignment with this ID already exists.' });
          } else if (rpcErr.code !== 'PGRST202') {
            throw mapArchiveSchemaError(rpcErr);
          }
        }

        if (!restoredViaRpc) {
          const { error: insErr } = await db
            .from('teacher_sections')
            .insert([{ ...ts, ...restorePatch, is_active: true }]);
          if (insErr) throw mapArchiveSchemaError(insErr);
          await db.from('archived_teacher_sections').delete().eq('id', rawId);
        }

        await supabaseService.createLog({
          user_id: req.user ? req.user.id : null,
          user_label: actor,
          role: 'Administrator',
          action: 'RESTORE_CLASS',
          category: 'Schedule Creation and Modification',
          details: `Restored teacher-section assignment #${rawId} from Archive.`,
          ip_address: req.ip,
        });

        return res.json({ ok: true, message: 'Teacher-section assignment restored successfully.' });
      }

      if (entity === 'section_subject') {
        const parsed = parseSectionSubjectCompositeId(rawId);
        if (!parsed) return res.status(400).json({ error: 'Invalid archived class subject identifier.' });

        const { data: existingLink, error: linkReadErr } = await db
          .from('section_subjects')
          .select('*')
          .eq('section_id', parsed.sectionId)
          .eq('subject_key', parsed.subjectKey)
          .maybeSingle();
        if (linkReadErr) throw mapArchiveSchemaError(linkReadErr);
        if (!existingLink) return res.status(404).json({ error: 'Archived class subject not found.' });
        if (!isArchivedRow(existingLink)) return res.status(409).json({ error: 'Class subject is already active.' });

        const { error: restoreLinkErr } = await db
          .from('section_subjects')
          .update(restorePatch)
          .eq('section_id', parsed.sectionId)
          .eq('subject_key', parsed.subjectKey);
        if (restoreLinkErr) throw mapArchiveSchemaError(restoreLinkErr);

        const { data: archivedAssigns } = await db
          .from('archived_teacher_sections')
          .select('*')
          .eq('section_id', parsed.sectionId)
          .ilike('subject_name', parsed.subjectKey);
        for (const a of (archivedAssigns || [])) {
          await db.from('teacher_sections').insert([{ ...a, ...restorePatch, is_active: true }]);
        }
        await db
          .from('archived_teacher_sections')
          .delete()
          .eq('section_id', parsed.sectionId)
          .ilike('subject_name', parsed.subjectKey);

        await supabaseService.createLog({
          user_id: req.user ? req.user.id : null,
          user_label: actor,
          role: 'Administrator',
          action: 'RESTORE_CLASS',
          category: 'Schedule Creation and Modification',
          details: `Restored class subject from Archive: Section #${parsed.sectionId} — ${toTitleCase(parsed.subjectKey)}.`,
          ip_address: req.ip,
        });

        return res.json({ ok: true, message: 'Class subject restored successfully.' });
      }

      if (entity === 'device') {
        const { data: dev, error: readErr } = await db
          .from('devices')
          .select('*')
          .eq('id', rawId)
          .maybeSingle();
        if (readErr) throw mapArchiveSchemaError(readErr);
        if (!dev) return res.status(404).json({ error: 'Archived device not found.' });
        if (!isArchivedRow(dev)) return res.status(409).json({ error: 'Device is already active.' });

        const { error } = await db
          .from('devices')
          .update(restorePatch)
          .eq('id', rawId);
        if (error) throw mapArchiveSchemaError(error);

        await supabaseService.createLog({
          user_id: req.user ? req.user.id : null,
          user_label: actor,
          role: 'Administrator',
          action: 'RESTORE_DEVICE',
          category: 'Devices',
          details: `Restored device from Archive: ${dev.name} (${dev.device_code}).`,
          ip_address: req.ip,
        });

        return res.json({ ok: true, message: 'Device restored successfully.' });
      }

      return res.status(400).json({ error: `Unsupported archive entity: ${entity}` });
    } catch (err) {
      next(mapArchiveSchemaError(err));
    }
  },

  async permanentDelete(req, res, next) {
    try {
      const db = getDbClient();
      const entity = String(req.params.entity || req.query.entity || req.body.entity || '').trim();
      const rawId = req.params.id || req.query.id || req.body.id;
      if (!entity || !rawId) {
        return res.status(400).json({ error: 'Archive entity and record ID are required.' });
      }

      const actor = getActorLabel(req);

      if (entity === 'student') {
        const { data: archivedStu, error: archErr } = await db
          .from('archived_students')
          .select('*')
          .eq('id', rawId)
          .maybeSingle();
        if (archErr) throw mapArchiveSchemaError(archErr);
        if (!archivedStu) {
          const activeStu = await supabaseService.getStudentById(rawId, { includeArchived: false });
          if (activeStu) {
            return res.status(409).json({ error: 'Active records must be moved to Archive before permanent deletion.' });
          }
          return res.status(404).json({ error: 'Archived student not found.' });
        }

        await supabaseService.permanentlyDeleteStudent(rawId, archivedStu);

        await supabaseService.createLog({
          user_id: req.user ? req.user.id : null,
          user_label: actor,
          role: 'Administrator',
          action: 'PERMANENT_DELETE_STUDENT',
          category: 'Student Registration and Modification',
          details: `Permanently deleted archived student: ${archivedStu.full_name} (${archivedStu.student_id}).`,
          ip_address: req.ip,
        });

        return res.json({ ok: true, message: 'Student permanently deleted.' });
      }

      if (entity === 'teacher') {
        const { data: user, error: readErr } = await db
          .from('archived_users')
          .select('*')
          .eq('id', rawId)
          .maybeSingle();
        if (readErr) throw mapArchiveSchemaError(readErr);
        if (!user) {
          const { data: activeUser } = await db.from('users').select('id, role').eq('id', rawId).maybeSingle();
          if (activeUser) {
            if (String(activeUser.role || '').toLowerCase() === 'administrator') {
              return res.status(403).json({ error: 'Administrator accounts cannot be deleted.' });
            }
            return res.status(409).json({ error: 'Active records must be moved to Archive before permanent deletion.' });
          }
          return res.status(404).json({ error: 'Archived teacher not found.' });
        }
        if (String(user.role || '').toLowerCase() === 'administrator') {
          return res.status(403).json({ error: 'Administrator accounts cannot be deleted.' });
        }

        try {
          await db.from('sessions').delete().eq('user_id', rawId);
        } catch (_sessionErr) {}
        await db.from('archived_teacher_sections').delete().eq('user_id', rawId);
        await db.from('teacher_sections').delete().eq('user_id', rawId);
        const { error } = await db.from('archived_users').delete().eq('id', rawId);
        if (error) throw error;

        await supabaseService.createLog({
          user_id: req.user ? req.user.id : null,
          user_label: actor,
          role: 'Administrator',
          action: 'PERMANENT_DELETE_TEACHER',
          category: 'Account Creation and Modification',
          details: `Permanently deleted archived teacher account: ${user.full_name || user.email}.`,
          ip_address: req.ip,
        });

        return res.json({ ok: true, message: 'Teacher account permanently deleted.' });
      }

      if (entity === 'section') {
        const { data: sec, error: readErr } = await db
          .from('archived_sections')
          .select('*')
          .eq('id', rawId)
          .maybeSingle();
        if (readErr) throw mapArchiveSchemaError(readErr);
        if (!sec) {
          const { data: activeSec } = await db.from('sections').select('id').eq('id', rawId).maybeSingle();
          if (activeSec) {
            return res.status(409).json({ error: 'Active records must be moved to Archive before permanent deletion.' });
          }
          return res.status(404).json({ error: 'Archived class not found.' });
        }

        await db.from('students').update({ section_id: null }).eq('section_id', rawId);
        await db.from('archived_students').update({ section_id: null }).eq('section_id', rawId);
        await db.from('section_subjects').delete().eq('section_id', rawId);
        await db.from('archived_teacher_sections').delete().eq('section_id', rawId);
        await db.from('teacher_sections').delete().eq('section_id', rawId);
        await db.from('attendance_schedules').delete().eq('section_id', rawId);
        const { error } = await db.from('archived_sections').delete().eq('id', rawId);
        if (error) throw error;

        await supabaseService.createLog({
          user_id: req.user ? req.user.id : null,
          user_label: actor,
          role: 'Administrator',
          action: 'PERMANENT_DELETE_CLASS',
          category: 'Schedule Creation and Modification',
          details: `Permanently deleted archived class: ${sec.name}.`,
          ip_address: req.ip,
        });

        return res.json({ ok: true, message: 'Class permanently deleted.' });
      }

      if (entity === 'teacher_section') {
        const { data: ts, error: readErr } = await db
          .from('archived_teacher_sections')
          .select('*')
          .eq('id', rawId)
          .maybeSingle();
        if (readErr) throw mapArchiveSchemaError(readErr);
        if (!ts) {
          const { data: activeTs } = await db.from('teacher_sections').select('id').eq('id', rawId).maybeSingle();
          if (activeTs) {
            return res.status(409).json({ error: 'Active records must be moved to Archive before permanent deletion.' });
          }
          return res.status(404).json({ error: 'Archived teacher assignment not found.' });
        }

        const { error } = await db.from('archived_teacher_sections').delete().eq('id', rawId);
        if (error) throw error;

        await supabaseService.createLog({
          user_id: req.user ? req.user.id : null,
          user_label: actor,
          role: 'Administrator',
          action: 'PERMANENT_DELETE_CLASS',
          category: 'Schedule Creation and Modification',
          details: `Permanently deleted archived teacher-section assignment #${rawId}.`,
          ip_address: req.ip,
        });

        return res.json({ ok: true, message: 'Teacher-section assignment permanently deleted.' });
      }

      if (entity === 'section_subject') {
        const parsed = parseSectionSubjectCompositeId(rawId);
        if (!parsed) return res.status(400).json({ error: 'Invalid archived class subject identifier.' });

        const { data: existingLink, error: linkReadErr } = await db
          .from('section_subjects')
          .select('*')
          .eq('section_id', parsed.sectionId)
          .eq('subject_key', parsed.subjectKey)
          .maybeSingle();
        if (linkReadErr) throw mapArchiveSchemaError(linkReadErr);
        if (!existingLink) return res.status(404).json({ error: 'Archived class subject not found.' });
        if (!isArchivedRow(existingLink)) {
          return res.status(409).json({ error: 'Active records must be moved to Archive before permanent deletion.' });
        }

        await db
          .from('teacher_sections')
          .delete()
          .eq('section_id', parsed.sectionId)
          .ilike('subject_name', parsed.subjectKey);

        const { error: delErr } = await db
          .from('section_subjects')
          .delete()
          .eq('section_id', parsed.sectionId)
          .eq('subject_key', parsed.subjectKey);
        if (delErr) throw delErr;

        await supabaseService.createLog({
          user_id: req.user ? req.user.id : null,
          user_label: actor,
          role: 'Administrator',
          action: 'PERMANENT_DELETE_CLASS',
          category: 'Schedule Creation and Modification',
          details: `Permanently deleted archived class subject: Section #${parsed.sectionId} — ${toTitleCase(parsed.subjectKey)}.`,
          ip_address: req.ip,
        });

        return res.json({ ok: true, message: 'Class subject permanently deleted.' });
      }

      if (entity === 'device') {
        const { data: dev, error: readErr } = await db
          .from('devices')
          .select('*')
          .eq('id', rawId)
          .maybeSingle();
        if (readErr) throw mapArchiveSchemaError(readErr);
        if (!dev) return res.status(404).json({ error: 'Archived device not found.' });
        if (!isArchivedRow(dev)) {
          return res.status(409).json({ error: 'Active records must be moved to Archive before permanent deletion.' });
        }

        const { error } = await db.from('devices').delete().eq('id', rawId);
        if (error) throw error;

        await supabaseService.createLog({
          user_id: req.user ? req.user.id : null,
          user_label: actor,
          role: 'Administrator',
          action: 'PERMANENT_DELETE_DEVICE',
          category: 'Devices',
          details: `Permanently deleted archived device: ${dev.name} (${dev.device_code}).`,
          ip_address: req.ip,
        });

        return res.json({ ok: true, message: 'Device permanently deleted.' });
      }

      return res.status(400).json({ error: `Unsupported archive entity: ${entity}` });
    } catch (err) {
      next(mapArchiveSchemaError(err));
    }
  },
};

module.exports = archiveController;
