/**
 * scripts/backfill-email-verified.js
 *
 * One-off idempotent backfill script to set `emailVerified: true` ONLY for
 * accounts created via Google Sign-In (`authProvider === 'google'`).
 * Password-registered and phone-auth accounts remain unverified (`emailVerified: false`).
 *
 * Safety & Privacy:
 * - Dry-run by default (no writes performed).
 * - Requires `--confirm` flag to apply live changes.
 * - Prints summary counts ONLY (never outputs usernames, names, or emails).
 * - Batched updates (max 500 writes per Firestore batch).
 * - Idempotent: skips records already matching the target state.
 *
 * Usage:
 *   Dry-run (default):
 *     node scripts/backfill-email-verified.js
 *
 *   Apply changes:
 *     node scripts/backfill-email-verified.js --confirm
 */

require('dotenv').config();
const dbAdapter = require('../src/database');

const BATCH_LIMIT = 500;

async function runBackfill() {
  const isConfirm = process.argv.includes('--confirm');

  console.log('='.repeat(54));
  console.log('      Backfill emailVerified (Google Accounts Only)   ');
  console.log('='.repeat(54));
  console.log(`Execution Mode : ${isConfirm ? 'CONFIRM (Live Changes)' : 'DRY-RUN (Simulated, no changes will be written)'}`);

  await dbAdapter.init();
  console.log(`Storage Mode   : ${dbAdapter.mode}`);

  let totalScanned = 0;
  let alreadyVerified = 0;
  let eligibleGoogleUsers = 0;
  let skippedNonGoogle = 0;
  let successfullyUpdated = 0;
  let batchesCommitted = 0;

  if (dbAdapter.mode === 'firestore') {
    const snapshot = await dbAdapter.firestore.collection('users').get();
    totalScanned = snapshot.size;

    const toUpdate = [];

    for (const doc of snapshot.docs) {
      const data = doc.data() || {};
      if (data.authProvider === 'google' && data.email && typeof data.email === 'string' && data.email.includes('@')) {
        if (data.emailVerified === true) {
          alreadyVerified++;
        } else {
          eligibleGoogleUsers++;
          toUpdate.push(doc.ref);
        }
      } else {
        skippedNonGoogle++;
      }
    }

    if (isConfirm && toUpdate.length > 0) {
      for (let i = 0; i < toUpdate.length; i += BATCH_LIMIT) {
        const chunk = toUpdate.slice(i, i + BATCH_LIMIT);
        const batch = dbAdapter.firestore.batch();
        for (const ref of chunk) {
          batch.update(ref, { emailVerified: true });
        }
        await batch.commit();
        batchesCommitted++;
        successfullyUpdated += chunk.length;
      }
    }
  } else {
    const users = dbAdapter.memoryCache.users;
    totalScanned = users.size;

    for (const userObj of users.values()) {
      if (userObj && userObj.authProvider === 'google' && userObj.email && typeof userObj.email === 'string' && userObj.email.includes('@')) {
        if (userObj.emailVerified === true) {
          alreadyVerified++;
        } else {
          eligibleGoogleUsers++;
          if (isConfirm) {
            userObj.emailVerified = true;
            successfullyUpdated++;
          }
        }
      } else {
        skippedNonGoogle++;
      }
    }

    if (isConfirm && successfullyUpdated > 0) {
      await dbAdapter.persistAsync();
      batchesCommitted = 1;
    }
  }

  console.log('-'.repeat(54));
  console.log(`Users Scanned          : ${totalScanned}`);
  console.log(`Already Verified       : ${alreadyVerified}`);
  console.log(`Eligible Google Users  : ${eligibleGoogleUsers}`);
  console.log(`Skipped Non-Google     : ${skippedNonGoogle}`);
  console.log(`Successfully Updated   : ${successfullyUpdated}`);
  console.log(`Batches Committed      : ${batchesCommitted}`);
  console.log('-'.repeat(54));

  if (!isConfirm) {
    console.log('Dry-run completed. Re-run with `--confirm` to commit these updates.');
  } else {
    console.log('Backfill completed successfully.');
  }
}

if (require.main === module) {
  runBackfill()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('Backfill failed:', err.message);
      process.exit(1);
    });
}

module.exports = { runBackfill };
