'use strict';

const nodemailer = require('nodemailer');

const SMTP_NETWORK_CODES = new Set([
  'ETIMEDOUT',
  'ECONNECTION',
  'ECONNREFUSED',
  'ESOCKET',
  'ECONNRESET',
  'ENETUNREACH',
  'EHOSTUNREACH',
]);
const PLACEHOLDER_VALUES = new Set([
  'your-app-password',
  'your-google-app-password',
  'your_16_character_google_app_password',
  'changeme',
  'change-me',
  'replace-me',
  'placeholder',
]);
const RELAY_TIMEOUT_MS = 15000;

class EmailDeliveryError extends Error {
  constructor(code, message, options = {}) {
    super(message);
    this.name = 'EmailDeliveryError';
    this.code = code;
    this.provider = options.provider || null;
    this.missingVariables = options.missingVariables || [];
    this.responseCode = options.responseCode || null;
    this.reason = options.reason || null;
    if (options.cause) this.cause = options.cause;
  }
}

function isUsableSmtpPassword(value) {
  const password = String(value || '').trim();
  return Boolean(password) && !PLACEHOLDER_VALUES.has(password.toLowerCase());
}

function normalizeConfiguredProvider(env = process.env) {
  const configured = String(env.EMAIL_PROVIDER || 'auto').trim().toLowerCase();
  if (!['relay', 'smtp', 'auto'].includes(configured)) {
    throw new EmailDeliveryError(
      'EMAIL_INVALID_CONFIGURATION',
      'EMAIL_PROVIDER must be relay, smtp, or auto.'
    );
  }
  return configured;
}

function resolveEmailProvider(env = process.env) {
  const configured = normalizeConfiguredProvider(env);
  if (configured !== 'auto') return configured;
  return isUsableSmtpPassword(env.SMTP_PASS) ? 'smtp' : 'relay';
}

function getMissingEmailConfiguration(provider, env = process.env) {
  if (provider === 'relay') {
    return ['GMAIL_RELAY_URL', 'GMAIL_RELAY_SECRET'].filter((key) =>
      !String(env[key] || '').trim()
    );
  }
  if (provider === 'smtp') {
    return ['SMTP_USER', 'SMTP_PASS', 'SMTP_FROM'].filter((key) =>
      !String(env[key] || '').trim() ||
      (key === 'SMTP_PASS' && !isUsableSmtpPassword(env[key]))
    );
  }
  return ['EMAIL_PROVIDER'];
}

function isNetworkError(error) {
  if (!error) return false;
  if (error.name === 'AbortError' || error.name === 'TimeoutError') return true;
  const code = String(error.code || (error.cause && error.cause.code) || '').toUpperCase();
  return SMTP_NETWORK_CODES.has(code);
}

function assertMessage(message) {
  if (!message || typeof message !== 'object') {
    throw new EmailDeliveryError('EMAIL_INVALID_MESSAGE', 'Email message is invalid.');
  }
  const to = String(message.to || '').trim();
  const subject = String(message.subject || '').trim();
  const text = String(message.text || '').trim();
  const html = typeof message.html === 'string' ? message.html.trim() : '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to) ||
      !subject ||
      !text ||
      html.length > 20000) {
    throw new EmailDeliveryError('EMAIL_INVALID_MESSAGE', 'Email message is invalid.');
  }
  return { to, subject, text, ...(html ? { html } : {}) };
}

