/**
/**
 * server/services/mfaService.js
 * Multi-Factor Authentication (MFA) service with Email OTP verification.
 * 
 * Features:
 * - Cryptographically secure 6-digit OTP generation (crypto.randomInt)
 * - SHA-256 hashed storage (single-use, never stored in plain text)
 * - Strict 5-minute expiration
 * - 60-second resend cooldown
 * - 5 incorrect attempts limit before session invalidation
 * - Required OTP email delivery through Resend SMTP
 */
const crypto = require('crypto');
const path = require('path');
const dotenv = require('dotenv');

// Reload environment variables if updated
try {
  dotenv.config({ path: path.join(__dirname, '../../.env'), override: false });
} catch (_e) {}

let nodemailer = null;
try {
  nodemailer = require('nodemailer');
} catch (_err) {
  console.warn('[MFA] Nodemailer not found; administrator OTP delivery is unavailable.');
}

// In-memory thread-safe store for active MFA sessions
// Key: mfa_ticket (hex string) -> session details
const mfaSessions = new Map();

const OTP_EXPIRATION_MS = 5 * 60 * 1000; // 5 minutes
const RESEND_COOLDOWN_MS = 60 * 1000;    // 60 seconds
const MAX_OTP_ATTEMPTS = 5;

// Periodically clean up expired sessions (every 2 minutes)
setInterval(() => {
  const now = Date.now();
  for (const [ticket, session] of mfaSessions.entries()) {
    if (session.expires_at < now || session.used) {
      mfaSessions.delete(ticket);
    }
  }
}, 2 * 60 * 1000).unref();

const PLACEHOLDER_KEYS = new Set([
  '39001dae-ce3a-41e0-841e-7e9994e2fea1',
  're_your_resend_api_key',
  'your_16_char_app_password',
]);

function isUsableSecret(value) {
  const trimmed = String(value || '').trim();
  return Boolean(trimmed && !PLACEHOLDER_KEYS.has(trimmed));
}

/**
 * Resolves and validates SMTP settings for Resend SMTP or Gmail / standard SMTP.
 */
function getSmtpOptions(env = process.env) {
  const apiKey = String(env.RESEND_API_KEY || '').trim();
  const smtpHost = String(env.SMTP_HOST || '').trim().toLowerCase();
  const smtpUser = String(env.SMTP_USER || '').trim();
  const smtpPassword = String(env.SMTP_PASS || '').trim();
  const port = Number.parseInt(env.SMTP_PORT || '465', 10);

  if (![465, 587].includes(port)) {
    throw new Error('SMTP_PORT must be 465 (SSL/TLS) or 587 (STARTTLS).');
  }

  const usableApiKey = isUsableSecret(apiKey) ? apiKey : null;
  const isResendHost = smtpHost === 'smtp.resend.com' || (!smtpHost && usableApiKey);

  if (isResendHost) {
    const resendPass = usableApiKey || (smtpUser.toLowerCase() === 'resend' && isUsableSecret(smtpPassword) ? smtpPassword : null);
    if (!resendPass) {
      throw new Error('Resend SMTP is selected but RESEND_API_KEY / SMTP_PASS is missing or still a placeholder.');
    }
    return {
      provider: 'resend',
      host: 'smtp.resend.com',
      port,
      secure: port === 465,
      ...(port === 587 ? { requireTLS: true } : {}),
      auth: { user: 'resend', pass: resendPass },
    };
  }

  if (smtpHost) {
    if (!smtpUser || !isUsableSecret(smtpPassword)) {
      throw new Error(`SMTP_HOST (${smtpHost}) is set, but SMTP_USER or SMTP_PASS is missing or invalid.`);
    }
    return {
      provider: smtpHost === 'smtp.gmail.com' ? 'gmail' : 'custom',
      host: smtpHost,
      port,
      secure: port === 465,
      ...(port === 587 ? { requireTLS: true } : {}),
      auth: { user: smtpUser, pass: smtpPassword },
    };
  }

  throw new Error('SMTP is not configured. Set Gmail SMTP (SMTP_HOST=smtp.gmail.com, SMTP_USER, SMTP_PASS) or Resend SMTP (RESEND_API_KEY, verified SMTP_FROM).');
}

