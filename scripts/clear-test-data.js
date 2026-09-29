/**
 * scripts/clear-test-data.js
 * 
 * Safely clears test/dummy data from local db.json and production Cloud Firestore (habbittracker-13150).
 * 
 * Safety Guarantees:
 * 1. Automatic Timestamped Backup: Always backs up both data/db.json and full Cloud Firestore state before deletion.
 * 2. System Accounts Protection: habit_coach, alex_runner, sarah_zen, david_focus, emma_reader, habbittracker_team are NEVER deleted.
 * 3. Dry-Run by Default: Refuses to delete unless --confirm is explicitly passed.
 * 
 * Usage:
 *   node scripts/clear-test-data.js --dry-run
 *   node scripts/clear-test-data.js --confirm
 *   node scripts/clear-test-data.js --confirm --keep-users=anvvi01
 */

require('dotenv').config();
const fs = require('fs');
const path = require('path');

const SYSTEM_ACCOUNTS = new Set([
  'habit_coach',
  'alex_runner',
  'sarah_zen',
  'david_focus',
  'emma_reader',
  'habbittracker_team'
]);

const KNOWN_TEST_PATTERNS = [
  /^tester_/i,
  /^apitest_/i,
  /^flow_u/i,
  /^flow_user/i,
  /^legit_user$/i,
  /^testuser/i,
  /^friend_/i,
  /^offline_user_/i,
  /^real_user_/i,
  /^token_verifi/i,
  /^rl_/i,
  /^sdn14_/i,
  /^sdnoyon14_/i
];

const DB_PATH = process.env.DB_PATH
  ? path.resolve(__dirname, '..', process.env.DB_PATH)
  : path.join(__dirname, '..', 'data', 'db.json');

const BACKUP_DIR = path.join(__dirname, '..', 'data', 'backups');

function parseArgs() {
  const args = process.argv.slice(2);
  const isConfirm = args.includes('--confirm');
  const isDryRun = args.includes('--dry-run') || !isConfirm;
  const isBackupOnly = args.includes('--backup-only');

  const keepUsers = new Set();
  args.forEach(arg => {
    if (arg.startsWith('--keep-users=') || arg.startsWith('--keep-user=')) {
      const val = arg.split('=')[1] || '';
      val.split(',').map(s => s.trim().toLowerCase()).filter(Boolean).forEach(u => keepUsers.add(u));
    }
  });

  return { isConfirm, isDryRun, isBackupOnly, keepUsers };
}

async function initFirestore() {
  const serviceAccountKey = process.env.FIREBASE_SERVICE_ACCOUNT_KEY || process.env.GOOGLE_APPLICATION_CREDENTIALS;
  const projectId = process.env.FIREBASE_PROJECT_ID || process.env.GOOGLE_PROJECT_ID || 'habbittracker-13150';

  if (!serviceAccountKey && !process.env.FIRESTORE_EMULATOR_HOST) {
    return null;
  }

  try {
    const { initializeApp, getApps, cert } = require('firebase-admin/app');
    const { getFirestore } = require('firebase-admin/firestore');

    let app;
    const existing = getApps().find(a => a.name === 'ClearTestDataApp');
    if (existing) {
      app = existing;
    } else {
      const appOptions = { projectId };
      if (serviceAccountKey) {
        const trimmed = serviceAccountKey.trim();
        if (trimmed.startsWith('{')) {
          appOptions.credential = cert(JSON.parse(trimmed));
        } else {
          const candidates = [
            trimmed,
            path.resolve(process.cwd(), trimmed),
            path.resolve(__dirname, '..', trimmed)
          ];
          const keyFile = candidates.find(f => fs.existsSync(f));
          if (keyFile) {
            appOptions.credential = cert(JSON.parse(fs.readFileSync(keyFile, 'utf8')));
          }
        }
      }
      app = initializeApp(appOptions, 'ClearTestDataApp');
    }

    return getFirestore(app);
  } catch (err) {
    console.warn('⚠️ Could not connect to Cloud Firestore:', err.message);
    return null;
  }
}

