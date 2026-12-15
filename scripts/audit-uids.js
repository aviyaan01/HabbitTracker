/**
 * scripts/audit-uids.js
 *
 * Read-only diagnostic script (dry-run only — NEVER mutates any records).
 * Scans all users and flags:
 *  1. Users whose `uid` or `firebaseUid` looks like a numeric Google OAuth `sub`
 *     (18-25 digits) rather than a Firebase Auth UID.
 *  2. Duplicate `uid` / `firebaseUid` values linked to more than one user account.
 *
 * Usage:
 *   node scripts/audit-uids.js
 */

require('dotenv').config();
const dbAdapter = require('../src/database');

const GOOGLE_SUB_PATTERN = /^\d{18,25}$/;

async function runAudit() {
  console.log('='.repeat(56));
  console.log('       Firebase UID Integrity Audit (Read-Only)         ');
  console.log('='.repeat(56));

  await dbAdapter.init();
  console.log(`Storage Mode : ${dbAdapter.mode}`);

  const records = [];
  if (dbAdapter.mode === 'firestore') {
    const snap = await dbAdapter.firestore.collection('users').get();
    snap.forEach(doc => {
      const data = doc.data() || {};
      records.push({ key: doc.id, ...data });
    });
  } else {
    for (const [key, user] of dbAdapter.memoryCache.users.entries()) {
      records.push({ key, ...(user || {}) });
    }
  }

  const googleSubLike = [];
  const uidToUsers = new Map();

  for (const u of records) {
    const uname = u.username || u.key;
    const candidates = [u.uid, u.firebaseUid, u.firebase_uid].filter(v => typeof v === 'string' && v.trim());
    const uniqueUids = [...new Set(candidates.map(v => v.trim()))];

    for (const id of uniqueUids) {
      if (GOOGLE_SUB_PATTERN.test(id)) {
        googleSubLike.push({ username: uname, uid: id });
      }
      if (!uidToUsers.has(id)) {
        uidToUsers.set(id, new Set());
      }
      uidToUsers.get(id).add(uname);
    }
  }

  const duplicates = [];
  for (const [uid, usersSet] of uidToUsers.entries()) {
    if (usersSet.size > 1) {
      duplicates.push({ uid, users: Array.from(usersSet) });
    }
  }

  console.log('-'.repeat(56));
  console.log(`Users Scanned                  : ${records.length}`);
  console.log(`Google-sub-like UIDs Detected  : ${googleSubLike.length}`);
  console.log(`Duplicate UIDs Detected        : ${duplicates.length}`);
  console.log('-'.repeat(56));

  if (googleSubLike.length > 0) {
    console.log('Google-sub-like UID entries:');
    for (const item of googleSubLike) {
      console.log(`  - user=${item.username} uid=${item.uid}`);
    }
  }

  if (duplicates.length > 0) {
    console.log('Duplicate UID entries:');
    for (const dup of duplicates) {
      console.log(`  - uid=${dup.uid} users=[${dup.users.join(', ')}]`);
    }
  }

  return { totalScanned: records.length, googleSubLike, duplicates };
}

if (require.main === module) {
  runAudit()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('UID audit failed:', err.message);
      process.exit(1);
    });
}

module.exports = { runAudit };