function resolveSenderAddress(env = process.env, smtpOptions = null) {
  const configuredFrom = String(env.SMTP_FROM || '').trim();
  const smtpUser = String(env.SMTP_USER || '').trim();
  const opts = smtpOptions || getSmtpOptions(env);

  if (opts.provider === 'gmail') {
    return configuredFrom || `"BINHS Attendance Portal" <${smtpUser}>`;
  }
  if (opts.provider === 'resend') {
    if (!configuredFrom || /onboarding@resend\.dev/i.test(configuredFrom)) {
      throw new Error('Resend requires a verified domain sender in SMTP_FROM (onboarding@resend.dev only delivers to your own Resend account email).');
    }
    return configuredFrom;
  }
  if (!configuredFrom && !smtpUser) {
    throw new Error('SMTP_FROM is required for email delivery.');
  }
  return configuredFrom || smtpUser;
}

function getTransporter() {
  if (!nodemailer) {
    throw new Error('Nodemailer is unavailable; email delivery cannot proceed.');
  }
  const { provider: _provider, ...transportOpts } = getSmtpOptions();
  return nodemailer.createTransport(transportOpts);
}

/**
 * Masks an email address for safe display (e.g. j***n@gmail.com)
 */
function maskEmail(email) {
  if (!email || typeof email !== 'string' || !email.includes('@')) {
    return 'your registered email';
  }
  const [local, domain] = email.trim().toLowerCase().split('@');
  if (local.length <= 2) {
    return `${local[0]}*@${domain}`;
  }
  return `${local[0]}${'*'.repeat(Math.min(local.length - 2, 5))}${local[local.length - 1]}@${domain}`;
}

/**
 * Sends the generated OTP through Resend SMTP.
 */
async function sendOtpEmail(targetEmail, otpCode, role, fullName) {
  const smtpOptions = getSmtpOptions();
  const sender = resolveSenderAddress(process.env, smtpOptions);
  const transporter = getTransporter();
  const mailOptions = {
    from: sender,
    to: targetEmail,
    subject: `[${otpCode}] Your BINHS Attendance Portal Verification Code`,
    text: `Hello ${fullName || role},\n\nYour 6-digit verification code is: ${otpCode}\n\nThis code will expire in 5 minutes.\nIf you did not attempt to sign in, please contact the administrator immediately.\n\nBulacnin Integrated National High School`,
    html: `
          <!DOCTYPE html>
          <html>
          <head>
            <meta charset="utf-8">
            <style>
              body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #f8fafc; margin: 0; padding: 24px; color: #1e293b; }
              .card { max-width: 500px; margin: 0 auto; background: #ffffff; border-radius: 16px; border: 1px solid #e2e8f0; overflow: hidden; box-shadow: 0 4px 16px rgba(0,0,0,0.06); }
              .header { background: #0a5c36; color: #ffffff; padding: 24px; text-align: center; }
              .header h1 { margin: 0; font-size: 1.25rem; letter-spacing: 0.05em; font-weight: 800; }
              .header p { margin: 4px 0 0; font-size: 0.8rem; opacity: 0.9; }
              .content { padding: 32px 24px; text-align: center; }
              .greeting { font-size: 1rem; color: #334155; margin-bottom: 12px; }
              .instruction { font-size: 0.9rem; color: #64748b; margin-bottom: 24px; line-height: 1.5; }
              .otp-box { display: inline-block; background: #f0fdf4; border: 2px dashed #16a34a; border-radius: 12px; padding: 16px 32px; letter-spacing: 0.35em; font-size: 2rem; font-weight: 800; color: #0a5c36; margin: 8px 0 24px; font-family: monospace; }
              .warning { font-size: 0.8rem; color: #dc2626; background: #fef2f2; border-radius: 8px; padding: 10px 14px; margin-bottom: 24px; text-align: left; }
              .footer { background: #f8fafc; padding: 16px; font-size: 0.75rem; color: #94a3b8; text-align: center; border-top: 1px solid #f1f5f9; }
            </style>
          </head>
          <body>
            <div class="card">
              <div class="header">
                <h1>BULACNIN INTEGRATED NATIONAL HIGH SCHOOL</h1>
                <p>Attendance Portal — Multi-Factor Authentication</p>
              </div>
              <div class="content">
                <div class="greeting">Hello, <strong>${fullName || role}</strong></div>
                <div class="instruction">Use the 6-digit verification code below to complete your sign-in to the Attendance Monitoring System:</div>
                <div class="otp-box">${otpCode}</div>
                <div class="warning">
                  &#9888; <strong>Security Notice:</strong> This code is valid for <strong>5 minutes</strong> only and can only be used once. Never share this code with anyone.
                </div>
              </div>
              <div class="footer">
                &copy; ${new Date().getFullYear()} Bulacnin Integrated National High School. All rights reserved.
              </div>
            </div>
          </body>
          </html>
        `
  };

  await transporter.sendMail(mailOptions);
  console.log(`[MFA] Sent administrator OTP via Resend SMTP to ${targetEmail}`);
  return { success: true };
}