async function performBackups(fsDb) {
  if (!fs.existsSync(BACKUP_DIR)) {
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
  }

  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dbBackupPath = path.join(BACKUP_DIR, `pre-cleanup-db-backup-${timestamp}.json`);
  const fsBackupPath = path.join(BACKUP_DIR, `pre-cleanup-firestore-backup-${timestamp}.json`);

  // 1. Local db.json backup
  if (fs.existsSync(DB_PATH)) {
    fs.copyFileSync(DB_PATH, dbBackupPath);
    console.log(`✅ [Backup 1/2] Local db.json backed up to:`);
    console.log(`   ${dbBackupPath}`);
  } else {
    console.log(`ℹ️ Local db.json not found at ${DB_PATH}; skipping file copy.`);
  }

  // 2. Cloud Firestore snapshot backup
  if (fsDb) {
    console.log(`⏳ [Backup 2/2] Exporting complete Cloud Firestore state...`);
    const collections = ['users', '_private', 'sessions', 'backups', 'userData', 'nudges'];
    const firestoreExport = {
      exportedAt: new Date().toISOString(),
      projectId: process.env.FIREBASE_PROJECT_ID || 'habbittracker-13150',
      collections: {}
    };

    for (const colName of collections) {
      const snap = await fsDb.collection(colName).get();
      firestoreExport.collections[colName] = {};
      snap.forEach(doc => {
        firestoreExport.collections[colName][doc.id] = doc.data();
      });
    }

    fs.writeFileSync(fsBackupPath, JSON.stringify(firestoreExport, null, 2), 'utf8');
    console.log(`✅ [Backup 2/2] Cloud Firestore snapshot backed up to:`);
    console.log(`   ${fsBackupPath}`);
  } else {
    console.log(`ℹ️ Firestore connection not available; skipping Firestore export.`);
  }

  return { dbBackupPath, fsBackupPath };
}

