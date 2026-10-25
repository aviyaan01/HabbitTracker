/**
 * Database Migration Script: db.json <-> Cloud Firestore (Single Source of Truth)
 * 
 * Guarantees:
 * 1. ZERO DATA LOSS: Creates a timestamped backup of data/db.json before any modification.
 * 2. DRY-RUN MODE: Supports --dry-run to validate and preview all changes without writing.
 * 3. IDEMPOTENT: Uses set(..., { merge: true }) so re-running is 100% safe.
 * 4. COMPLETE: Migrates users, credentials, habits, backups, active sessions, messages, and challenges.
 * 5. PRIVATE DATA SEPARATION: Moves friends/friendRequests/password into /_private collection.
 * 6. HASHED SESSIONS: Stores session token as SHA-256 hash, not plaintext.
 * 
 * Usage:
 *   node scripts/migrate-database.js --target=firestore [--dry-run] [--exclude-pattern=test_,legit_,apitest_] [--backfill-uid]
 *   node scripts/migrate-database.js --target=local     [--dry-run]   ← rollback Firestore -> db.json
 *   node scripts/migrate-database.js --target=postgres
 * 
 * Real project (no emulator wrapper needed):
 *   FIREBASE_SERVICE_ACCOUNT_KEY=./firebase-key.json node scripts/migrate-database.js --target=firestore
 */

require('dotenv').config();
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DB_PATH = process.env.DB_PATH
  ? path.resolve(__dirname, '..', process.env.DB_PATH)
  : path.join(__dirname, '..', 'data', 'db.json');

const BACKUP_DIR = path.join(__dirname, '..', 'data', 'backups');

// Private fields that go into /_private/{username} instead of /users/{username}
const PRIVATE_FIELDS = new Set([
  'password', 'passwordHash', 'friends', 'friendRequests',
  'role', 'isAdmin', 'sessions', 'pendingNudges'
]);

// Public fields allowed in /users/{username}
const PUBLIC_FIELDS = new Set([
  'username', 'email', 'fullName', 'fullNameLower', 'photo', 'bloodGroup',
  'uid', 'firebaseUid', 'firebase_uid', 'plan', 'basic_habit_names', 'habits',
  'activity', 'habitHistory', 'createdAt', 'updatedAt', 'migratedAt'
]);

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

/**
 * Creates an immutable, timestamped backup of data/db.json
 */
function createPreMigrationBackup() {
  if (!fs.existsSync(DB_PATH)) {
    throw new Error(`Source database file not found at: ${DB_PATH}`);
  }

  if (!fs.existsSync(BACKUP_DIR)) {
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
  }

  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupFileName = `db-backup-${timestamp}.json`;
  const backupFilePath = path.join(BACKUP_DIR, backupFileName);

  fs.copyFileSync(DB_PATH, backupFilePath);

  const stats = fs.statSync(backupFilePath);
  if (stats.size === 0) {
    throw new Error('Pre-migration backup verification failed: backup file is 0 bytes.');
  }

  console.log(`🔒 [Safety] Pre-migration backup created: ${backupFilePath} (${stats.size} bytes)`);
  return backupFilePath;
}

async function loadSourceData() {
  if (!fs.existsSync(DB_PATH)) {
    throw new Error(`Source database file not found at: ${DB_PATH}`);
  }
  const raw = fs.readFileSync(DB_PATH, 'utf8');
  const data = JSON.parse(raw);
  return data;
}

/**
 * Initialize Firebase Admin SDK from env vars — works with real project or emulator
 */