function getSmtpConfiguration(env = process.env) {
  const missing = getMissingEmailConfiguration('smtp', env);
  if (missing.length) {
    throw new EmailDeliveryError(
      'EMAIL_NOT_CONFIGURED',
      'Gmail SMTP is not configured.',
      {
        provider: 'smtp',
        missingVariables: missing,
        reason: `missing ${missing.join(', ')}`,
      }
    );
  }

  const user = String(env.SMTP_USER).trim();
  const from = String(env.SMTP_FROM).trim();
  if (from.toLowerCase() !== user.toLowerCase()) {
    throw new EmailDeliveryError(
      'EMAIL_INVALID_CONFIGURATION',
      'SMTP_FROM must match SMTP_USER.'
    );
  }

  const host = String(env.SMTP_HOST || 'smtp.gmail.com').trim();
  const port = Number.parseInt(env.SMTP_PORT || '465', 10);
  if (!host || ![465, 587].includes(port)) {
    throw new EmailDeliveryError(
      'EMAIL_INVALID_CONFIGURATION',
      'Gmail SMTP configuration is invalid.'
    );
  }

  const secure = env.SMTP_SECURE === undefined
    ? port === 465
    : String(env.SMTP_SECURE).trim().toLowerCase() === 'true';

  return {
    host,
    port,
    secure,
    ...(port === 587 && !secure ? { requireTLS: true } : {}),
    auth: { user, pass: String(env.SMTP_PASS).trim() },
    connectionTimeout: RELAY_TIMEOUT_MS,
    greetingTimeout: RELAY_TIMEOUT_MS,
    socketTimeout: RELAY_TIMEOUT_MS,
    from,
  };
}

function getRelayConfiguration(env = process.env) {
  const missing = getMissingEmailConfiguration('relay', env);
  if (missing.length) {
    throw new EmailDeliveryError(
      'EMAIL_NOT_CONFIGURED',
      'Gmail HTTPS Relay is not configured.',
      {
        provider: 'relay',
        missingVariables: missing,
        reason: `missing ${missing.join(', ')}`,
      }
    );
  }

  let relayUrl;
  try {
    relayUrl = new URL(String(env.GMAIL_RELAY_URL).trim());
  } catch (_error) {
    throw new EmailDeliveryError(
      'EMAIL_INVALID_CONFIGURATION',
      'GMAIL_RELAY_URL must be a valid HTTPS URL.'
    );
  }
  if (relayUrl.protocol !== 'https:') {
    throw new EmailDeliveryError(
      'EMAIL_INVALID_CONFIGURATION',
      'GMAIL_RELAY_URL must use HTTPS.'
    );
  }

  return {
    url: relayUrl.toString(),
    secret: String(env.GMAIL_RELAY_SECRET).trim(),
  };
}

async function sendWithSmtp(message, env = process.env) {
  let config;
  try {
    config = getSmtpConfiguration(env);
    const transporter = nodemailer.createTransport({
      host: config.host,
      port: config.port,
      secure: config.secure,
      ...(config.requireTLS ? { requireTLS: true } : {}),
      auth: config.auth,
      connectionTimeout: config.connectionTimeout,
      greetingTimeout: config.greetingTimeout,
      socketTimeout: config.socketTimeout,
    });
    await transporter.sendMail({
      from: { name: 'BINHS Attendance Portal', address: config.from },
      to: message.to,
      subject: message.subject,
      text: message.text,
      ...(message.html ? { html: message.html } : {}),
    });
  } catch (error) {
    if (error instanceof EmailDeliveryError) throw error;
    if (isNetworkError(error)) {
      throw new EmailDeliveryError(
        'EMAIL_UNREACHABLE',
        'Gmail SMTP is unreachable.',
        { provider: 'smtp', cause: error }
      );
    }
    throw new EmailDeliveryError(
      'EMAIL_REJECTED',
      'Gmail SMTP rejected the message.',
      { provider: 'smtp', cause: error }
    );
  }
}