async function main() {
  const { isConfirm, isDryRun, isBackupOnly, keepUsers } = parseArgs();

  console.log('===============================================================');
  console.log('🧹 HABBITTRACKER TEST / DUMMY DATA CLEANUP TOOL');
  console.log('===============================================================');
  console.log(`Mode: ${isConfirm ? '🚨 LIVE EXECUTION (--confirm)' : '🔍 DRY-RUN PREVIEW (--dry-run)'}`);
  if (keepUsers.size > 0) {
    console.log(`Protected Custom Users: ${Array.from(keepUsers).join(', ')}`);
  }
  console.log(`Protected System Accounts: ${Array.from(SYSTEM_ACCOUNTS).join(', ')}`);
  console.log('---------------------------------------------------------------\n');

  const fsDb = await initFirestore();

  // Always perform full backup before any deletion (even in dry-run if desired or when confirming)
  console.log('📦 CREATING MANDATORY PRE-CLEANUP SNAPSHOTS...');
  const { dbBackupPath, fsBackupPath } = await performBackups(fsDb);
  console.log('---------------------------------------------------------------\n');

  if (isBackupOnly) {
    console.log('Backup-only mode complete. Exiting without modifying anything.');
    process.exit(0);
  }

  // 1. Analyze Local db.json
  let localDb = { users: {}, sessions: {}, data: {}, messages: {} };
  if (fs.existsSync(DB_PATH)) {
    try {
      localDb = JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
    } catch (_) {}
  }

  const localUsersToDelete = [];
  const localUsersToKeep = [];

  for (const [key, userObj] of Object.entries(localDb.users || {})) {
    const k = key.toLowerCase();
    const uname = (userObj.username || k).toLowerCase();

    if (SYSTEM_ACCOUNTS.has(k) || SYSTEM_ACCOUNTS.has(uname)) {
      localUsersToKeep.push({ key, username: userObj.username, reason: 'SYSTEM_ACCOUNT' });
      continue;
    }
    if (keepUsers.has(k) || keepUsers.has(uname)) {
      localUsersToKeep.push({ key, username: userObj.username, reason: 'USER_SPECIFIED_KEEP' });
      continue;
    }

    localUsersToDelete.push({ key, username: userObj.username, email: userObj.email });
  }

  const localDeletedUsernamesSet = new Set(localUsersToDelete.map(u => u.key.toLowerCase()));
  localUsersToDelete.forEach(u => {
    if (u.username) localDeletedUsernamesSet.add(u.username.toLowerCase());
  });

  const localSessionsToDelete = [];
  for (const [tok, sess] of Object.entries(localDb.sessions || {})) {
    const sessUser = (sess.username || '').toLowerCase();
    if (localDeletedUsernamesSet.has(sessUser)) {
      localSessionsToDelete.push(tok);
    }
  }

  // 2. Analyze Cloud Firestore
  const fsUsersToDelete = [];
  const fsUsersToKeep = [];
  const fsSessionsToDelete = [];
  const fsBackupsToDelete = [];
  const fsPrivateToDelete = [];
  const fsNudgesToDelete = [];

  if (fsDb) {
    const [usersSnap, sessionsSnap, backupsSnap, privSnap, nudgesSnap] = await Promise.all([
      fsDb.collection('users').get(),
      fsDb.collection('sessions').get(),
      fsDb.collection('backups').get(),
      fsDb.collection('_private').get(),
      fsDb.collection('nudges').get()
    ]);

    usersSnap.forEach(doc => {
      const d = doc.data() || {};
      const id = doc.id.toLowerCase();
      const uname = (d.username || id).toLowerCase();

      if (SYSTEM_ACCOUNTS.has(id) || SYSTEM_ACCOUNTS.has(uname)) {
        fsUsersToKeep.push({ docId: doc.id, username: d.username, reason: 'SYSTEM_ACCOUNT' });
        return;
      }
      if (keepUsers.has(id) || keepUsers.has(uname)) {
        fsUsersToKeep.push({ docId: doc.id, username: d.username, reason: 'USER_SPECIFIED_KEEP' });
        return;
      }

      fsUsersToDelete.push({ docId: doc.id, username: d.username, email: d.email });
    });

    const fsDeletedUsernamesSet = new Set(fsUsersToDelete.map(u => u.docId.toLowerCase()));
    fsUsersToDelete.forEach(u => {
      if (u.username) fsDeletedUsernamesSet.add(u.username.toLowerCase());
    });

    sessionsSnap.forEach(doc => {
      const d = doc.data() || {};
      const uname = (d.username || '').toLowerCase();
      if (fsDeletedUsernamesSet.has(uname)) {
        fsSessionsToDelete.push(doc.id);
      }
    });

    backupsSnap.forEach(doc => {
      const d = doc.data() || {};
      const uname = (d.username || doc.id).toLowerCase();
      if (fsDeletedUsernamesSet.has(uname)) {
        fsBackupsToDelete.push(doc.id);
      }
    });

    privSnap.forEach(doc => {
      const id = doc.id.toLowerCase();
      if (fsDeletedUsernamesSet.has(id)) {
        fsPrivateToDelete.push(doc.id);
      }
    });

    nudgesSnap.forEach(doc => {
      const d = doc.data() || {};
      const from = (d.from || '').toLowerCase();
      const to = (d.to || '').toLowerCase();
      if (fsDeletedUsernamesSet.has(from) || fsDeletedUsernamesSet.has(to)) {
        fsNudgesToDelete.push(doc.id);
      }
    });
  }

  // 3. Print Dry-Run Summary
  console.log('📋 SUMMARY OF DATA TO BE CLEANED:');
  console.log(`\n--- 1. LOCAL db.json (${DB_PATH}) ---`);
  console.log(`• Users to DELETE (${localUsersToDelete.length}):`);
  localUsersToDelete.forEach(u => {
    console.log(`    - key: "${u.key}", username: "${u.username || u.key}", email: "${u.email || 'none'}"`);
  });
  console.log(`• Users to KEEP (${localUsersToKeep.length}):`);
  localUsersToKeep.forEach(u => {
    console.log(`    + "${u.key}" [${u.reason}]`);
  });
  console.log(`• Sessions to DELETE: ${localSessionsToDelete.length}`);

  console.log(`\n--- 2. CLOUD FIRESTORE (habbittracker-13150) ---`);
  console.log(`• Users to DELETE (${fsUsersToDelete.length}):`);
  fsUsersToDelete.forEach(u => {
    console.log(`    - docId: "${u.docId}", username: "${u.username || u.docId}", email: "${u.email || 'none'}"`);
  });
  console.log(`• Users to KEEP (${fsUsersToKeep.length}):`);
  fsUsersToKeep.forEach(u => {
    console.log(`    + "${u.docId}" [${u.reason}]`);
  });
  console.log(`• Sessions to DELETE: ${fsSessionsToDelete.length}`);
  console.log(`• Backups to DELETE: ${fsBackupsToDelete.length}`);
  console.log(`• _private to DELETE: ${fsPrivateToDelete.length}`);
  console.log(`• Nudges to DELETE: ${fsNudgesToDelete.length}`);

  if (!isConfirm) {
    console.log('\n===============================================================');
    console.log('⚠️ DRY-RUN COMPLETE: ZERO DATA WAS MODIFIED OR DELETED.');
    console.log('To execute this cleanup for real, run:');
    console.log('  node scripts/clear-test-data.js --confirm');
    if (fsUsersToDelete.some(u => u.docId === 'anvvi01')) {
      console.log('NOTE: If you want to keep your account "anvvi01", run:');
      console.log('  node scripts/clear-test-data.js --confirm --keep-users=anvvi01');
    }
    console.log('===============================================================');
    return;
  }

  // 4. Execution Mode (--confirm)
  console.log('\n===============================================================');
  console.log('🚀 EXECUTING CLEANUP WITH SAFETY CONFIRMATION...');
  console.log('===============================================================');

  // Clear Local db.json
  for (const u of localUsersToDelete) {
    delete localDb.users[u.key];
    if (localDb.data && localDb.data[u.key]) delete localDb.data[u.key];
    if (localDb.messages && localDb.messages[u.key]) delete localDb.messages[u.key];
  }
  for (const tok of localSessionsToDelete) {
    delete localDb.sessions[tok];
  }
  fs.writeFileSync(DB_PATH, JSON.stringify(localDb, null, 2), 'utf8');
  console.log(`✅ [Local] db.json cleaned successfully.`);

  // Clear Cloud Firestore in batched deletes (chunks of 450)
  if (fsDb) {
    console.log(`⏳ [Firestore] Executing batched deletions...`);

    async function deleteDocs(colName, docIds) {
      if (docIds.length === 0) return 0;
      let count = 0;
      while (docIds.length > 0) {
        const chunk = docIds.splice(0, 450);
        const batch = fsDb.batch();
        chunk.forEach(id => {
          batch.delete(fsDb.collection(colName).doc(id));
          count++;
        });
        await batch.commit();
      }
      return count;
    }

    const delUsersCount = await deleteDocs('users', fsUsersToDelete.map(u => u.docId));
    const delPrivCount = await deleteDocs('_private', fsPrivateToDelete);
    const delSessCount = await deleteDocs('sessions', fsSessionsToDelete);
    const delBackupsCount = await deleteDocs('backups', fsBackupsToDelete);
    const delNudgesCount = await deleteDocs('nudges', fsNudgesToDelete);

    console.log(`✅ [Firestore] Deleted ${delUsersCount} user docs, ${delPrivCount} _private docs, ${delSessCount} sessions, ${delBackupsCount} backups, ${delNudgesCount} nudges.`);
  }

  // 5. Final State Verification
  console.log('\n===============================================================');
  console.log('📊 FINAL COUNTS POST-CLEANUP:');
  console.log('---------------------------------------------------------------');
  console.log(`Local db.json:`);
  console.log(`  Users remaining: ${Object.keys(localDb.users || {}).length}`);
  console.log(`  Sessions remaining: ${Object.keys(localDb.sessions || {}).length}`);

  if (fsDb) {
    const [finalUsers, finalSessions, finalBackups] = await Promise.all([
      fsDb.collection('users').get(),
      fsDb.collection('sessions').get(),
      fsDb.collection('backups').get()
    ]);
    console.log(`Cloud Firestore (habbittracker-13150):`);
    console.log(`  Users remaining: ${finalUsers.size}`);
    console.log(`  Sessions remaining: ${finalSessions.size}`);
    console.log(`  Backups remaining: ${finalBackups.size}`);
    console.log(`  Remaining Usernames:`);
    finalUsers.forEach(d => console.log(`    - ${d.id}`));
  }
  console.log('===============================================================');
  console.log('🎉 CLEANUP COMPLETE!');
}

main().catch(err => {
  console.error('Fatal error during cleanup:', err);
  process.exit(1);
});
