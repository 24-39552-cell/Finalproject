/**
 * server/controllers/userController.js
 * Teacher and Admin account management controller.
 */
const bcrypt = require('bcryptjs');
const { supabase } = require('../backend/config/supabase');
const authStateService = require('../backend/services/authStateService');
const passwordHistoryService = require('../backend/services/passwordHistoryService');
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
  mapArchiveSchemaError,
} = require('../backend/utils/archiveHelpers');

function formatAccountUpdateDetails(accountName, changedFields) {
  const name = accountName || 'account';
  if (!changedFields.length) return `Updated account: ${name}`;
  const fieldOrder = { name: 0, email: 1, subject: 2, schedule: 3, password: 4 };
  const fields = changedFields.slice().sort((a, b) => {
    const aOrder = a.indexOf('status: ') === 0 ? 5 : fieldOrder[a];
    const bOrder = b.indexOf('status: ') === 0 ? 5 : fieldOrder[b];
    return aOrder - bOrder;
  });
  if (fields.length === 1 && fields[0] === 'password') {
    return `Updated ${name} (password changed)`;
  }
  return `Updated ${name} (${fields.join(', ')})`;
}

function getSafeErrorCode(error) {
  const code = String(error && error.code || '').toUpperCase();
  return /^[A-Z0-9_]{1,40}$/.test(code) ? code : 'unknown';
}

const CORE_ARCHIVED_USER_COLUMNS = new Set([
  'id',
  'email',
  'role',
  'full_name',
  'is_archived',
  'archived_at',
  'archived_by',
]);

function extractMissingSchemaColumn(err, tableName) {
  if (!err) return null;
  const code = String(err.code || '');
  const msg = String(err.message || '');
  if (code !== 'PGRST204' && code !== '42703' && !/schema cache|does not exist/i.test(msg)) {
    return null;
  }
  const pgrstMatch = msg.match(new RegExp(`Could not find the '([^']+)' column of '${tableName}'`, 'i'));
  if (pgrstMatch) return pgrstMatch[1];
  const pgMatch = msg.match(/column "([^"]+)" of relation/i);
  return pgMatch ? pgMatch[1] : null;
}

async function insertArchivedUserWithSchemaFallback(db, archivedUser) {
  const payload = { ...archivedUser };
  const strippedColumns = new Set();

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const { error } = await db.from('archived_users').insert([payload]);
    if (!error) return;

    const missingCol = extractMissingSchemaColumn(error, 'archived_users');
    if (
      !missingCol ||
      CORE_ARCHIVED_USER_COLUMNS.has(missingCol) ||
      strippedColumns.has(missingCol) ||
      !Object.prototype.hasOwnProperty.call(payload, missingCol)
    ) {
      throw mapArchiveSchemaError(error);
    }

    strippedColumns.add(missingCol);
    delete payload[missingCol];
  }
}

