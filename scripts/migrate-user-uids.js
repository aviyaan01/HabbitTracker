// ===================================================================
// FIRESTORE USER UID BACKFILL MIGRATION SCRIPT
// One-time Admin SDK migration that backfills the 'uid' field
// for all legacy user documents in /users that were created
// before UID ownership verification was enforced in firestore.rules.
// ===================================================================

require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { initializeApp, getApps, cert } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
const { getAuth } = require('firebase-admin/auth');

async function runUidBackfill() {
  console.log('🚀 [UID Backfill] Initializing Firebase Admin SDK...');

  const projectId = process.env.FIREBASE_PROJECT_ID || process.env.GOOGLE_PROJECT_ID || 'habbittracker-13150';
  const serviceAccountKey = process.env.FIREBASE_SERVICE_ACCOUNT_KEY || process.env.GOOGLE_APPLICATION_CREDENTIALS;
  const appOptions = { projectId };

  if (serviceAccountKey) {
    if (serviceAccountKey.trim().startsWith('{')) {
      appOptions.credential = cert(JSON.parse(serviceAccountKey));
    } else if (fs.existsSync(serviceAccountKey)) {
      appOptions.credential = cert(require(path.resolve(serviceAccountKey)));
    }
  }

  const app = getApps().length > 0 ? getApps()[0] : initializeApp(appOptions, 'UIDBackfillMigration');
  const firestore = getFirestore(app);
  let auth = null;
  try {
    auth = getAuth(app);
  } catch (_) {}

  // Read local DB if available to map usernames to known UIDs
  const localDbPath = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'db.json');
  let localUsers = {};
  if (fs.existsSync(localDbPath)) {
    try {
      const localData = JSON.parse(fs.readFileSync(localDbPath, 'utf8'));
      localUsers = localData.users || {};
    } catch (_) {}
  }

  console.log('🔍 [UID Backfill] Scanning /users collection in Firestore...');
  const usersSnapshot = await firestore.collection('users').get();
  console.log(`📊 Found ${usersSnapshot.size} total user documents in Firestore.`);

  let backfilledCount = 0;
  let alreadyHasUidCount = 0;
  let skippedCount = 0;

  for (const doc of usersSnapshot.docs) {
    const data = doc.data() || {};
    const username = doc.id;

    if (data.uid && typeof data.uid === 'string' && data.uid.trim().length > 0) {
      alreadyHasUidCount++;
      continue;
    }

    console.log(`⚠️ Document /users/${username} is missing 'uid'. Attempting resolution...`);
    let resolvedUid = null;

    // 1. Check if local database record has firebase_uid
    const localUser = localUsers[username] || localUsers[username.toLowerCase()];
    if (localUser && localUser.firebase_uid) {
      resolvedUid = localUser.firebase_uid;
    }

    // 2. Check if user email matches in Firebase Auth
    if (!resolvedUid && auth && data.email) {
      try {
        const authRecord = await auth.getUserByEmail(data.email);
        if (authRecord && authRecord.uid) {
          resolvedUid = authRecord.uid;
        }
      } catch (authErr) {
        // Not found by email in Auth
      }
    }

    // 3. Fallback: Check if document ID itself happens to be a 28-character Firebase UID
    if (!resolvedUid && username.length === 28 && !username.includes(' ')) {
      resolvedUid = username;
    }

    if (resolvedUid) {
      await doc.ref.set({ uid: resolvedUid }, { merge: true });
      console.log(`✅ [Backfilled] /users/${username} -> uid: ${resolvedUid}`);
      backfilledCount++;
    } else {
      console.warn(`❌ [Skipped] Could not resolve UID for /users/${username} (no email or auth record found). Manual review needed.`);
      skippedCount++;
    }
  }

  console.log('\n======================================================');
  console.log('🎉 [UID Backfill Migration Complete]');
  console.log(`  - Total docs scanned:  ${usersSnapshot.size}`);
  console.log(`  - Already had uid:     ${alreadyHasUidCount}`);
  console.log(`  - Successfully updated: ${backfilledCount}`);
  console.log(`  - Skipped / Unresolved: ${skippedCount}`);
  console.log('======================================================\n');
}

if (require.main === module) {
  runUidBackfill()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('Migration failed:', err);
      process.exit(1);
    });
}

module.exports = { runUidBackfill };
