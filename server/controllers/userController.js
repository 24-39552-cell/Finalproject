/**
 * server/controllers/userController.js
 * Teacher and Admin account management controller.
 */
const { supabase } = require('../config/supabase');
const supabaseService = require('../services/supabaseService');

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
      const { role } = req.query;
      const users = await supabaseService.getAllUsers(role);
      // Remove sensitive password hashes from response
      const sanitized = users.map((u) => {
        const { password_hash, ...rest } = u;
        return rest;
      });
      return res.json(sanitized);
    } catch (err) {
      next(err);
    }
  },

  async create(req, res, next) {
    try {
      const { username, email, full_name, role, password, section_id, subject_name } = req.body;

      if (!email || !full_name) {
        return res.status(400).json({ error: 'Email and full name are required.' });
      }

      const emailValidation = validateEmailFormat(email);
      if (!emailValidation.valid) {
        return res.status(400).json({ error: emailValidation.error });
      }
      const cleanEmail = emailValidation.email;
      const cleanUsername = username ? String(username).trim() : null;
      const cleanFullName = String(full_name).trim();

      // Check for duplicate email in users table
      const { data: existingUser, error: checkError } = await supabase
        .from('users')
        .select('id, email')
        .ilike('email', cleanEmail)
        .limit(1);

      if (checkError) {
        console.warn('[User Check Warning]', checkError.message);
      } else if (existingUser && existingUser.length > 0) {
        return res.status(409).json({
          error: `An account with this email address already exists (${cleanEmail}). Please use a different email.`
        });
      }

      const assignedRole = role === 'Administrator' ? 'Administrator' : 'Teacher';
      const tempPass = password || 'Teacher#1234';

      // 1. Create in Supabase Auth
      let authUserId = null;
      try {
        const { data: authData } = await supabase.auth.signUp({
          email: cleanEmail,
          password: tempPass,
        });
        if (authData && authData.user) {
          authUserId = authData.user.id;
        }
      } catch (authErr) {
        console.warn('[User Auth Warning]', authErr.message);
      }

      // 2. Insert into users table
      const insertPayload = {
        email: cleanEmail,
        full_name: cleanFullName,
        role: assignedRole,
        password_hash: tempPass,
        is_active: true,
      };
      if (cleanUsername) {
        insertPayload.username = cleanUsername;
      }
      const { data: newUser, error: dbError } = await supabase
        .from('users')
        .insert([insertPayload])
        .select()
        .single();

      if (dbError) throw dbError;

      // 3. If section assignment provided, link teacher_sections
      if (newUser && section_id) {
        await supabase
          .from('teacher_sections')
          .insert([{
            user_id: newUser.id,
            section_id: parseInt(section_id, 10),
            subject_name: subject_name || 'General',
            is_active: true,
          }]);
      }

      await supabaseService.createLog({
        user_id: req.user ? req.user.id : null,
        user_name: req.user ? req.user.full_name : 'Admin',
        role: req.user ? req.user.role : 'Administrator',
        action: 'Create User',
        category: 'Staff',
        details: `Created ${assignedRole} account: ${newUser.full_name} (${newUser.username} - ${newUser.email}).`,
        ip_address: req.ip,
      });

      const { password_hash, ...sanitized } = newUser;
      return res.status(201).json({ ok: true, data: sanitized });
    } catch (err) {
      next(err);
    }
  },

  async update(req, res, next) {
    try {
      const id = req.params.id || req.body.id;
      const { full_name, email, is_active } = req.body;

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

      const { data, error } = await supabase
        .from('users')
        .update({
          ...(full_name && { full_name: String(full_name).trim() }),
          ...(cleanEmail && { email: cleanEmail }),
          ...(is_active !== undefined && { is_active: Boolean(is_active) }),
        })
        .eq('id', id)
        .select()
        .single();

      if (error) throw error;

      const { password_hash, ...sanitized } = data;
      return res.json({ ok: true, data: sanitized });
    } catch (err) {
      next(err);
    }
  },

  async delete(req, res, next) {
    try {
      const id = req.params.id;
      // Also deactivate/delete assignments
      await supabase.from('teacher_sections').delete().eq('user_id', id);
      const { error } = await supabase.from('users').delete().eq('id', id);
      if (error) throw error;

      return res.json({ ok: true, message: 'User deleted.' });
    } catch (err) {
      next(err);
    }
  },
};

module.exports = userController;
