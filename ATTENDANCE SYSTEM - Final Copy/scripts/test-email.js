#!/usr/bin/env node
'use strict';

const SAFE_ERROR_CODES = new Set([
  'EAUTH',
  'ECONNECTION',
  'ECONNREFUSED',
  'ECONNRESET',
  'EHOSTUNREACH',
  'EAI_AGAIN',
  'ENETUNREACH',
  'ESOCKET',
  'ETIMEDOUT',
  'ETLS',
  'EENVELOPE',
  'EPROTOCOL',
  'EMAIL_INVALID_CONFIGURATION',
  'EMAIL_INVALID_MESSAGE',
  'EMAIL_NOT_CONFIGURED',
  'EMAIL_RECIPIENT_MISSING',
  'EMAIL_REJECTED',
  'EMAIL_UNREACHABLE',
  'MODULE_NOT_FOUND',
  'ERR_MODULE_NOT_FOUND',
]);

const SAFE_COMMANDS = new Set([
  'AUTH PLAIN',
  'AUTH LOGIN',
  'CONN',
  'DATA',
  'EHLO',
  'HELO',
  'MAIL FROM',
  'QUIT',
  'RCPT TO',
  'STARTTLS',
]);

const NETWORK_CODES = new Set([
  'ECONNECTION',
  'ECONNREFUSED',
  'ECONNRESET',
  'EHOSTUNREACH',
  'EAI_AGAIN',
  'ENETUNREACH',
  'ESOCKET',
  'ETIMEDOUT',
  'ETLS',
  'EPROTOCOL',
]);

const CONFIGURATION_REASONS = new Map([
  [
    'EMAIL_PROVIDER must be relay, smtp, or auto.',
    'Set EMAIL_PROVIDER to relay, smtp, or auto.',
  ],
  [
    'SMTP_FROM must match SMTP_USER.',
    'Set SMTP_FROM to the same Gmail address as SMTP_USER.',
  ],
  [
    'Gmail SMTP configuration is invalid.',
    'Set SMTP_HOST to smtp.gmail.com and SMTP_PORT to 465 or 587; use SMTP_SECURE=true for 465 and false for 587.',
  ],
  [
    'GMAIL_RELAY_URL must be a valid HTTPS URL.',
    'Set GMAIL_RELAY_URL to the deployed Google Apps Script HTTPS web-app URL.',
  ],
  [
    'GMAIL_RELAY_URL must use HTTPS.',
    'Change GMAIL_RELAY_URL to an HTTPS URL.',
  ],
]);

function getErrorDetails(error) {
  const cause = error && error.cause;
  const code = [error && error.code, cause && cause.code]
    .find((value) => SAFE_ERROR_CODES.has(String(value || '').toUpperCase()));
  const responseCode = [error && error.responseCode, cause && cause.responseCode]
    .find((value) => /^\d{3}$/.test(String(value || '')));
  const command = [error && error.command, cause && cause.command]
    .map((value) => String(value || '').toUpperCase().trim())
    .find((value) => SAFE_COMMANDS.has(value));
  return {
    code: code || 'UNKNOWN',
    responseCode: responseCode || 'none',
    command: command || 'none',
    causeCode: cause && SAFE_ERROR_CODES.has(String(cause.code || '').toUpperCase())
      ? String(cause.code).toUpperCase()
      : '',
  };
}