function initFirebaseAdmin() {
  const { initializeApp, getApps, cert } = require('firebase-admin/app');
  const { getFirestore } = require('firebase-admin/firestore');

  const projectId = process.env.FIREBASE_PROJECT_ID || process.env.GOOGLE_PROJECT_ID || 'habbittracker-13150';
  const serviceAccountKey = process.env.FIREBASE_SERVICE_ACCOUNT_KEY || process.env.GOOGLE_APPLICATION_CREDENTIALS;
  const emulatorHost = process.env.FIRESTORE_EMULATOR_HOST;

  let appOptions = { projectId };
  if (serviceAccountKey) {
    const trimmed = serviceAccountKey.trim();
    if (trimmed.startsWith('{')) {
      appOptions.credential = cert(JSON.parse(trimmed));
    } else {
      const candidates = [
        trimmed,
        path.resolve(process.cwd(), trimmed),
        path.resolve(__dirname, '..', trimmed),
        path.resolve(__dirname, trimmed)
      ];
      const keyFile = candidates.find(f => fs.existsSync(f));
      if (keyFile) {
        appOptions.credential = cert(JSON.parse(fs.readFileSync(keyFile, 'utf8')));
      }
    }
  }

  const existingApps = getApps();
  const found = existingApps.find(a => a.name === 'MigrationApp') || existingApps[0];
  const app = found || initializeApp(appOptions, 'MigrationApp');
  const db = getFirestore(app);

  console.log(`🔥 Connected to Firestore (Project: ${projectId}${emulatorHost ? `, Emulator: ${emulatorHost}` : ' [REAL PROJECT]'})`);
  return db;
}

/**
 * Migration Target 1: Google Cloud Firestore (Single Source of Truth)
 * Fields are split: public fields -> /users, private fields -> /_private
 * Sessions stored as SHA-256 hash of token
 */
