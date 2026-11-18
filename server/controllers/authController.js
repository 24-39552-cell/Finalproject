/**
 * server/controllers/authController.js
 * User authentication and session verification using Express + Supabase.
 */
const { supabase } = require('../config/supabase');
const supabaseService = require('../services/supabaseService');

const authController = {
  /**
   * User login handler (supports username or email)
   */
  async login(req, res, next) {
    try {
      const { username, password, email } = req.body;
      const identifier = (email || username || '').trim();

      if (!identifier || !password) {
        return res.status(400).json({ error: 'Email and password are required.' });
      }

      // Check if logging in as Administrator
      if (identifier.toLowerCase() === 'admin' || identifier.toLowerCase() === 'admin@school.edu.ph') {
        if (password === 'Admin#1234') {
          // Log success
          await supabaseService.createLog({
            user_name: 'System Administrator',
            role: 'Administrator',
            action: 'Sign in',
            category: 'Authentication',
            details: 'Administrator signed in successfully.',
            ip_address: req.ip,
          });

          return res.json({
            ok: true,
            role: 'Administrator',
            full_name: 'System Administrator',
            user_id: 1,
            token: 'admin_session_' + Date.now(),
          });
        }
      }

      // Query database user
      const user = await supabaseService.getUserByUsernameOrEmail(identifier);
      if (!user) {
        return res.status(401).json({ error: 'Invalid email or password.' });
      }

      if (user.is_active === false || user.is_active === 0) {
        return res.status(403).json({ error: 'Your account has been deactivated. Please contact the administrator.' });
      }

      // Authenticate via Supabase Auth or direct password check
      let authenticated = false;
      let sessionToken = null;

      if (user.email) {
        const { data: authData, error: authError } = await supabase.auth.signInWithPassword({
          email: user.email,
          password: password,
        });

        if (!authError && authData && authData.session) {
          authenticated = true;
          sessionToken = authData.session.access_token;
        }
      }

      // Fallback password comparison if not using Supabase Auth password
      if (!authenticated && user.password_hash === password) {
        authenticated = true;
        sessionToken = 'token_' + Math.random().toString(36).slice(2) + Date.now();
      }

      if (!authenticated) {
        return res.status(401).json({ error: 'Invalid email or password.' });
      }

      // Log activity
      await supabaseService.createLog({
        user_id: user.id,
        user_name: user.full_name || user.email,
        role: user.role,
        action: 'Sign in',
        category: 'Authentication',
        details: `${user.role} ${user.full_name || user.email} signed in successfully.`,
        ip_address: req.ip,
      });

      return res.json({
        ok: true,
        user_id: user.id,
        email: user.email,
        full_name: user.full_name,
        role: user.role,
        token: sessionToken,
      });
    } catch (err) {
      next(err);
    }
  },

  /**
   * Get current authenticated user profile
   */
  async me(req, res, next) {
    try {
      if (!req.user) {
        return res.status(401).json({ error: 'Not authenticated' });
      }
      return res.json({ ok: true, user: req.user });
    } catch (err) {
      next(err);
    }
  },

  /**
   * Logout handler
   */
  async logout(req, res, next) {
    try {
      if (req.user) {
        await supabaseService.createLog({
          user_id: req.user.id || null,
          user_name: req.user.full_name || req.user.username || 'User',
          role: req.user.role || 'User',
          action: 'Sign out',
          category: 'Authentication',
          details: 'User logged out.',
          ip_address: req.ip,
        });
      }
      return res.json({ ok: true, message: 'Logged out successfully.' });
    } catch (err) {
      next(err);
    }
  },

  /**
   * Password reset request
   */
  async forgotPassword(req, res, next) {
    try {
      const { email } = req.body;
      if (!email) {
        return res.status(400).json({ error: 'Email address is required.' });
      }

      const user = await supabaseService.getUserByUsernameOrEmail(email);
      if (!user) {
        return res.status(404).json({ error: 'No staff account found with this email.' });
      }

      const { error } = await supabase.auth.resetPasswordForEmail(user.email || email);
      if (error) {
        return res.status(400).json({ error: error.message });
      }

      return res.json({ ok: true, message: `Password reset email sent to ${email}.` });
    } catch (err) {
      next(err);
    }
  },
};

module.exports = authController;