async function validateUniqueTeacherAssignments(desiredAssignments, excludeUserId = null) {
  if (!desiredAssignments || !desiredAssignments.length) return null;

  const activeDesired = desiredAssignments.filter((assignment) => assignment.is_active !== false);
  for (let index = 0; index < activeDesired.length; index += 1) {
    const item = activeDesired[index];
    const hasSchedule = Boolean(item.start_time || item.late_after || item.end_time);
    if (hasSchedule) {
      const validationError = validateSchedule(item);
      if (validationError) return validationError;
      const conflict = findScheduleConflict(item, activeDesired.slice(0, index));
      if (conflict) return formatScheduleConflict(conflict, item);
    } else if (activeDesired.slice(0, index).some((previous) =>
      String(previous.section_id) === String(item.section_id) &&
      String(previous.subject_name || '').trim().toLowerCase() ===
        String(item.subject_name || '').trim().toLowerCase()
    )) {
      return `Duplicate subject assignment "${item.subject_name}" within the same section.`;
    }
  }

  const sectionIds = Array.from(new Set(activeDesired.map((a) => a.section_id).filter(Boolean)));
  if (!sectionIds.length) return null;

  const { data: targetSections, error: secErr } = await supabase
    .from('sections')
    .select('id, name, school_year')
    .in('id', sectionIds);
  if (secErr) throw secErr;
  const sectionById = new Map((targetSections || []).map((s) => [String(s.id), s]));

  let query = supabase
    .from('teacher_sections')
    .select('*, sections(id, name, school_year), users(full_name)')
    .eq('is_active', true)
    .not('user_id', 'is', null);
  if (excludeUserId) {
    query = query.neq('user_id', excludeUserId);
  }
  const { data: existingAssignmentsData, error: readErr } = await query;
  if (readErr) throw readErr;
  const existingAssignments = excludeArchived(existingAssignmentsData);

  for (const desired of activeDesired) {
    const desiredSubKey = String(desired.subject_name || '').trim().toLowerCase();
    const targetSec = sectionById.get(String(desired.section_id));
    const targetSecName = targetSec ? String(targetSec.name || '').trim().toLowerCase() : '';
    const targetSY = targetSec ? String(targetSec.school_year || '').trim().toLowerCase() : '';

    const conflict = (existingAssignments || []).find((existing) => {
      const existingSubKey = String(existing.subject_name || '').trim().toLowerCase();
      const sameSection = String(existing.section_id) === String(desired.section_id);
      const exSec = existing.sections || {};
      const exName = String(exSec.name || '').trim().toLowerCase();
      const exSY = String(exSec.school_year || '').trim().toLowerCase();
      const sameNamedSection = Boolean(targetSecName && exName === targetSecName && exSY === targetSY);

      if (existingSubKey !== desiredSubKey || (!sameSection && !sameNamedSection)) return false;
      if (sameSection && desired.start_time && existing.start_time) {
        return Boolean(findScheduleConflict(desired, [existing]));
      }
      return true;
    });

    if (conflict) {
      if (desired.start_time && conflict.start_time) {
        const scheduleConflict = findScheduleConflict(desired, [conflict]);
        if (scheduleConflict) return formatScheduleConflict(scheduleConflict, desired);
      }
      const secLabel = (conflict.sections && conflict.sections.name) || (targetSec && targetSec.name) || `Section #${desired.section_id}`;
      const syLabel = (conflict.sections && conflict.sections.school_year) || (targetSec && targetSec.school_year) || '';
      const teacherLabel = (conflict.users && toTitleCase(conflict.users.full_name)) || 'another teacher';
      return `Subject "${desired.subject_name}" in ${secLabel}${syLabel ? ` (${syLabel})` : ''} is already assigned to ${teacherLabel}.`;
    }
  }
  return null;
}