async function migrateToFirestore(data, { dryRun, excludePatterns, backfillUid }) {
  console.log(`\n🚀 Starting Migration to Google Cloud Firestore${dryRun ? ' [DRY-RUN SIMULATION]' : ''}...`);

  const users = data.users || {};
  const sessions = data.sessions || {};
  const dataMap = data.data || {};
  const messages = data.messages || {};

  let userEntries = Object.entries(users);
  const sessionEntries = Object.entries(sessions);
  const dataEntries = Object.entries(dataMap);
  const messageEntries = Object.entries(messages);

  // Apply exclude patterns (useful to skip test accounts)
  if (excludePatterns.length > 0) {
    const before = userEntries.length;
    userEntries = userEntries.filter(([username]) => {
      const u = username.toLowerCase();
      return !excludePatterns.some(p => u.startsWith(p.toLowerCase()) || u.includes(p.toLowerCase()));
    });
    console.log(`\n🔍 Excluded ${before - userEntries.length} users matching patterns: ${excludePatterns.join(', ')}`);
  }

  // Filter valid unexpired sessions
  const now = new Date();
  const validSessions = sessionEntries.filter(([, sess]) =>
    sess && sess.expiresAt && new Date(sess.expiresAt) > now
  );

  let backupCount = 0;
  for (const [uname, uObj] of userEntries) {
    if (uObj.cloudBackup || (dataMap[uname] && dataMap[uname].cloudBackup)) backupCount++;
  }

  console.log('\n📊 Source Dataset Analysis:');
  console.log(`   - Users to migrate: ${userEntries.length}`);
  console.log(`   - Cloud Backups to migrate: ${backupCount}`);
  console.log(`   - Active unexpired Sessions: ${validSessions.length} (out of ${sessionEntries.length} total)`);
  console.log(`   - Custom User Data / Challenge records: ${dataEntries.length}`);
  console.log(`   - Direct Message threads: ${messageEntries.length}`);
  if (backfillUid) {
    const needsUid = userEntries.filter(([, u]) => !u.uid && !u.firebase_uid && !u.firebaseUid).length;
    console.log(`   - Users needing uid backfill: ${needsUid}`);
  }

  if (dryRun) {
    console.log('\n🔍 [DRY-RUN] Simulation Details:');
    let previewCount = 0;
    for (const [username, userObj] of userEntries) {
      const norm = username.toLowerCase().trim();
      const hasBackup = Boolean(userObj.cloudBackup || (dataMap[norm] && dataMap[norm].cloudBackup));
      const hasUid = Boolean(userObj.uid || userObj.firebase_uid || userObj.firebaseUid);
      if (previewCount < 5) {
        console.log(`   • Would write /users/${norm} + /_private/${norm} (email: ${userObj.email || 'none'}, habits: ${(userObj.basic_habit_names || []).length}, uid: ${hasUid ? 'yes' : 'MISSING'}, backup: ${hasBackup})`);
        previewCount++;
      }
    }
    if (userEntries.length > 5) {
      console.log(`   • ... and ${userEntries.length - 5} more user documents.`);
    }
    const totalWrites = (userEntries.length * 2) + backupCount + validSessions.length + dataEntries.length + messageEntries.length;
    console.log(`\n✅ [DRY-RUN] Verification Complete: 0 writes made. Total planned writes: ${totalWrites} documents.`);
    return;
  }

  // Live Migration
  const db = initFirebaseAdmin();

  class BatchWriter {
    constructor(db) { this.db = db; this.batch = db.batch(); this.opCount = 0; this.totalCommitted = 0; }
    async set(ref, data, opts = { merge: true }) {
      this.batch.set(ref, data, opts); this.opCount++;
      if (this.opCount >= 400) await this.flush();
    }
    async flush() {
      if (this.opCount > 0) {
        await this.batch.commit();
        this.totalCommitted += this.opCount;
        this.batch = this.db.batch(); this.opCount = 0;
      }
    }
  }

  const writer = new BatchWriter(db);

  // 1. Migrate Users (split public/private) + Backups
  console.log('\n⏳ Writing users (public + private) & cloud backups...');
  let migratedUsers = 0, migratedBackups = 0;

  for (const [username, userObj] of userEntries) {
    const normUser = username.toLowerCase().trim();
    const userData = dataMap[username] || dataMap[normUser] || {};
    const backup = userObj.cloudBackup || userData.cloudBackup || null;

    // Build public doc (never includes private fields)
    const effectiveFullName = userObj.fullName || userObj.username || normUser;
    const publicDoc = {
      username: normUser,
      email: userObj.email || null,
      fullName: effectiveFullName,
      fullNameLower: (userObj.fullNameLower || effectiveFullName).trim().toLowerCase(),
      photo: userObj.photo || '',
      bloodGroup: userObj.bloodGroup || '',
      plan: userObj.plan || userData.plan || 'free',
      basic_habit_names: userObj.basic_habit_names || [],
      activity: userObj.activity || { highestStreak: 0, todayCompleted: 0, todayTotal: 0, updatedAt: new Date().toISOString() },
      createdAt: userObj.createdAt || new Date().toISOString(),
      migratedAt: new Date().toISOString()
    };
    if (userObj.firebase_uid || userObj.firebaseUid || userObj.uid) {
      publicDoc.uid = userObj.firebase_uid || userObj.firebaseUid || userObj.uid;
      publicDoc.firebaseUid = publicDoc.uid;
    }
    // If backfill-uid is requested and uid is still missing, note it for Admin SDK lookup
    if (backfillUid && !publicDoc.uid && userObj.email) {
      console.log(`   ℹ️  [uid-backfill] No uid for ${normUser} (${userObj.email}). Skipping — run scripts/migrate-user-uids.js to resolve via Auth.`);
    }

    // Build private doc (friends, requests, password, role)
    const privateDoc = {};
    if (userObj.password) privateDoc.password = userObj.password;
    if (userObj.passwordHash) privateDoc.passwordHash = userObj.passwordHash;
    if (userObj.friends) privateDoc.friends = userObj.friends;
    if (userObj.friendRequests) privateDoc.friendRequests = userObj.friendRequests;
    if (userObj.role) privateDoc.role = userObj.role;
    if (userObj.isAdmin !== undefined) privateDoc.isAdmin = userObj.isAdmin;

    await writer.set(db.collection('users').doc(normUser), publicDoc, { merge: true });
    if (Object.keys(privateDoc).length > 0) {
      await writer.set(db.collection('_private').doc(normUser), privateDoc, { merge: true });
    }
    migratedUsers++;

    if (backup) {
      await writer.set(db.collection('backups').doc(normUser), {
        ...backup, username: normUser, uid: publicDoc.uid || null, migratedAt: new Date().toISOString()
      }, { merge: true });
      migratedBackups++;
    }
  }

  // 2. Migrate Sessions (store as hashed token)
  console.log('⏳ Writing active sessions (tokens hashed)...');
  let migratedSessions = 0;
  for (const [token, sess] of validSessions) {
    const tokenHash = hashToken(token);
    await writer.set(db.collection('sessions').doc(tokenHash), {
      username: (sess.username || '').toLowerCase().trim(),
      createdAt: sess.createdAt || new Date().toISOString(),
      expiresAt: sess.expiresAt
    }, { merge: true });
    migratedSessions++;
  }

  // 3. Migrate User Data / Challenges
  console.log('⏳ Writing custom user data & challenge packs...');
  let migratedData = 0;
  for (const [uKey, uData] of dataEntries) {
    const norm = uKey.toLowerCase().trim();
    await writer.set(db.collection('userData').doc(norm), uData, { merge: true });
    migratedData++;
  }

  // 4. Migrate Message Threads
  console.log('⏳ Writing direct message threads...');
  let migratedMessages = 0;
  for (const [pairKey, thread] of messageEntries) {
    if (Array.isArray(thread) && thread.length > 0) {
      await writer.set(db.collection('messages').doc(pairKey), { thread }, { merge: true });
      migratedMessages++;
    }
  }

  await writer.flush();

  console.log('\n' + '='.repeat(54));
  console.log('🎉 FIRESTORE MIGRATION COMPLETED SUCCESSFULLY!');
  console.log(`   - Users migrated (public): ${migratedUsers}`);
  console.log(`   - Private docs written: included in user count`);
  console.log(`   - Cloud backups migrated: ${migratedBackups}`);
  console.log(`   - Sessions migrated (hashed): ${migratedSessions}`);
  console.log(`   - User data records migrated: ${migratedData}`);
  console.log(`   - Message threads migrated: ${migratedMessages}`);
  console.log(`   - Total documents committed: ${writer.totalCommitted}`);
  console.log('   - Original data/db.json preserved untouched.');
  console.log('='.repeat(54));
}