function getReason(error, provider, recipientVariable, details) {
  if (recipientVariable === 'none') {
    return 'Recipient missing: set TEST_EMAIL or ADMIN_OTP_EMAIL in the local environment.';
  }
  if (details.code === 'MODULE_NOT_FOUND' || details.code === 'ERR_MODULE_NOT_FOUND') {
    return 'A required Node.js module is missing; run npm install from the project root.';
  }
  if (error && error.code === 'EMAIL_NOT_CONFIGURED') {
    const missing = Array.isArray(error.missingVariables)
      ? error.missingVariables.filter((name) => /^[A-Z][A-Z0-9_]*$/.test(name))
      : [];
    return missing.length
      ? `Email provider configuration is incomplete; set ${missing.join(', ')}.`
      : 'Email provider configuration is incomplete; check the provider settings.';
  }
  if (error && /^[A-Za-z0-9 ,().:_-]{1,160}$/.test(String(error.reason || ''))) {
    return error.reason;
  }
  if (details.causeCode === 'EAUTH' || details.responseCode === 534 || details.responseCode === 535) {
    return 'Gmail rejected the SMTP credentials. Create a fresh Google App Password and update SMTP_PASS.';
  }
  if (NETWORK_CODES.has(details.causeCode || details.code) || error && error.code === 'EMAIL_UNREACHABLE') {
    return provider === 'smtp'
      ? 'Could not connect to Gmail SMTP; verify SMTP settings or use the HTTPS relay if outbound SMTP ports are blocked.'
      : 'Could not reach the Gmail HTTPS relay; verify its URL, deployment access, and network connection.';
  }
  if (error && error.code === 'EMAIL_INVALID_CONFIGURATION') {
    return CONFIGURATION_REASONS.get(String(error.message || ''))
      || 'Email provider settings are invalid; check EMAIL_PROVIDER and the selected provider configuration.';
  }
  if (error && error.code === 'EMAIL_INVALID_MESSAGE') {
    return 'The test recipient address is invalid; correct the configured TEST_EMAIL or ADMIN_OTP_EMAIL.';
  }
  if (details.command === 'RCPT TO' || details.code === 'EENVELOPE') {
    return 'Gmail rejected the recipient; verify the recipient address and the Gmail account sending limits.';
  }
  if (Number(details.responseCode) >= 500) {
    return 'The email provider rejected the message; verify the recipient, account sending limits, and relay configuration.';
  }
  return 'Unexpected email delivery failure; check the provider configuration and server logs.';
}

function getStackLocation(error, pathModule) {
  const stack = String(error && error.stack || '');
  const lines = stack.split(/\r?\n/).slice(1);
  for (const line of lines) {
    const match = line.match(/\(?([^()\r\n]+):(\d+):(\d+)\)?$/);
    if (match) {
      return `${pathModule.basename(match[1])}:${match[2]}:${match[3]}`;
    }
  }
  return 'location unavailable';
}

function printFailure(error, provider, recipientVariable, pathModule, unexpected = false) {
  const details = getErrorDetails(error);
  const reason = getReason(error, provider, recipientVariable, details);
  const providerName = provider === 'smtp' || provider === 'relay' ? provider : 'none';
  console.log(
    `FAIL: provider=${providerName}; recipient variable=${recipientVariable}; ` +
    `error code=${details.code}${details.causeCode && details.causeCode !== details.code ? ` (cause ${details.causeCode})` : ''}; ` +
    `response code=${details.responseCode}; command=${details.command}; reason=${reason}`
  );
  if (unexpected || details.code === 'MODULE_NOT_FOUND' || details.code === 'ERR_MODULE_NOT_FOUND') {
    console.log(`Stack location: ${getStackLocation(error, pathModule)}`);
  }
  process.exitCode = 1;
}

async function main() {
  let provider = 'none';
  let recipientVariable = 'none';
  let pathModule;

  try {
    pathModule = require('path');
    require('dotenv').config({
      path: pathModule.resolve(__dirname, '..', '.env'),
      quiet: true,
    });

    const emailService = require('../ATTENDANCE SYSTEM/backend/services/emailService');
    try {
      provider = emailService.resolveEmailProvider(process.env);
    } catch (error) {
      printFailure(error, provider, recipientVariable, pathModule);
      return;
    }

    let recipient = '';
    if (String(process.env.TEST_EMAIL || '').trim()) {
      recipientVariable = 'TEST_EMAIL';
      recipient = String(process.env.TEST_EMAIL).trim();
    } else if (String(process.env.ADMIN_OTP_EMAIL || '').trim()) {
      recipientVariable = 'ADMIN_OTP_EMAIL';
      recipient = String(process.env.ADMIN_OTP_EMAIL).trim();
    }

    if (!recipient) {
      const error = new Error('No test recipient is configured.');
      error.code = 'EMAIL_RECIPIENT_MISSING';
      printFailure(error, provider, recipientVariable, pathModule);
      return;
    }

    try {
      const result = await emailService.sendEmail({
        to: recipient,
        subject: 'BINHS Attendance email delivery test',
        text: 'This is a test email from the BINHS Attendance Monitoring System.',
      });
      provider = result.provider;
      console.log(`PASS: provider=${provider}; recipient variable=${recipientVariable}; reason=test email sent successfully.`);
    } catch (error) {
      provider = error.provider || provider;
      printFailure(error, provider, recipientVariable, pathModule);
    }
  } catch (error) {
    printFailure(error, provider, recipientVariable, pathModule || {
      basename: (value) => String(value).split(/[\\/]/).pop(),
    }, true);
  }
}

main().catch((error) => {
  printFailure(error, 'none', 'none', {
    basename: (value) => String(value).split(/[\\/]/).pop(),
  });
});
