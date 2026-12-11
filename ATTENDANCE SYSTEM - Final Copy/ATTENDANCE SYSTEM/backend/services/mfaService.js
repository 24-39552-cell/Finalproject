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
 * - OTP email delivery through the configured provider
 */
const crypto = require('crypto');
const authStateService = require('./authStateService');
const emailService = require('./emailService');

const OTP_EXPIRATION_MS = 5 * 60 * 1000; // 5 minutes
const RESEND_COOLDOWN_MS = 60 * 1000;    // 60 seconds
const MAX_OTP_ATTEMPTS = 5;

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

function escapeHtml(value) {
  return String(value || '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character]);
}

function buildOtpEmailHtml(otpCode, role, fullName) {
  const recipientName = escapeHtml(fullName || role || 'Staff Member');
  const safeOtpCode = escapeHtml(otpCode);
  const year = new Date().getFullYear();

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>BINHS Attendance Portal Verification Code</title>
  </head>
  <body style="margin:0;padding:24px 12px;background-color:#f4f7f6;font-family:Arial,Helvetica,sans-serif;color:#334155;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border-collapse:collapse;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:560px;border:1px solid #dce5e1;border-radius:12px;overflow:hidden;background-color:#ffffff;">
            <tr>
              <td align="center" style="padding:24px 28px;background-color:#075c3b;color:#ffffff;">
                <div style="font-size:20px;line-height:1.35;font-weight:700;letter-spacing:0.5px;">BULACNIN INTEGRATED NATIONAL HIGH SCHOOL</div>
                <div style="margin-top:7px;font-size:13px;line-height:1.5;color:#e3f2eb;">Attendance Portal &mdash; Multi-Factor Authentication</div>
              </td>
            </tr>
            <tr>
              <td style="padding:30px 28px 34px;text-align:center;">
                <p style="margin:0 0 12px;font-size:16px;line-height:1.5;">Hello, <strong>${recipientName}</strong></p>
                <p style="margin:0 auto 24px;max-width:440px;font-size:14px;line-height:1.6;color:#64748b;">Use the 6-digit verification code below to complete your sign-in to the Attendance Monitoring System.</p>
                <div style="display:inline-block;padding:17px 26px;border:2px dashed #16a34a;border-radius:10px;background-color:#f0fdf4;color:#075c3b;font-size:27px;font-weight:700;letter-spacing:9px;white-space:nowrap;">${safeOtpCode}</div>
                <div style="margin-top:22px;padding:12px 14px;border-radius:8px;background-color:#fff1f2;color:#b91c1c;text-align:left;font-size:12px;line-height:1.6;">
                  <strong>Security notice:</strong> This code is valid for 5 minutes and can only be used once. Never share it with anyone.
                </div>
              </td>
            </tr>
            <tr>
              <td align="center" style="padding:17px 20px;background-color:#f8fafc;color:#94a3b8;font-size:11px;line-height:1.5;">
                &copy; ${year} Bulacnin Integrated National High School. All rights reserved.
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

/**
 * Sends the generated OTP through the configured mail provider.
 */
async function sendOtpEmail(targetEmail, otpCode, role, fullName) {
  await emailService.sendEmail({
    to: targetEmail,
    subject: 'Your BINHS Attendance Portal Verification Code',
    text: `Hello ${fullName || role},\n\nYour 6-digit verification code is: ${otpCode}\n\nThis code expires in 5 minutes and can only be used once. If you did not attempt to sign in, please contact the administrator.`,
    html: buildOtpEmailHtml(otpCode, role, fullName),
  });
  return { success: true };
}

const mfaService = {
  /**
   * Starts email verification after the password has been accepted.
   */
  async createMfaSession(params) {
    const { user, role, email, fullName } = params;
    if (!['Administrator', 'Teacher'].includes(role) || !user || user.role !== role) {
      throw new Error('OTP verification requires an authenticated staff account.');
    }
    if (role === 'Teacher' && !user.id) {
      throw new Error('A teacher account ID is required for OTP verification.');
    }
    const cleanEmail = String(email || '').trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      throw new Error('A registered email address is required for OTP verification.');
    }

    const otpCode = String(crypto.randomInt(100000, 1000000));
    const otpHash = crypto.createHash('sha256').update(otpCode).digest('hex');
    const mfaTicket = crypto.randomBytes(32).toString('hex');
    const createdAt = Date.now();
    const sessionPayload = {
      user_id: user.id == null ? null : user.id,
      email: cleanEmail,
      full_name: fullName || user.full_name || 'Staff Member',
      role,
      auth_access_token: role === 'Administrator'
        ? null
        : params.auth_access_token || user.auth_access_token || null,
      auth_refresh_token: role === 'Administrator'
        ? null
        : params.auth_refresh_token || user.auth_refresh_token || null,
      assignments: user.assignments || [],
      section_name: user.section_name || null,
      section_id: user.section_id || null,
      subject_name: user.subject_name || null,
      assignment_id: user.assignment_id || null,
    };

    await authStateService.insertMfaTicket(mfaTicket, {
      user_id: sessionPayload.user_id,
      role,
      email: cleanEmail,
      full_name: sessionPayload.full_name,
      otp_hash: otpHash,
      session_payload: sessionPayload,
      created_at: new Date(createdAt).toISOString(),
      expires_at: new Date(createdAt + OTP_EXPIRATION_MS).toISOString(),
      ticket_expires_at: new Date(createdAt + 15 * 60 * 1000).toISOString(),
      resend_available_at: new Date(createdAt + RESEND_COOLDOWN_MS).toISOString(),
    });
    try {
      await (params.emailSender || sendOtpEmail)(
        cleanEmail,
        otpCode,
        role,
        sessionPayload.full_name
      );
    } catch (error) {
      await authStateService.invalidateMfaTicket(mfaTicket);
      throw error;
    }

    return {
      mfa_required: true,
      requiresOtp: true,
      mfa_ticket: mfaTicket,
      masked_email: maskEmail(cleanEmail),
      role,
      full_name: sessionPayload.full_name,
      expires_at: createdAt + OTP_EXPIRATION_MS,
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

    const session = await authStateService.getMfaTicket(mfaTicket);
    if (!session || session.used_at) {
      return { ok: false, error: 'Your verification session has expired. Please sign in again.', expired: true };
    }
    if (Date.parse(session.ticket_expires_at) <= Date.now()) {
      return { ok: false, error: 'Your verification session has expired. Please sign in again.', expired: true };
    }
    if (Number(session.attempts) >= MAX_OTP_ATTEMPTS) {
      return { ok: false, locked: true, error: 'Maximum verification attempts exceeded. Please sign in again.' };
    }

    const reservation = await authStateService.reserveMfaResend(mfaTicket);
    if (!reservation || reservation.status === 'invalid') {
      return { ok: false, error: 'Your verification session has expired. Please sign in again.', expired: true };
    }
    if (reservation.status === 'expired') {
      return { ok: false, error: 'Your verification session has expired. Please sign in again.', expired: true };
    }
    if (reservation.status === 'locked') {
      return { ok: false, locked: true, error: 'Maximum verification attempts exceeded. Please sign in again.' };
    }
    if (reservation.status === 'cooldown') {
      return {
        ok: false,
        cooldown: true,
        remainingSeconds: reservation.remaining_seconds || 60,
        error: `Please wait ${reservation.remaining_seconds || 60} seconds before requesting a new code.`
      };
    }

    const newOtp = String(crypto.randomInt(100000, 1000000));
    const newHash = crypto.createHash('sha256').update(newOtp).digest('hex');
    const previousResendAvailableAt = reservation.previous_resend_available_at;
    try {
      await sendOtpEmail(session.email, newOtp, session.role, session.full_name);
    } catch (error) {
      await authStateService.releaseMfaResend(mfaTicket, previousResendAvailableAt);
      throw error;
    }

    const completed = await authStateService.completeMfaResend(mfaTicket, newHash);
    if (!completed) {
      return { ok: false, error: 'Your verification session has expired. Please sign in again.', expired: true };
    }

    return {
      ok: true,
      message: `A new 6-digit verification code has been sent to ${maskEmail(session.email)}.`,
      expires_at: Date.now() + OTP_EXPIRATION_MS,
      expires_in: 300,
      cooldown_remaining: 60
    };
  },

  /**
   * Verifies the 6-digit OTP code against the session.
   */
  async verifyOtp(mfaTicket, enteredOtp, retryCount = 0) {
    if (!mfaTicket || typeof mfaTicket !== 'string') {
      return { ok: false, error: 'A valid verification session ticket is required.' };
    }

    const session = await authStateService.getMfaTicket(mfaTicket);
    if (!session || session.used_at) {
      return { ok: false, error: 'Your verification session has expired. Please sign in again.', expired: true };
    }
    if (Date.parse(session.ticket_expires_at) <= Date.now()) {
      return { ok: false, error: 'Your verification session has expired. Please sign in again.', expired: true };
    }

    if (Date.parse(session.expires_at) <= Date.now()) {
      return { ok: false, error: 'Your verification code has expired. Please request a new code or sign in again.', expired: true };
    }

    if (session.attempts >= MAX_OTP_ATTEMPTS) {
      return {
        ok: false,
        locked: true,
        error: 'Maximum verification attempts exceeded (5 attempts). For your security, please sign in again.'
      };
    }

    const cleanOtp = String(enteredOtp || '').trim().replace(/\s+/g, '');
    const enteredHash = crypto.createHash('sha256').update(cleanOtp).digest('hex');
    const enteredHashBuffer = Buffer.from(enteredHash, 'hex');
    const expectedHashBuffer = Buffer.from(session.otp_hash, 'hex');
    const isMatch = /^\d{6}$/.test(cleanOtp) &&
      enteredHashBuffer.length === expectedHashBuffer.length &&
      crypto.timingSafeEqual(enteredHashBuffer, expectedHashBuffer);
    const result = await authStateService.consumeMfaAttempt(
      mfaTicket,
      Number(session.attempts),
      isMatch
    );

    if (result && result.status === 'retry') {
      if (retryCount >= 3) {
        return { ok: false, error: 'Verification is busy. Please try again.' };
      }
      return this.verifyOtp(mfaTicket, enteredOtp, retryCount + 1);
    }
    if (!result || result.status === 'invalid' || result.status === 'expired') {
      return {
        ok: false,
        error: result && result.status === 'expired'
          ? 'Your verification code has expired. Please request a new code or sign in again.'
          : 'Your verification session has expired. Please sign in again.',
        expired: true
      };
    }
    if (result.status === 'locked') {
      return {
        ok: false,
        locked: true,
        error: 'Maximum verification attempts exceeded (5 attempts). For your security, please sign in again.',
        remainingAttempts: 0,
        attempts: result.attempts || MAX_OTP_ATTEMPTS
      };
    }
    if (result.status === 'incorrect') {
      const attempts = Number(result.attempts) || 0;
      const remaining = Math.max(0, MAX_OTP_ATTEMPTS - attempts);
      return {
        ok: false,
        error: /^\d{6}$/.test(cleanOtp)
          ? `Incorrect verification code. Please check your email and try again. (${remaining} attempt${remaining === 1 ? '' : 's'} remaining)`
          : `Please enter a valid 6-digit numeric code. (${remaining} attempt${remaining === 1 ? '' : 's'} remaining)`,
        remainingAttempts: remaining,
        attempts
      };
    }
    if (result.status !== 'verified' || !result.session_payload) {
      throw new Error('MFA verification returned an invalid state.');
    }
    return {
      ok: true,
      ...result.session_payload,
    };
  },

  /**
   * Helper to inspect active session without consuming OTP (for UI status checks)
   */
  async getSessionStatus(mfaTicket) {
    if (!mfaTicket) return null;
    const session = await authStateService.getMfaTicket(mfaTicket);
    if (!session || session.used_at || Date.parse(session.ticket_expires_at) <= Date.now()) return null;
    const now = Date.now();
    return {
      email: session.email,
      masked_email: maskEmail(session.email),
      role: session.role,
      full_name: session.full_name,
      expires_in: Math.max(0, Math.ceil((Date.parse(session.expires_at) - now) / 1000)),
      cooldown_remaining: Math.max(0, Math.ceil((Date.parse(session.resend_available_at) - now) / 1000)),
      remainingAttempts: Math.max(0, MAX_OTP_ATTEMPTS - session.attempts)
    };
  },

  async sendPasswordResetEmail({ to, fullName, resetLink }) {
    const recipientName = String(fullName || 'Staff Member').replace(/[<>&"]/g, '');
    const safeLink = String(resetLink || '');
    return emailService.sendEmail({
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
    });
  },

  async sendPasswordChangedEmail({ to, fullName }) {
    const recipientName = String(fullName || 'Teacher').replace(/[<>&"]/g, '');
    await emailService.sendEmail({
      to,
      subject: 'Your BINHS Attendance Portal password was changed',
      text: `Hello ${recipientName},\n\nYour password for the BINHS Attendance Monitoring System was changed. If you did not make this change, contact the administrator immediately.`,
    });
  },

};

module.exports = mfaService;