function validateEmailFormat(email) {
  if (!email || typeof email !== 'string') {
    return { valid: false, error: 'Email Address is required.' };
  }
  const cleaned = email.trim();
  if (!cleaned) {
    return { valid: false, error: 'Email Address is required.' };
  }
  if (/\s/.test(cleaned)) {
    return { valid: false, error: 'Email address cannot contain spaces.' };
  }
  if (cleaned.indexOf('@') === -1) {
    return { valid: false, error: 'Email address must contain an "@" symbol (e.g., juan.delacruz@gmail.com).' };
  }
  const atParts = cleaned.split('@');
  if (atParts.length !== 2) {
    return { valid: false, error: 'Email address must contain exactly one "@" symbol.' };
  }
  const local = atParts[0];
  const domain = atParts[1];

  if (!local) {
    return { valid: false, error: 'Email address is missing a username before the "@" (e.g., juan.delacruz@gmail.com).' };
  }
  if (/^\.|\.$|\.{2,}/.test(local)) {
    return { valid: false, error: 'Email username cannot start, end, or contain consecutive dots.' };
  }
  const localRegex = /^[a-zA-Z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-zA-Z0-9!#$%&'*+/=?^_`{|}~-]+)*$/;
  if (!localRegex.test(local)) {
    return { valid: false, error: 'Email username contains invalid characters.' };
  }

  if (!domain) {
    return { valid: false, error: 'Email address is missing a domain name after the "@" (e.g., gmail.com).' };
  }
  if (domain.indexOf('.') === -1) {
    return { valid: false, error: 'Email address domain must include an extension (e.g., .com, .ph, .edu.ph).' };
  }
  if (/^\.|\.$|\.{2,}/.test(domain)) {
    return { valid: false, error: 'Email domain cannot start, end, or contain consecutive dots.' };
  }

  const domainParts = domain.split('.');
  const tld = domainParts[domainParts.length - 1];
  if (!/^[a-zA-Z]{2,24}$/.test(tld)) {
    return { valid: false, error: 'Email domain extension ".' + tld + '" is invalid. It must contain at least 2 letters (e.g., .com, .ph).' };
  }

  for (let i = 0; i < domainParts.length; i++) {
    const part = domainParts[i];
    if (!part || !/^[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?$/.test(part)) {
      return { valid: false, error: 'Email domain contains invalid characters or hyphens.' };
    }
  }

  const comprehensiveRegex = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*\.[a-zA-Z]{2,}$/;
  if (!comprehensiveRegex.test(cleaned)) {
    return { valid: false, error: 'Please enter a valid email address (e.g., juan.delacruz@gmail.com).' };
  }

  return { valid: true, email: cleaned.toLowerCase() };
}

const userController = {
  async list(req, res, next) {
    try {
      const { role, id, q } = req.query;
      let users = await supabaseService.getAllUsers(role || (id ? 'Teacher' : undefined));
      if (id) users = users.filter((user) => String(user.id) === String(id));
      if (q) {
        const search = String(q).toLowerCase();
        users = users.filter((user) =>
          String(user.full_name || '').toLowerCase().includes(search) ||
          String(user.email || '').toLowerCase().includes(search)
        );
      }
      // Remove sensitive password hashes from response
      const sanitized = await Promise.all(users.map(async (u) => {
        const { password_hash, ...rest } = u;
        const formattedUser = {
          ...rest,
          full_name: toTitleCase(rest.full_name),
        };
        if (u.role !== 'Teacher') return formattedUser;
        const assignments = await supabaseService.getTeacherAssignments(u.id);
        const activeAssignments = assignments.map((assignment) => ({
          id: assignment.id,
          section_id: assignment.section_id,
          section_name: assignment.sections ? toTitleCase(assignment.sections.name) : '',
          subject_name: assignment.subject_name ? toTitleCase(assignment.subject_name) : '',
          day: assignment.day || 'Monday - Friday',
          start_time: assignment.start_time,
          late_after: assignment.late_after,
          end_time: assignment.end_time || null,
        }));
        const uniqueSections = [];
        const seenSections = new Set();
        activeAssignments.forEach((assignment) => {
          const name = String(assignment.section_name || '').trim();
          const key = name.toLowerCase();
          if (name && !seenSections.has(key)) {
            seenSections.add(key);
            uniqueSections.push(name);
          }
        });
        const uniqueSectionsLabel = uniqueSections.join(', ');
        return {
          ...formattedUser,
          section_id: activeAssignments.length ? activeAssignments[0].section_id : null,
          section_name: uniqueSectionsLabel,
          sections: uniqueSectionsLabel,
          subjects: activeAssignments.map((assignment) => assignment.subject_name).filter(Boolean).join(', '),
          assignments: activeAssignments,
        };
      }));
      if (id && !sanitized.length) return res.status(404).json({ error: 'Teacher account not found.' });
      return res.json(id ? sanitized[0] : sanitized);
    } catch (err) {
      next(err);
    }
  },

  async create(req, res, next) {
    try {
      const { username, email, full_name, role, password, section_id, subject_name, assignments } = req.body;

      if (!email || !full_name) {
        return res.status(400).json({ error: 'Email and full name are required.' });
      }
      if (typeof password !== 'string' || password.length < 8) {
        return res.status(400).json({ error: 'A password of at least 8 characters is required.' });
      }

      const emailValidation = validateEmailFormat(email);
      if (!emailValidation.valid) {
        return res.status(400).json({ error: emailValidation.error });
      }
      const cleanEmail = emailValidation.email;
      const cleanUsername = username ? String(username).trim() : null;
      const cleanFullName = toTitleCase(full_name);

      const db = typeof supabaseService.getAdminClient === 'function' ? supabaseService.getAdminClient() : supabase;

      // Check for duplicate email in users table
      const { data: existingUser, error: checkError } = await db
        .from('users')
        .select('id, email')
        .ilike('email', cleanEmail)
        .limit(1);

      if (checkError) {
        console.warn('[User Check Warning]', { code: getSafeErrorCode(checkError) });
      } else if (existingUser && existingUser.length > 0) {
        return res.status(409).json({
          error: `An account with this email address already exists (${cleanEmail}). Please use a different email.`
        });
      }

      const assignedRole = role === 'Administrator' ? 'Administrator' : 'Teacher';
      const tempPass = password;
      const hashedPassword = bcrypt.hashSync(tempPass, 10);

      // Validate teacher subject assignments before creating the user
      const assignmentValues = (Array.isArray(assignments)
        ? assignments
        : section_id ? [{ section_id, subject_name }] : [])
        .filter((assignment) => assignment && assignment.section_id)
        .map((assignment) => ({
          section_id: parseInt(assignment.section_id, 10),
          subject_name: toTitleCase(assignment.subject_name || 'General'),
          day: assignment.day,
          start_time: assignment.start_time || null,
          late_after: assignment.late_after || null,
          end_time: assignment.end_time || null,
          is_active: assignment.is_active !== false,
        }));

      if (assignedRole === 'Teacher' && assignmentValues.length) {
        const conflictMsg = await validateUniqueTeacherAssignments(assignmentValues);
        if (conflictMsg) {
          return res.status(409).json({ error: conflictMsg });
        }
      }

      // 1. Create in Supabase Auth using admin API (never mutate singleton client session)
      let authUserId = null;
      try {
        const { data: authData, error: authErr } = await db.auth.admin.createUser({
          email: cleanEmail,
          password: tempPass,
          email_confirm: true,
          user_metadata: {
            full_name: cleanFullName,
            role: assignedRole,
          },
        });
        if (authErr && !/already.*registered|already.*exists/i.test(authErr.message || '')) {
          console.warn('[User Auth Warning]', { code: getSafeErrorCode(authErr) });
        }
        if (authData && authData.user) {
          authUserId = authData.user.id;
        }
      } catch (authErr) {
        console.warn('[User Auth Warning]', { code: getSafeErrorCode(authErr) });
      }

      // 2. Insert into users table
      const insertPayload = {
        email: cleanEmail,
        full_name: cleanFullName,
        role: assignedRole,
        password_hash: hashedPassword,
        password_changed_at: new Date().toISOString(),
        is_active: true,
      };
      if (cleanUsername) {
        insertPayload.username = cleanUsername;
      }
      let newUser = null;
      try {
        const { data, error: dbError } = await db
          .from('users')
          .insert([insertPayload])
          .select()
          .single();
        if (dbError) throw dbError;
        newUser = data;
      } catch (err) {
        if (!insertPayload.username && (String(err.message || '').indexOf('username') >= 0 || err.code === '23502')) {
          insertPayload.username = cleanEmail.split('@')[0].replace(/[^a-zA-Z0-9_]/g, '') + '_' + Math.floor(1000 + Math.random() * 9000);
          const { data: retryData, error: retryError } = await db
            .from('users')
            .insert([insertPayload])
            .select()
            .single();
          if (retryError) throw retryError;
          newUser = retryData;
        } else {
          throw err;
        }
      }

      // 3. If section assignment provided, link teacher_sections (claiming unassigned schedule rows if present)
      if (newUser && assignedRole === 'Teacher' && assignmentValues.length) {
        const assignSectionIds = Array.from(new Set(assignmentValues.map((a) => a.section_id).filter(Boolean)));
        const { data: unassignedRows, error: unassignedErr } = assignSectionIds.length
          ? await db
              .from('teacher_sections')
              .select('id, section_id, subject_name')
              .in('section_id', assignSectionIds)
              .is('user_id', null)
          : { data: [], error: null };
        if (unassignedErr) throw unassignedErr;

        const toInsert = [];
        for (const assignment of assignmentValues) {
          const match = (unassignedRows || []).find((row) =>
            String(row.section_id) === String(assignment.section_id) &&
            String(row.subject_name || '').trim().toLowerCase() === String(assignment.subject_name || '').trim().toLowerCase()
          );
          if (match) {
            const hasIncomingSchedule = Boolean(assignment.start_time || assignment.late_after || assignment.end_time);
            const patch = {
              user_id: newUser.id,
              is_active: assignment.is_active !== false,
            };
            if (hasIncomingSchedule) {
              patch.day = assignment.day;
              patch.start_time = assignment.start_time;
              patch.late_after = assignment.late_after;
              patch.end_time = assignment.end_time;
            }
            const { error: claimErr } = await db
              .from('teacher_sections')
              .update(patch)
              .eq('id', match.id);
            if (claimErr) throw claimErr;
          } else {
            toInsert.push({ ...assignment, user_id: newUser.id });
          }
        }
        if (toInsert.length) {
          const { error: assignmentsError } = await db
            .from('teacher_sections')
            .insert(toInsert);
          if (assignmentsError) throw assignmentsError;
        }
      }

      let authPasswordSynced = authUserId ? true : null;
      if (!authUserId) {
        try {
          const syncResult = await authStateService.updateSupabaseAuthPasswordByEmail(
            cleanEmail,
            tempPass
          );
          if (syncResult.found) authPasswordSynced = true;
        } catch (syncError) {
          authPasswordSynced = false;
          console.error('[Auth] Supabase password synchronization failed.', {
            user_id: String(newUser.id),
            code: getSafeErrorCode(syncError),
          });
        }
      }

      await supabaseService.createLog({
        user_id: req.user ? req.user.id : null,
        user_name: req.user ? req.user.full_name : 'Admin',
        role: req.user ? req.user.role : 'Administrator',
        action: 'Create User',
        category: 'Account Creation and Modification',
        details: `Added a new teacher account: ${newUser.full_name}${newUser.username ? ` (${newUser.username})` : ''}.`,
        ip_address: req.ip,
      });

      const { password_hash, ...sanitized } = newUser;
      return res.status(201).json({
        ok: true,
        data: sanitized,
        auth_password_synced: authPasswordSynced,
        ...(authPasswordSynced === false
          ? { warning: 'The application password was saved, but the sign-in provider could not be updated.' }
          : {}),
      });
    } catch (err) {
      next(mapScheduleDatabaseError(err));
    }
  },

  async update(req, res, next) {
    try {
      const id = req.params.id || req.query.id || req.body.id;
      const { full_name, email, is_active, password } = req.body;

      const { data: previousUser, error: previousUserError } = await supabase
        .from('users')
        .select('id, full_name, email, role, is_active, password_hash')
        .eq('id', id)
        .single();
      if (previousUserError) throw previousUserError;

      if (password !== undefined && password !== null && typeof password !== 'string') {
        return res.status(400).json({ error: 'Password must be a string.' });
      }
      let preparedPasswordChange = null;
      let newPasswordHash = null;
      if (typeof password === 'string' && password.length) {
        if (password.length < 8) {
          return res.status(400).json({ error: 'Password must be at least 8 characters long.' });
        }
        if (await passwordHistoryService.isPasswordReused(
          password,
          id,
          previousUser.password_hash
        )) {
          return res.status(400).json({
            code: 'PASSWORD_REUSE',
            error: "You can't reuse your current password or any of your last 5 passwords.",
          });
        }
        preparedPasswordChange = await passwordHistoryService.preparePreviousPasswordHash(
          previousUser.password_hash
        );
        newPasswordHash = await bcrypt.hash(password, 10);
      }

      let desiredAssignments = null;
      if (Array.isArray(req.body.assignments) && previousUser.role === 'Teacher') {
        desiredAssignments = req.body.assignments
          .filter((assignment) => assignment && assignment.section_id)
          .map((assignment) => ({
            user_id: id,
            section_id: parseInt(assignment.section_id, 10),
            subject_name: toTitleCase(assignment.subject_name || 'General'),
            day: assignment.day,
            start_time: assignment.start_time || null,
            late_after: assignment.late_after || null,
            end_time: assignment.end_time || null,
            is_active: assignment.is_active !== false,
          }));

        const conflictMsg = await validateUniqueTeacherAssignments(desiredAssignments, id);
        if (conflictMsg) {
          return res.status(409).json({ error: conflictMsg });
        }
      }

      let cleanEmail = undefined;
      if (email !== undefined) {
        const emailValidation = validateEmailFormat(email);
        if (!emailValidation.valid) {
          return res.status(400).json({ error: emailValidation.error });
        }
        cleanEmail = emailValidation.email;

        const { data: existingUser } = await supabase
          .from('users')
          .select('id, email')
          .ilike('email', cleanEmail)
          .neq('id', id)
          .limit(1);

        if (existingUser && existingUser.length > 0) {
          return res.status(409).json({
            error: `An account with this email address already exists (${cleanEmail}). Please use a different email.`
          });
        }
      }

      const updateFields = {
        ...(full_name && { full_name: toTitleCase(full_name) }),
        ...(cleanEmail && { email: cleanEmail }),
        ...(is_active !== undefined && { is_active: Boolean(is_active) }),
      };

      let data = previousUser;
      let authPasswordSynced = null;
      if (newPasswordHash) {
        const passwordChange = await authStateService.changeUserPassword(
          id,
          newPasswordHash,
          preparedPasswordChange.expectedHash,
          preparedPasswordChange.legacyHistoryHash
        );
        if (!passwordChange || passwordChange.status === 'conflict') {
          return res.status(409).json({
            error: 'The account password changed while this update was being processed. Reload and try again.',
          });
        }
        if (passwordChange.status !== 'changed') {
          return res.status(404).json({ error: 'User account not found.' });
        }
        data.password_hash = newPasswordHash;
        data.password_changed_at = new Date().toISOString();

        try {
          const syncResult = await authStateService.updateSupabaseAuthPasswordByEmail(
            previousUser.email,
            password
          );
          if (syncResult.found) authPasswordSynced = true;
        } catch (syncError) {
          authPasswordSynced = false;
          console.error('[Auth] Supabase password synchronization failed.', {
            user_id: String(id),
            code: getSafeErrorCode(syncError),
          });
        }
      }

      if (Object.keys(updateFields).length) {
        const { data: updatedUser, error } = await supabase
          .from('users')
          .update(updateFields)
          .eq('id', id)
          .select()
          .single();
        if (error) throw error;
        data = updatedUser;
      } else if (newPasswordHash) {
        data.password_hash = newPasswordHash;
        data.password_changed_at = new Date().toISOString();
      }

      const changedFields = [];
      if (previousUser.full_name !== data.full_name) changedFields.push('name');
      if (String(previousUser.email || '').toLowerCase() !== String(data.email || '').toLowerCase()) {
        changedFields.push('email');
      }
      if (Boolean(previousUser.is_active) !== Boolean(data.is_active)) {
        changedFields.push(`status: ${data.is_active ? 'Active' : 'Inactive'}`);
      }
      if (password) changedFields.push('password');

      if (desiredAssignments && data.role === 'Teacher') {
        const desired = desiredAssignments;
        const { data: currentAssignments, error: assignmentReadError } = await supabase
          .from('teacher_sections')
          .select('id, section_id, subject_name, day, start_time, late_after, end_time, is_active')
          .eq('user_id', id);
        if (assignmentReadError) throw assignmentReadError;

        const activeDesired = desired.filter((assignment) => assignment.is_active !== false);
        const activeCurrent = (currentAssignments || [])
          .filter((assignment) => assignment.is_active !== false);
        const assignmentKey = (assignment) =>
          `${assignment.section_id}|${String(assignment.subject_name || '').toLowerCase()}`;
        const desiredSubjectKeys = activeDesired.map(assignmentKey).sort();
        const currentSubjectKeys = activeCurrent.map(assignmentKey)
          .sort();
        if (JSON.stringify(currentSubjectKeys) !== JSON.stringify(desiredSubjectKeys)) {
          changedFields.push('subject');
        }
        const desiredByKey = new Map(activeDesired.map((assignment) => [assignmentKey(assignment), assignment]));
        const currentByKey = new Map(activeCurrent.map((assignment) => [assignmentKey(assignment), assignment]));
        const sharedKeys = Array.from(currentByKey.keys()).filter((key) => desiredByKey.has(key));
        const scheduleFor = (assignment) =>
          `${String(assignment.day || 'Monday - Friday').trim().toLowerCase()}|${String(assignment.start_time || '').slice(0, 5)}|${String(assignment.late_after || '').slice(0, 5)}|${String(assignment.end_time || '').slice(0, 5)}`;
        if (sharedKeys.some((key) => scheduleFor(currentByKey.get(key)) !== scheduleFor(desiredByKey.get(key)))) {
          changedFields.push('schedule');
        }

        const desiredKeys = new Set(desired.map((assignment) =>
          `${assignment.section_id}|${assignment.subject_name.toLowerCase()}`
        ));
        const removedIds = (currentAssignments || [])
          .filter((assignment) =>
            !desiredKeys.has(`${assignment.section_id}|${String(assignment.subject_name || '').toLowerCase()}`)
          )
          .map((assignment) => assignment.id);
        if (removedIds.length) {
          const { error: deleteError } = await supabase
            .from('teacher_sections')
            .delete()
            .in('id', removedIds);
          if (deleteError) throw deleteError;
        }

        const desiredSectionIds = Array.from(new Set(desired.map((a) => a.section_id).filter(Boolean)));
        const { data: unassignedRows, error: unassignedErr } = desiredSectionIds.length
          ? await supabase
              .from('teacher_sections')
              .select('id, section_id, subject_name')
              .in('section_id', desiredSectionIds)
              .is('user_id', null)
          : { data: [], error: null };
        if (unassignedErr) throw unassignedErr;

        for (const assignment of desired) {
          const existing = (currentAssignments || []).find((current) =>
            String(current.section_id) === String(assignment.section_id) &&
            String(current.subject_name || '').toLowerCase() === assignment.subject_name.toLowerCase()
          );
          if (existing) {
            const { error: assignmentError } = await supabase
              .from('teacher_sections')
              .update(assignment)
              .eq('id', existing.id);
            if (assignmentError) throw assignmentError;
          } else {
            const unassignedMatch = (unassignedRows || []).find((row) =>
              String(row.section_id) === String(assignment.section_id) &&
              String(row.subject_name || '').trim().toLowerCase() === assignment.subject_name.toLowerCase()
            );
            if (unassignedMatch) {
              const hasIncomingSchedule = Boolean(assignment.start_time || assignment.late_after || assignment.end_time);
              const claimPatch = {
                user_id: assignment.user_id,
                is_active: assignment.is_active !== false,
              };
              if (hasIncomingSchedule) {
                claimPatch.day = assignment.day;
                claimPatch.start_time = assignment.start_time;
                claimPatch.late_after = assignment.late_after;
                claimPatch.end_time = assignment.end_time;
              }
              const { error: claimError } = await supabase
                .from('teacher_sections')
                .update(claimPatch)
                .eq('id', unassignedMatch.id);
              if (claimError) throw claimError;
            } else {
              const { error: assignmentError } = await supabase
                .from('teacher_sections')
                .insert([assignment]);
              if (assignmentError) throw assignmentError;
            }
          }
        }
      }

      await supabaseService.createLog({
        user_id: req.user ? req.user.id : null,
        user_label: req.user ? (req.user.full_name || req.user.username || 'System Administrator') : 'System Administrator',
        role: req.user ? (req.user.role || 'Administrator') : 'Administrator',
        action: data.role === 'Teacher' ? 'Update Teacher Account' : 'Update Account',
        category: 'Account Creation and Modification',
        details: `Updated teacher account information: ${data.full_name}${changedFields.length ? ` (${changedFields.join(', ')})` : ''}.`,
        result: 'Success',
        ip_address: req.ip,
      });

      const { password_hash, ...sanitized } = data;
      return res.json({
        ok: true,
        data: sanitized,
        ...(newPasswordHash ? { auth_password_synced: authPasswordSynced } : {}),
        ...(authPasswordSynced === false
          ? { warning: 'The application password changed, but the sign-in provider could not be updated.' }
          : {}),
      });
    } catch (err) {
      next(mapScheduleDatabaseError(err));
    }
  },

  async delete(req, res, next) {
    try {
      const id = req.params.id || req.query.id;

      // Fetch user details before archiving for validation and activity log
      const { data: targetUser, error: userFetchErr } = await supabase
        .from('users')
        .select('*')
        .eq('id', id)
        .maybeSingle();
      if (userFetchErr) throw userFetchErr;
      if (!targetUser) {
        return res.status(404).json({ error: 'User account not found.' });
      }
      if (String(targetUser.role || '').toLowerCase() === 'administrator') {
        return res.status(403).json({ error: 'Administrator accounts cannot be archived.' });
      }

      const db = typeof supabaseService.getAdminClient === 'function' ? supabaseService.getAdminClient() : supabase;
      const actor = getArchivedByLabel(req);
      const archivePatch = buildArchivePatch(actor);

      // Clear active sessions (ignore if sessions table is not present)
      try {
        await db.from('sessions').delete().eq('user_id', id);
      } catch (_sessionErr) {}

      // Unassign all subjects/schedules belonging to this teacher without deleting or modifying schedule fields
      const { data: assignedRows, error: assignReadErr } = await db
        .from('teacher_sections')
        .select('id')
        .eq('user_id', id);
      if (assignReadErr) throw mapArchiveSchemaError(assignReadErr);

      const assignedIds = (assignedRows || []).map((row) => row.id).filter(Boolean);
      if (assignedIds.length) {
        const { error: unassignErr } = await db
          .from('teacher_sections')
          .update({ user_id: null })
          .in('id', assignedIds);
        if (unassignErr) throw mapArchiveSchemaError(unassignErr);
      }

      const restoreTeacherAssignments = async () => {
        if (!assignedIds.length) return;
        try {
          await db.from('teacher_sections').update({ user_id: id }).in('id', assignedIds);
        } catch (_restoreErr) {}
      };

      try {
        let archivedViaRpc = false;
        if (typeof db.rpc === 'function') {
          const { error: rpcErr } = await db.rpc('archive_teacher_tx', {
            p_id: Number(id),
            p_archived_by: archivePatch.archived_by,
          });
          if (!rpcErr) {
            archivedViaRpc = true;
          } else if (rpcErr.code === 'P0002') {
            await restoreTeacherAssignments();
            return res.status(404).json({ error: 'Teacher account not found.' });
          } else if (rpcErr.code === '42501') {
            await restoreTeacherAssignments();
            return res.status(403).json({ error: 'Administrator accounts cannot be archived.' });
          } else if (rpcErr.code !== 'PGRST202' && !(rpcErr.code === '22P02' && /user_role/i.test(String(rpcErr.message || '')))) {
            throw mapArchiveSchemaError(rpcErr);
          }
        }

        if (!archivedViaRpc) {
          const archivedUser = { ...targetUser, ...archivePatch, is_active: false };
          await insertArchivedUserWithSchemaFallback(db, archivedUser);
          const { error: uDelErr } = await db.from('users').delete().eq('id', id);
          if (uDelErr) {
            try { await db.from('archived_users').delete().eq('id', id); } catch (_e) {}
            throw mapArchiveSchemaError(uDelErr);
          }
        }
      } catch (archiveErr) {
        await restoreTeacherAssignments();
        throw archiveErr;
      }

      const teacherName = targetUser.full_name || targetUser.email || `ID #${id}`;
      const teacherUsername = targetUser.username ? ` (${targetUser.username})` : '';

      await supabaseService.createLog({
        user_id: req.user ? req.user.id : null,
        user_label: req.user ? (req.user.full_name || req.user.username || 'System Administrator') : 'System Administrator',
        role: req.user ? (req.user.role || 'Administrator') : 'Administrator',
        action: 'ARCHIVE_TEACHER',
        category: 'Account Creation and Modification',
        details: `Moved teacher account to Archive: ${teacherName}${teacherUsername}.`,
        result: 'Success',
        ip_address: req.ip,
      });

      return res.json({ ok: true, archived: true, message: 'Teacher account moved to Archive.' });
    } catch (err) {
      next(err);
    }
  },
};

module.exports = userController;