async function relayRequest(message, config, attempt) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), RELAY_TIMEOUT_MS);
  try {
    let response = await fetch(config.url, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        secret: config.secret,
        to: message.to,
        subject: message.subject,
        body: message.text,
        ...(message.html ? { html: message.html } : {}),
      }),
      signal: controller.signal,
    });

    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location');
      let destination;
      try {
        destination = new URL(location, config.url);
      } catch (_error) {
        throw new EmailDeliveryError(
          'EMAIL_REJECTED',
          'Gmail HTTPS Relay returned an invalid redirect.',
          { provider: 'relay', reason: 'relay returned an invalid redirect' }
        );
      }
      if (destination.protocol !== 'https:' ||
          !destination.hostname.toLowerCase().endsWith('.googleusercontent.com')) {
        throw new EmailDeliveryError(
          'EMAIL_REJECTED',
          'Gmail HTTPS Relay returned an unexpected redirect.',
          { provider: 'relay', reason: 'relay redirected to an unexpected host' }
        );
      }

      response = await fetch(destination, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
      });
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        throw new EmailDeliveryError(
          'EMAIL_REJECTED',
          'Gmail HTTPS Relay returned more than one redirect.',
          { provider: 'relay', reason: 'relay returned an unexpected second redirect' }
        );
      }
    }

    const responseText = await response.text();
    let responseBody;
    try {
      responseBody = JSON.parse(responseText);
    } catch (_error) {
      responseBody = null;
    }

    if (!response.ok) {
      throw new EmailDeliveryError(
        'EMAIL_REJECTED',
        'Gmail HTTPS Relay rejected the message.',
        {
          provider: 'relay',
          responseCode: response.status,
          reason: `relay returned HTTP ${response.status}`,
        }
      );
    }
    if (!responseBody) {
      const contentType = response.headers.get('content-type') || '';
      const isHtml = /text\/html/i.test(contentType) ||
        /^\s*<(?:!doctype|html)\b/i.test(responseText);
      throw new EmailDeliveryError(
        'EMAIL_REJECTED',
        'Gmail HTTPS Relay returned an invalid response.',
        {
          provider: 'relay',
          responseCode: response.ok ? null : response.status,
          reason: isHtml
            ? 'relay returned HTML instead of JSON'
            : 'relay returned an invalid JSON response',
        }
      );
    }
    if (responseBody.ok !== true) {
      const relayError = String(responseBody.error || '');
      const reason = relayError === 'Unauthorized.'
        ? 'relay rejected request as unauthorized; check GMAIL_RELAY_SECRET and RELAY_SECRET'
        : relayError === 'Invalid email message.'
          ? 'relay rejected the email message as invalid'
          : relayError === 'Email delivery failed.'
            ? 'relay could not deliver the message; check Apps Script execution and Gmail quota'
            : 'relay rejected the message';
      throw new EmailDeliveryError(
        'EMAIL_REJECTED',
        'Gmail HTTPS Relay rejected the message.',
        { provider: 'relay', reason }
      );
    }
  } catch (error) {
    if (error instanceof EmailDeliveryError) throw error;
    if (isNetworkError(error) || error instanceof TypeError) {
      if (attempt === 0) return relayRequest(message, config, 1);
      throw new EmailDeliveryError(
        'EMAIL_UNREACHABLE',
        'Gmail HTTPS Relay is unreachable.',
        {
          provider: 'relay',
          cause: error,
          reason: 'relay request timed out or could not connect',
        }
      );
    }
    throw new EmailDeliveryError(
      'EMAIL_REJECTED',
      'Gmail HTTPS Relay rejected the message.',
      {
        provider: 'relay',
        cause: error,
        reason: 'relay request failed unexpectedly',
      }
    );
  } finally {
    clearTimeout(timeout);
  }
}

async function sendWithRelay(message, env = process.env) {
  const config = getRelayConfiguration(env);
  await relayRequest(message, config, 0);
}

async function sendEmail(rawMessage, env = process.env) {
  const message = assertMessage(rawMessage);
  const configuredProvider = normalizeConfiguredProvider(env);

  if (configuredProvider === 'relay') {
    await sendWithRelay(message, env);
    return { provider: 'relay' };
  }
  if (configuredProvider === 'smtp') {
    await sendWithSmtp(message, env);
    return { provider: 'smtp' };
  }

  if (!isUsableSmtpPassword(env.SMTP_PASS)) {
    await sendWithRelay(message, env);
    return { provider: 'relay' };
  }

  try {
    await sendWithSmtp(message, env);
    return { provider: 'smtp' };
  } catch (error) {
    if (!isNetworkError(error) && error.code !== 'EMAIL_UNREACHABLE') throw error;
    await sendWithRelay(message, env);
    return { provider: 'relay' };
  }
}

module.exports = {
  EmailDeliveryError,
  getMissingEmailConfiguration,
  isNetworkError,
  resolveEmailProvider,
  sendEmail,
};
