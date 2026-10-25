/**
 * scripts/backfill-fullname-lower.js
 *
 * Idempotent backfill script to populate/normalize `fullNameLower` for all user documents.
 * Server-only field used for case-insensitive name prefix searches.
 *
 * Safety & Privacy:
 * - Dry-run by default.
 * - Requires `--apply` flag to commit changes.
 * - Prints summary counts ONLY (never outputs usernames, names, or emails).
 * - Batched updates (max 500 writes per Firestore batch).
 * - Idempotent: skips records where `fullNameLower` already matches trimmed, lowercased `fullName`.
 *
 * Usage:
 *   Dry-run (default):
 *     node scripts/backfill-fullname-lower.js
 *
 *   Execute backfill:
 *     node scripts/backfill-fullname-lower.js --apply
 */

require('dotenv').config();
const dbAdapter = require('../src/database');

const BATCH_LIMIT = 500;

function normalizeFullName(fullName) {
  return (fullName || '').trim().toLowerCase();
}

async function runBackfill() {
  const isApply = process.argv.includes('--apply');

  console.log('='.repeat(52));
  console.log('       Backfill fullNameLower Normalization         ');
  console.log('='.repeat(52));
  console.log(`Execution Mode : ${isApply ? 'APPLY (Live Changes)' : 'DRY-RUN (Simulated, no changes will be written)'}`);

  await dbAdapter.init();
  console.log(`Storage Mode   : ${dbAdapter.mode}`);

  let totalScanned = 0;
  let alreadyNormalized = 0;
  let neededBackfill = 0;
  let successfullyUpdated = 0;
  let batchesCommitted = 0;

  if (dbAdapter.mode === 'firestore') {
    const snapshot = await dbAdapter.firestore.collection('users').get();
    totalScanned = snapshot.size;

    const toUpdate = [];

    for (const doc of snapshot.docs) {
      const data = doc.data() || {};
      const expectedLower = normalizeFullName(data.fullName);

      if (data.fullNameLower === expectedLower) {
        alreadyNormalized++;
      } else {
        neededBackfill++;
        toUpdate.push({
          ref: doc.ref,
          expectedLower
        });
      }
    }

    if (isApply && toUpdate.length > 0) {
      for (let i = 0; i < toUpdate.length; i += BATCH_LIMIT) {
        const chunk = toUpdate.slice(i, i + BATCH_LIMIT);
        const batch = dbAdapter.firestore.batch();

        for (const item of chunk) {
          batch.update(item.ref, {
            fullNameLower: item.expectedLower
          });
        }

        await batch.commit();
        batchesCommitted++;
        successfullyUpdated += chunk.length;
      }
    }
  } else {
    // Local memory / JSON storage fallback
    const users = dbAdapter.memoryCache.users;
    totalScanned = users.size;

    for (const [key, userObj] of users.entries()) {
      const expectedLower = normalizeFullName(userObj.fullName);

      if (userObj.fullNameLower === expectedLower) {
        alreadyNormalized++;
      } else {
        neededBackfill++;
        if (isApply) {
          userObj.fullNameLower = expectedLower;
          successfullyUpdated++;
        }
      }
    }

    if (isApply && successfullyUpdated > 0) {
      await dbAdapter.saveMemoryToFile();
      batchesCommitted = 1;
    }
  }

  console.log('-'.repeat(52));
  console.log(`Users Scanned        : ${totalScanned}`);
  console.log(`Already Normalized   : ${alreadyNormalized}`);
  console.log(`Needed Backfill      : ${neededBackfill}`);
  console.log(`Successfully Updated : ${successfullyUpdated}`);
  console.log(`Batches Committed    : ${batchesCommitted}`);
  console.log('-'.repeat(52));

  if (!isApply && neededBackfill > 0) {
    console.log('Dry-run completed. Re-run with `--apply` to commit these updates.');
  } else if (isApply) {
    console.log('Backfill successfully applied.');
  } else {
    console.log('All user records are already normalized. No action needed.');
  }
}

if (require.main === module) {
  runBackfill()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('Fatal error during backfill execution:', err.message);
      process.exit(1);
    });
}

module.exports = { runBackfill, normalizeFullName };
