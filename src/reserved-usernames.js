// ==========================================================================
// CENTRALIZED RESERVED & SYSTEM USERNAMES
//
// NOTE: Must be kept in sync with firestore.rules -> isReservedUsername().
// Verified automatically by test/security.test.js (Step 23 parity test).
// ==========================================================================

const RESERVED_USERNAMES = Object.freeze([
  'system',
  'admin',
  'administrator',
  'support',
  'root',
  'habbittracker',
  'help',
  'api',
  'official',
  'null',
  'undefined',
  'anonymous',
  'habit_coach',
  'alex_runner',
  'sarah_zen',
  'david_focus',
  'emma_reader',
  'habbittracker_team'
]);

const SYSTEM_ACCOUNTS = new Set(RESERVED_USERNAMES);

function isSystemAccount(username, userObj = null) {
  if (!username) return false;
  const lower = String(username).toLowerCase().trim();
  if (SYSTEM_ACCOUNTS.has(lower)) return true;
  if (userObj && (userObj.isSystemAccount || userObj.role === 'system')) return true;
  return false;
}

const isReservedUsername = isSystemAccount;

const PROTOTYPE_DANGEROUS_KEYS = Object.freeze([
  '__proto__',
  'constructor',
  'prototype',
  'tostring',
  'valueof',
  'tolocalestring',
  'hasownproperty',
  'isprototypeof',
  'propertyisenumerable',
  '__definegetter__',
  '__definesetter__',
  '__lookupgetter__',
  '__lookupsetter__'
]);

const PROTOTYPE_DANGEROUS_SET = new Set(PROTOTYPE_DANGEROUS_KEYS);

function isPrototypePollutionKey(val) {
  if (!val || typeof val !== 'string') return false;
  return PROTOTYPE_DANGEROUS_SET.has(val.toLowerCase().trim());
}

module.exports = {
  RESERVED_USERNAMES,
  SYSTEM_ACCOUNTS,
  isSystemAccount,
  isReservedUsername,
  PROTOTYPE_DANGEROUS_KEYS,
  isPrototypePollutionKey
};