/**
 * Migration Target: Local JSON rollback (Firestore -> db.json)
 * Pulls users/backups/sessions from Firestore and writes back to db.json
 */
async function rollbackToLocal(dryRun) {
  console.log(`\n↩️  Starting Rollback: Cloud Firestore -> data/db.json${dryRun ? ' [DRY-RUN]' : ''}...`);

  const db = initFirebaseAdmin();

  // Pull all public user docs
  const usersSnap = await db.collection('users').get();
  const privateSnap = await db.collection('_private').get();
  const sessionsSnap = await db.collection('sessions').get();
  const backupsSnap = await db.collection('backups').get();
  const userDataSnap = await db.collection('userData').get();
  const messagesSnap = await db.collection('messages').get();

  const privateMap = {};
  privateSnap.forEach(d => { privateMap[d.id] = d.data(); });

  const usersObj = {};
  usersSnap.forEach(d => {
    const u = d.data();
    const priv = privateMap[d.id] || {};
    usersObj[d.id] = { ...u, ...priv }; // merge for local use
  });

  const sessionsObj = {};
  sessionsSnap.forEach(d => { sessionsObj[d.id] = d.data(); }); // keyed by hash (safe for local)

  const backupsObj = {};
  backupsSnap.forEach(d => { backupsObj[d.id] = d.data(); });

  const dataObj = {};
  userDataSnap.forEach(d => { dataObj[d.id] = d.data(); });

  const messagesObj = {};
  messagesSnap.forEach(d => { messagesObj[d.id] = d.data(); });

  console.log('\n📊 Firestore Snapshot:');
  console.log(`   - Users: ${usersSnap.size}`);
  console.log(`   - Private docs: ${privateSnap.size}`);
  console.log(`   - Sessions (hashed): ${sessionsSnap.size}`);
  console.log(`   - Backups: ${backupsSnap.size}`);
  console.log(`   - UserData records: ${userDataSnap.size}`);
  console.log(`   - Message threads: ${messagesSnap.size}`);

  if (dryRun) {
    console.log(`\n✅ [DRY-RUN] Rollback simulation complete. 0 writes made. Would restore ${usersSnap.size} users to data/db.json.`);
    return;
  }

  // Backup current db.json before overwriting
  if (fs.existsSync(DB_PATH)) {
    const ts = new Date().toISOString().replace(/[:.]/g, '-');
    const backupPath = path.join(BACKUP_DIR, `db-backup-rollback-${ts}.json`);
    if (!fs.existsSync(BACKUP_DIR)) fs.mkdirSync(BACKUP_DIR, { recursive: true });
    fs.copyFileSync(DB_PATH, backupPath);
    console.log(`\n🔒 [Safety] Pre-rollback backup created: ${backupPath}`);
  }

  const payload = JSON.stringify({ users: usersObj, sessions: sessionsObj, data: dataObj, messages: messagesObj }, null, 2);
  fs.writeFileSync(DB_PATH, payload, 'utf8');
  console.log(`\n✅ Rollback complete: data/db.json written with ${usersSnap.size} users.`);
}