const mfaService = {
  /**
   * Initiates an MFA session for an authenticated user.
   */
  async createMfaSession(params) {
    const { user, role, email, fullName, clientIp } = params;
    if (role !== 'Administrator' || !user || user.role !== 'Administrator') {
      throw new Error('OTP verification is restricted to administrator accounts.');
    }
    const cleanEmail = String(email || '').trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      throw new Error('An administrator email address is required for OTP verification.');
    }

    // Generate random 6-digit numeric OTP
    const otpCode = String(crypto.randomInt(100000, 1000000));
    const otpHash = crypto.createHash('sha256').update(otpCode).digest('hex');

    // Generate secure random ticket
    const mfaTicket = crypto.randomBytes(32).toString('hex');

    const sessionData = {
      mfaTicket,
      user,
      role,
      email: cleanEmail,
      fullName: fullName || user.full_name || 'Staff Member',
      otp_hash: otpHash,
      created_at: Date.now(),
      expires_at: 0,
      resend_available_at: 0,
      attempts: 0,
      used: false,
      resend_in_progress: false,
      clientIp,
      emailSender: params.emailSender || sendOtpEmail
    };

    await sessionData.emailSender(cleanEmail, otpCode, role, sessionData.fullName);
    const deliveredAt = Date.now();
    sessionData.expires_at = deliveredAt + OTP_EXPIRATION_MS;
    sessionData.resend_available_at = deliveredAt + RESEND_COOLDOWN_MS;
    mfaSessions.set(mfaTicket, sessionData);

    return {
      mfa_required: true,
      requiresOtp: true,
      mfa_ticket: mfaTicket,
      email: cleanEmail,
      masked_email: maskEmail(cleanEmail),
      emailMasked: maskEmail(cleanEmail),
      role,
      full_name: sessionData.fullName,
      expires_at: sessionData.expires_at,
      expires_in: 300,
      cooldown_remaining: 60
    };
  },

  /**
   * Resends a fresh OTP code for an active MFA session.
   */
  async resendOtp(mfaTicket, clientIp) {
    if (!mfaTicket || typeof mfaTicket !== 'string') {
      return { ok: false, error: 'A valid verification session ticket is required.' };
    }

    const session = mfaSessions.get(mfaTicket);
    if (!session || session.used) {
      return { ok: false, error: 'Your verification session has expired. Please sign in again.', expired: true };
    }
    if (session.role !== 'Administrator') {
      mfaSessions.delete(mfaTicket);
      return { ok: false, error: 'OTP verification is restricted to administrator accounts.' };
    }
    if (session.resend_in_progress) {
      return {
        ok: false,
        cooldown: true,
        remainingSeconds: 60,
        error: 'A new verification code is already being sent. Please wait a moment.'
      };
    }

    const now = Date.now();
    if (now < session.resend_available_at) {
      const waitSeconds = Math.ceil((session.resend_available_at - now) / 1000);
      return {
        ok: false,
        cooldown: true,
        remainingSeconds: waitSeconds,
        error: `Please wait ${waitSeconds} second${waitSeconds === 1 ? '' : 's'} before requesting a new code.`
      };
    }

    // Generate new 6-digit OTP
    const newOtp = String(crypto.randomInt(100000, 1000000));
    const newHash = crypto.createHash('sha256').update(newOtp).digest('hex');
    const previousResendAvailableAt = session.resend_available_at;
    session.resend_in_progress = true;

    try {
      await session.emailSender(session.email, newOtp, session.role, session.fullName);
    } catch (error) {
      if (mfaSessions.get(mfaTicket) === session && !session.used) {
        session.resend_in_progress = false;
        session.resend_available_at = previousResendAvailableAt;
      }
      throw error;
    }

    if (mfaSessions.get(mfaTicket) !== session || session.used) {
      return { ok: false, error: 'Your verification session has expired. Please sign in again.', expired: true };
    }

    const deliveredAt = Date.now();
    session.otp_hash = newHash;
    session.expires_at = deliveredAt + OTP_EXPIRATION_MS;
    session.resend_available_at = deliveredAt + RESEND_COOLDOWN_MS;
    session.resend_in_progress = false;
    session.attempts = 0;
    session.clientIp = clientIp || session.clientIp;
    mfaSessions.set(mfaTicket, session);

    return {
      ok: true,
      message: `A new 6-digit verification code has been sent to ${maskEmail(session.email)}.`,
      expires_at: session.expires_at,
      expires_in: 300,
      cooldown_remaining: 60
    };
  },

  /**
   * Verifies the 6-digit OTP code against the session.
   */
  async verifyOtp(mfaTicket, enteredOtp) {
    if (!mfaTicket || typeof mfaTicket !== 'string') {
      return { ok: false, error: 'A valid verification session ticket is required.' };
    }

    const session = mfaSessions.get(mfaTicket);
    if (!session || session.used) {
      return { ok: false, error: 'Your verification session has expired. Please sign in again.', expired: true };
    }
    if (session.role !== 'Administrator') {
      mfaSessions.delete(mfaTicket);
      return { ok: false, error: 'OTP verification is restricted to administrator accounts.' };
    }

    const now = Date.now();
    if (now > session.expires_at) {
      mfaSessions.delete(mfaTicket);
      return { ok: false, error: 'Your verification code has expired. Please request a new code or sign in again.', expired: true };
    }

    if (session.attempts >= MAX_OTP_ATTEMPTS) {
      mfaSessions.delete(mfaTicket);
      return {
        ok: false,
        locked: true,
        error: 'Maximum verification attempts exceeded (5 attempts). For your security, please sign in again.'
      };
    }

    const cleanOtp = String(enteredOtp || '').trim().replace(/\s+/g, '');
    if (!/^\d{6}$/.test(cleanOtp)) {
      session.attempts += 1;
      const remaining = Math.max(0, MAX_OTP_ATTEMPTS - session.attempts);
      return {
        ok: false,
        error: `Please enter a valid 6-digit numeric code. (${remaining} attempt${remaining === 1 ? '' : 's'} remaining)`,
        remainingAttempts: remaining,
        attempts: session.attempts
      };
    }

    const enteredHash = crypto.createHash('sha256').update(cleanOtp).digest('hex');
    const enteredHashBuffer = Buffer.from(enteredHash, 'hex');
    const expectedHashBuffer = Buffer.from(session.otp_hash, 'hex');
    const isMatch = enteredHashBuffer.length === expectedHashBuffer.length &&
      crypto.timingSafeEqual(enteredHashBuffer, expectedHashBuffer);

    if (!isMatch) {
      session.attempts += 1;
      const remaining = Math.max(0, MAX_OTP_ATTEMPTS - session.attempts);

      if (session.attempts >= MAX_OTP_ATTEMPTS) {
        mfaSessions.delete(mfaTicket);
        return {
          ok: false,
          locked: true,
          error: 'Maximum verification attempts exceeded (5 attempts). For your security, please sign in again.',
          remainingAttempts: 0,
          attempts: session.attempts
        };
      }

      return {
        ok: false,
        error: `Incorrect verification code. Please check your email and try again. (${remaining} attempt${remaining === 1 ? '' : 's'} remaining)`,
        remainingAttempts: remaining,
        attempts: session.attempts
      };
    }

    // Success! Single-use: mark as used and remove
    session.used = true;
    mfaSessions.delete(mfaTicket);

    return {
      ok: true,
      user: session.user,
      role: session.role,
      email: session.email,
      fullName: session.fullName
    };
  },

  /**
   * Helper to inspect active session without consuming OTP (for UI status checks)
   */
  getSessionStatus(mfaTicket) {
    if (!mfaTicket) return null;
    const session = mfaSessions.get(mfaTicket);
    if (!session || session.used || Date.now() > session.expires_at) return null;
    const now = Date.now();
    return {
      email: session.email,
      masked_email: maskEmail(session.email),
      role: session.role,
      full_name: session.fullName,
      expires_in: Math.max(0, Math.ceil((session.expires_at - now) / 1000)),
      cooldown_remaining: Math.max(0, Math.ceil((session.resend_available_at - now) / 1000)),
      remainingAttempts: Math.max(0, MAX_OTP_ATTEMPTS - session.attempts)
    };
  },

  async sendPasswordResetEmail({ to, fullName, resetLink }) {
    const smtpOptions = getSmtpOptions();
    const fromAddress = resolveSenderAddress(process.env, smtpOptions);
    const transporter = getTransporter();
    const recipientName = fullName || 'Staff Member';
    const safeLink = String(resetLink || '');

    return transporter.sendMail({
      from: fromAddress,
      to,
      subject: 'Password Reset Request — BINHS Attendance Portal',
      text: [
        `Hello ${recipientName},`,
        '',
        'We received a request to reset your password for the BINHS Attendance Monitoring System.',
        'Open the link below to set a new password:',
        safeLink,
        '',
        'If you did not request this, you can safely ignore this email.'
      ].join('\n'),
      html: `
        <div style="font-family: 'Segoe UI', Arial, sans-serif; max-width: 520px; margin: 0 auto; padding: 24px; border: 1px solid #e2e8f0; border-radius: 12px; background: #ffffff;">
          <h2 style="margin: 0 0 12px; color: #14532d; font-size: 20px;">Password Reset Request</h2>
          <p style="margin: 0 0 16px; color: #334155; font-size: 14px; line-height: 1.6;">
            Hello <strong>${String(recipientName).replace(/[<>&"]/g, '')}</strong>,
          </p>
          <p style="margin: 0 0 20px; color: #334155; font-size: 14px; line-height: 1.6;">
            Click the button below to reset your password for the BINHS Attendance Monitoring System.
          </p>
          <p style="margin: 0 0 20px;">
            <a href="${safeLink.replace(/"/g, '&quot;')}" style="display: inline-block; padding: 12px 22px; background: #166534; color: #ffffff; text-decoration: none; border-radius: 8px; font-weight: 600; font-size: 14px;">Reset Password</a>
          </p>
          <p style="margin: 0; color: #64748b; font-size: 12px; line-height: 1.5;">
            If you did not request a password reset, you can safely ignore this email.
          </p>
        </div>
      `,
    });
  },

  validateSmtpConfig(env = process.env) {
    const opts = getSmtpOptions(env);
    const from = resolveSenderAddress(env, opts);
    return { ok: true, provider: opts.provider, host: opts.host, port: opts.port, from };
  },

  _getResendSmtpOptions(env) {
    return getSmtpOptions(env);
  },

};

module.exports = mfaService;

