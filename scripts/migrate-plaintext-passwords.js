#!/usr/bin/env node
'use strict';

/**
 * Plaintext Password Migration Script (Dry-Run by Default)
 *
 * Scans all user records in the active database (Cloud Firestore or local db.json)
 * and identifies any account whose stored `password` / `passwordHash` is NOT a valid
 * bcrypt hash ($2a$ / $2b$ / $2y$).
 *
 * Usage:
 *   node scripts/migrate-plaintext-passwords.js            # Dry-run report only
 *   node scripts/migrate-plaintext-passwords.js --confirm  # Re-hash plaintext passwords with bcrypt (cost 12)
 */

require('dotenv').config();
const bcrypt = require('bcryptjs');
const dbAdapter = require('../src/database');
const { isSystemAccount } = require('../src/reserved-usernames');

const BCRYPT_COST = 12;

function isBcryptHash(val) {
  return typeof val === 'string' && (val.startsWith('$2a$') || val.startsWith('$2b$') || val.startsWith('$2y$'));
}

async function run() {
  const applyChanges = process.argv.includes('--confirm');
  await dbAdapter.init();
  console.log(`[migrate-plaintext-passwords] Storage mode: ${dbAdapter.mode}`);
  console.log(`[migrate-plaintext-passwords] Mode: ${applyChanges ? 'APPLY (--confirm)' : 'DRY-RUN (no writes)'}`);

  let entries = [];
  if (dbAdapter.mode === 'firestore') {
    const snap = await dbAdapter.firestore.collection('users').get();
    snap.forEach((doc) => {
      entries.push({ username: doc.id, user: doc.data() });
    });
  } else {
    for (const [k, u] of dbAdapter.memoryCache.users.entries()) {
      if (u && u.username && u.username.toLowerCase() === k.toLowerCase()) {
        entries.push({ username: k, user: u });
      }
    }
  }

  let total = entries.length;
  let alreadyBcrypt = 0;
  let noPassword = 0;
  let skippedSystem = 0;
  const plaintextUsers = [];

  for (const { username, user } of entries) {
    if (!user) continue;
    const rawPass = user.password || user.passwordHash;
    if (!rawPass || typeof rawPass !== 'string') {
      noPassword++;
      continue;
    }
    if (isBcryptHash(rawPass)) {
      alreadyBcrypt++;
      continue;
    }
    if (isSystemAccount(username, user) || rawPass === '!LOCKED_SYSTEM_ACCOUNT') {
      skippedSystem++;
      continue;
    }
    plaintextUsers.push({ username, user, rawPass });
  }

  console.log(`[migrate-plaintext-passwords] Summary: total=${total}, bcrypt=${alreadyBcrypt}, noPassword=${noPassword}, systemSkipped=${skippedSystem}, plaintextFound=${plaintextUsers.length}`);

  if (plaintextUsers.length === 0) {
    console.log('[migrate-plaintext-passwords] No plaintext user passwords found.');
    return;
  }

  console.log('[migrate-plaintext-passwords] Plaintext usernames (passwords redacted):');
  for (const item of plaintextUsers) {
    console.log(`  - ${item.username}`);
  }

  if (!applyChanges) {
    console.log('[migrate-plaintext-passwords] Dry-run complete. Re-run with --confirm to re-hash these passwords.');
    return;
  }

  let migrated = 0;
  for (const { username, user, rawPass } of plaintextUsers) {
    const hashed = await bcrypt.hash(rawPass, BCRYPT_COST);
    user.password = hashed;
    if (user.passwordHash) {
      delete user.passwordHash;
    }
    await dbAdapter.saveUser(username, user);
    migrated++;
  }

  console.log(`[migrate-plaintext-passwords] Successfully migrated ${migrated} plaintext password(s) to bcrypt (cost ${BCRYPT_COST}).`);
}

run()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('[migrate-plaintext-passwords] Fatal error:', err.message);
    process.exit(1);
  });