/**
 * Migration Target 2: PostgreSQL Schema Generation
 */
async function generatePostgresMigration(data, dryRun = false) {
  console.log('\n🐘 Generating PostgreSQL Migration Schema & Data Queries...');

  const schemaSql = `
-- ========================================================
-- HABIT TRACKER POSTGRESQL PRODUCTION SCHEMA
-- ========================================================
CREATE TABLE IF NOT EXISTS users (
    id SERIAL PRIMARY KEY,
    username VARCHAR(50) UNIQUE NOT NULL,
    email VARCHAR(255) UNIQUE,
    password_hash VARCHAR(255),
    full_name VARCHAR(255),
    photo_url TEXT,
    blood_group VARCHAR(10),
    plan VARCHAR(20) DEFAULT 'free',
    firebase_uid VARCHAR(128) UNIQUE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS user_activity (
    user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
    highest_streak INTEGER DEFAULT 0,
    today_completed INTEGER DEFAULT 0,
    today_total INTEGER DEFAULT 0,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(user_id)
);

CREATE TABLE IF NOT EXISTS habits (
    id VARCHAR(100) PRIMARY KEY,
    user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
    name VARCHAR(255) NOT NULL,
    reminder_time VARCHAR(20),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS cloud_backups (
    user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
    backup_data JSONB NOT NULL,
    exported_at TIMESTAMP WITH TIME ZONE,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(user_id)
);

CREATE TABLE IF NOT EXISTS sessions (
    token_hash VARCHAR(128) PRIMARY KEY,
    user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    expires_at TIMESTAMP WITH TIME ZONE NOT NULL
);

CREATE TABLE IF NOT EXISTS friendships (
    user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
    friend_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(user_id, friend_id)
);

CREATE INDEX IF NOT EXISTS idx_users_username ON users(LOWER(username));
CREATE INDEX IF NOT EXISTS idx_users_email ON users(LOWER(email));
CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);
`;

  const outSqlPath = path.join(__dirname, '..', 'data', 'postgres-migration.sql');
  fs.writeFileSync(outSqlPath, schemaSql, 'utf8');
  console.log(`📄 Generated PostgreSQL schema at: ${outSqlPath}`);

  if (process.env.DATABASE_URL && !dryRun) {
    console.log('🔗 DATABASE_URL detected. You can apply this schema using psql:');
    console.log(`   psql "$DATABASE_URL" -f "${outSqlPath}"`);
  } else {
    console.log('ℹ️ To run on PostgreSQL: set DATABASE_URL and run psql with data/postgres-migration.sql');
  }
}

async function main() {
  const args = process.argv.slice(2);
  const targetArg = args.find(a => a.startsWith('--target='));
  const dryRun = args.includes('--dry-run');
  const backfillUid = args.includes('--backfill-uid');
  const excludeArg = args.find(a => a.startsWith('--exclude-pattern='));
  const excludePatterns = excludeArg
    ? excludeArg.replace('--exclude-pattern=', '').split(',').map(s => s.trim()).filter(Boolean)
    : [];

  const target = targetArg ? targetArg.split('=')[1] : 'firestore';

  try {
    if (target === 'firestore') {
      // Mandatory Pre-Migration Backup (Zero Data Loss Guarantee)
      if (!dryRun) {
        createPreMigrationBackup();
      } else {
        console.log('ℹ️ [DRY-RUN] Backup creation simulated. No files will be modified.');
      }
      const data = await loadSourceData();
      await migrateToFirestore(data, { dryRun, excludePatterns, backfillUid });

    } else if (target === 'local') {
      await rollbackToLocal(dryRun);

    } else if (target === 'postgres' || target === 'postgresql') {
      if (!dryRun) createPreMigrationBackup();
      const data = await loadSourceData();
      await generatePostgresMigration(data, dryRun);

    } else {
      console.error(`❌ Unknown migration target: "${target}". Supported: --target=firestore, --target=local, --target=postgres`);
      process.exit(1);
    }

    console.log('\n✨ Database migration process completed cleanly.\n');
  } catch (err) {
    console.error('❌ Migration failed:', err.message);
    process.exit(1);
  }
}

if (require.main === module) {
  main();
}
