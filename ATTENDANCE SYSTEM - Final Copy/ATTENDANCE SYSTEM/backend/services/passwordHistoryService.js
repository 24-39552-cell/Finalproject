'use strict';

const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const authStateService = require('./authStateService');

const BCRYPT_HASH_PATTERN = /^\$2[ab]\$\d{2}\$[./A-Za-z0-9]{53}$/;
const SHA256_HASH_PATTERN = /^[a-f0-9]{64}$/i;

function isBcryptHash(value) {
  return typeof value === 'string' && BCRYPT_HASH_PATTERN.test(value);
}

function isSha256Hash(value) {
  return typeof value === 'string' && SHA256_HASH_PATTERN.test(value);
}

function sha256(value) {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function safeEqualHex(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string' ||
      left.length !== right.length || !SHA256_HASH_PATTERN.test(left) ||
      !SHA256_HASH_PATTERN.test(right)) {
    return false;
  }
  return crypto.timingSafeEqual(Buffer.from(left, 'hex'), Buffer.from(right, 'hex'));
}

async function matchesPasswordHash(password, passwordHash, hashScheme) {
  if (typeof password !== 'string' || typeof passwordHash !== 'string') return false;

  if (hashScheme === 'sha256-bcrypt') {
    return isBcryptHash(passwordHash) && bcrypt.compare(sha256(password), passwordHash);
  }
  if (isBcryptHash(passwordHash)) {
    return bcrypt.compare(password, passwordHash);
  }
  if (isSha256Hash(passwordHash)) {
    return safeEqualHex(sha256(password), passwordHash);
  }
  return false;
}

async function matchesPasswordHistory(password, userId) {
  const history = await authStateService.getPasswordHistory(userId);
  for (const entry of history) {
    if (await matchesPasswordHash(password, entry.password_hash, entry.hash_scheme)) {
      return true;
    }
  }
  return false;
}

async function isPasswordReused(password, userId, currentPasswordHash) {
  if (await matchesPasswordHash(password, currentPasswordHash)) return true;
  return matchesPasswordHistory(password, userId);
}

async function preparePreviousPasswordHash(passwordHash) {
  if (isSha256Hash(passwordHash)) {
    return {
      expectedHash: passwordHash,
      legacyHistoryHash: await bcrypt.hash(passwordHash.toLowerCase(), 10),
    };
  }
  return {
    expectedHash: passwordHash || null,
    legacyHistoryHash: null,
  };
}

module.exports = {
  isBcryptHash,
  isPasswordReused,
  isSha256Hash,
  matchesPasswordHash,
  matchesPasswordHistory,
  preparePreviousPasswordHash,
};
