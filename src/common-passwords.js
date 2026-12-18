'use strict';

/**
 * Common / breached password deny-list and password policy helper.
 * Keeps MIN_PASSWORD_LENGTH configurable (currently 6; ask owner before raising to 8)
 * and prevents bcrypt's 72-byte silent truncation collision.
 */

const MIN_PASSWORD_LENGTH = 6;
const MAX_BCRYPT_UTF8_BYTES = 72;

// Top breached / predictable lowercase passwords (exact lowercased match after normalization)
const COMMON_PASSWORDS = new Set([
  '123456', '1234567', '12345678', '123456789', '1234567890', '012345', '0123456789',
  '654321', '7654321', '87654321', '987654321', '123123', '123321', '112233', '121212',
  '000000', '111111', '222222', '333333', '444444', '555555', '666666', '777777', '888888', '999999',
  'password', 'password1', 'password12', 'password123', 'passw0rd', 'p@ssword', 'p@ssw0rd',
  'qwerty', 'qwerty123', 'qwerty1', 'qwertyuiop', 'qazwsx', '1qaz2wsx', '1q2w3e4r', 'zaq12wsx',
  'asdfgh', 'asdf1234', 'zxcvbn', 'zxcvbnm', 'abc123', 'abcd1234', 'abcdef', 'abcdefg',
  'letmein', 'welcome', 'welcome1', 'welcome123', 'admin123', 'admin@123', 'administrator',
  'root123', 'toor123', 'test123', 'test1234', 'guest123', 'changeme', 'default1', 'secret123',
  'monkey', 'dragon', 'iloveyou', 'sunshine', 'princess', 'football', 'baseball', 'soccer',
  'basketball', 'hockey', 'superman', 'batman', 'spiderman', 'trustno1', 'shadow', 'master',
  'michael', 'jennifer', 'jordan', 'thomas', 'robert', 'charlie', 'buster', 'harley', 'hunter',
  'ranger', 'daniel', 'matthew', 'ashley', 'jessica', 'joshua', 'andrew', 'nicole', 'michelle',
  'anthony', 'amanda', 'justin', 'brandy', 'cookie', 'coffee', 'freedom', 'whatever', 'pepper',
  'ginger', 'purple', 'orange', 'summer', 'winter', 'spring', 'autumn', 'cheese', 'banana',
  'flower', 'guitar', 'matrix', 'internet', 'computer', 'pass123', 'pass1234', 'mypass',
  'mypassword', 'lovely', 'angels', 'hearts', 'lonely', 'secret', 'access', 'system',
  'habbittracker', 'habittracker', 'habit123', 'habbit123', 'tracker1', 'login123',
  'qwerty1234', '123456789a', 'a123456', '123456a', 'pass@123', 'test@123', 'user123'
]);

function isSequentialOrRepeated(pwd) {
  if (/^(.)\1+$/.test(pwd)) return true; // all identical chars e.g. "aaaaaa"
  if (/^\d+$/.test(pwd)) {
    const diffs = [];
    for (let i = 1; i < pwd.length; i++) {
      diffs.push(pwd.charCodeAt(i) - pwd.charCodeAt(i - 1));
    }
    if (diffs.every(d => d === 1) || diffs.every(d => d === -1)) return true;
  }
  return false;
}

function validateNewPassword(password, username = '') {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH) {
    return {
      ok: false,
      code: 'PASSWORD_TOO_SHORT',
      error: `Password must be at least ${MIN_PASSWORD_LENGTH} characters long.`
    };
  }
  if (Buffer.byteLength(password, 'utf8') > MAX_BCRYPT_UTF8_BYTES) {
    return {
      ok: false,
      code: 'PASSWORD_TOO_LONG',
      error: `Password cannot exceed ${MAX_BCRYPT_UTF8_BYTES} bytes.`
    };
  }
  const cleanLower = password.trim().toLowerCase();
  const userLower = String(username || '').trim().toLowerCase();
  if (userLower && cleanLower === userLower) {
    return {
      ok: false,
      code: 'PASSWORD_MATCHES_USERNAME',
      error: 'Password cannot be the same as your username.'
    };
  }
  if (COMMON_PASSWORDS.has(cleanLower) || isSequentialOrRepeated(cleanLower)) {
    return {
      ok: false,
      code: 'COMMON_PASSWORD_NOT_ALLOWED',
      error: 'That password is too common or predictable. Please choose a stronger password.'
    };
  }
  return { ok: true };
}

module.exports = {
  MIN_PASSWORD_LENGTH,
  MAX_BCRYPT_UTF8_BYTES,
  COMMON_PASSWORDS,
  validateNewPassword
};
