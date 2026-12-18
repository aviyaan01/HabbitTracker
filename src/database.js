const fs = require('fs');
const fsPromises = fs.promises;
const path = require('path');
const crypto = require('crypto');
const { logger } = require('./logger');

/**
 * Unified Database Adapter for HabbitTracker
 * 
 * Production Single Source of Truth: Google Cloud Firestore (via Firebase Admin SDK)
 * Local-Development Adapter: Non-blocking asynchronous in-memory engine with atomic db.json persistence
 * 
 * Configured via environment variable:
 *   DB_STORAGE_MODE=firestore  -> Enforces Cloud Firestore
 *   DB_STORAGE_MODE=local      -> Enforces Local JSON file (data/db.json)
 *   (default / unset)          -> Auto-detects: uses Firestore if credentials/emulator exist, else local
 */

function extractSafeFirebaseUid(obj, fallbackUsername = '') {
  if (!obj) return null;
  const raw = obj.firebase_uid || obj.firebaseUid || obj.uid || null;
  if (!raw) return null;
  const str = String(raw).trim();
  const uname = String(obj.username || fallbackUsername || '').trim().toLowerCase();
  if (!str || str.toLowerCase() === uname || str === 'null' || str === 'undefined') {
    return null;
  }
  return str;
}

// NOTE: Centralized in src/reserved-usernames.js (kept in sync with firestore.rules isReservedUsername())
const { SYSTEM_ACCOUNTS, isSystemAccount, isReservedUsername, isPrototypePollutionKey } = require('./reserved-usernames');

const PROTECTED_USER_FIELDS = new Set([
  'plan',
  'role',
  'isAdmin',
  'emailVerified',
  'firebaseUid',
  'firebase_uid',
  'uid',
  'googleSub',
  'isDeleted',
  'deletedAt',
  'deletionScheduledAt',
  'authProvider',
  'friends',
  'friendRequests',
  'sentFriendRequests',
  'blockedUsers',
  'pendingNudges',
  'createdAt'
]);

const UNSAFE_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function stripProtectedUserFields(patch) {
  if (!patch || typeof patch !== 'object') return {};
  const clean = {};
  for (const [k, v] of Object.entries(patch)) {
    if (UNSAFE_OBJECT_KEYS.has(k) || PROTECTED_USER_FIELDS.has(k)) continue;
    clean[k] = v;
  }
  return clean;
}

class DatabaseAdapter {
  constructor() {
    this.mode = 'async-local'; // 'firestore' or 'async-local'
    this.firestore = null;
    this.dataPath = process.env.DB_PATH
      ? path.resolve(__dirname, '..', process.env.DB_PATH)
      : path.join(__dirname, '..', 'data', 'db.json');
    this.memoryCache = {
      users: new Map(),
      sessions: new Map(),
      backups: new Map(),
      messages: new Map(),
      nudges: new Map(),
      data: new Map(),
      usage: new Map(),
      webhookEvents: new Map(),
      loginAttempts: new Map(),
      messageEvidence: new Map(),
      adminAudit: [],
      orders: new Map(),
      coupons: new Map()
    };
    this._messagePairLocks = new Map();
    this._couponLocks = new Map();
    this._webhookClaimLocks = new Map();
    this._nowProvider = () => new Date();
    this.isInitialized = false;
    this.writeQueue = Promise.resolve();
  }

  async init() {
    if (this.isInitialized) return;

    const isProd = process.env.NODE_ENV === 'production';
    const storageMode = (process.env.DB_STORAGE_MODE || '').toLowerCase().trim();
    const serviceAccountKey = process.env.FIREBASE_SERVICE_ACCOUNT_KEY || process.env.GOOGLE_APPLICATION_CREDENTIALS;
    const projectId = process.env.FIREBASE_PROJECT_ID || process.env.GOOGLE_PROJECT_ID || 'habbittracker-13150';
    const emulatorHost = process.env.FIRESTORE_EMULATOR_HOST;

    if (isProd && (storageMode === 'local' || storageMode === 'async-local')) {
      throw new Error("FATAL: Local storage mode (db.json) is strictly prohibited in production (NODE_ENV=production). Google Cloud Firestore is required.");
    }

    const shouldAttemptFirestore = isProd || storageMode === 'firestore' || (
      storageMode !== 'local' && (serviceAccountKey || emulatorHost || process.env.K_SERVICE || process.env.FIREBASE_CONFIG)
    );

    if (shouldAttemptFirestore) {
      try {
        const { initializeApp, getApps, cert } = require('firebase-admin/app');
        const { getFirestore } = require('firebase-admin/firestore');

        let app;
        const existingApps = getApps();
        const found = existingApps.find(a => a.name === 'HabbitTrackerBackend');
        if (found) {
          app = found;
        } else {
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
          app = initializeApp(appOptions, 'HabbitTrackerBackend');
        }

        this.firestore = getFirestore(app);
        this.mode = 'firestore';
        logger.info('Connected to Cloud Firestore as Single Source of Truth', { projectId, emulatorHost: emulatorHost || null });
        this.isInitialized = true;
        return;
      } catch (err) {
        if (isProd || storageMode === 'firestore') {
          throw new Error(`Cloud Firestore required (DB_STORAGE_MODE=firestore or NODE_ENV=production) but initialization failed: ${err.message}`);
        }
        logger.warn('Firestore initialization note, falling back to Asynchronous Storage Adapter', { error: err.message });
      }
    }

    if (isProd) {
      throw new Error('FATAL: Refusing to initialize local db.json storage in production environment (NODE_ENV=production).');
    }

    // Initialize Local Asynchronous Storage Engine with In-Memory Index (Local dev fallback)
    await this.initAsyncStorage();
    this.mode = 'async-local';
    logger.info('Initialized Local Asynchronous Storage Adapter (db.json fallback, Zero Blocking I/O)');
    this.isInitialized = true;
  }

  async initAsyncStorage() {
    const dir = path.dirname(this.dataPath);
    try {
      await fsPromises.mkdir(dir, { recursive: true });
    } catch (_) {}

    try {
      const raw = await fsPromises.readFile(this.dataPath, 'utf8');
      const parsed = JSON.parse(raw || '{}');
      if (parsed.users) {
        for (const [k, v] of Object.entries(parsed.users)) {
          this.memoryCache.users.set(k.toLowerCase(), v);
          if (v && v.username && v.username.toLowerCase() !== k.toLowerCase()) {
            this.memoryCache.users.set(v.username.toLowerCase(), v);
          }
        }
      }
      if (parsed.sessions) {
        for (const [k, v] of Object.entries(parsed.sessions)) {
          this.memoryCache.sessions.set(k, v);
        }
      }
      if (parsed.data) {
        for (const [k, v] of Object.entries(parsed.data)) {
          this.memoryCache.data.set(k.toLowerCase(), v);
        }
      }
      if (parsed.messages) {
        for (const [k, v] of Object.entries(parsed.messages)) {
          this.memoryCache.messages.set(k, v);
        }
      }
      if (parsed.backups) {
        for (const [k, v] of Object.entries(parsed.backups)) {
          this.memoryCache.backups.set(k.toLowerCase(), v);
        }
      }
      if (parsed.usage) {
        for (const [k, v] of Object.entries(parsed.usage)) {
          this.memoryCache.usage.set(k, v);
        }
      }
      if (parsed.webhookEvents) {
        for (const [k, v] of Object.entries(parsed.webhookEvents)) {
          this.memoryCache.webhookEvents.set(k, v);
        }
      }
      if (parsed.loginAttempts) {
        for (const [k, v] of Object.entries(parsed.loginAttempts)) {
          this.memoryCache.loginAttempts.set(k.toLowerCase(), v);
        }
      }
      if (parsed.messageEvidence) {
        for (const [k, v] of Object.entries(parsed.messageEvidence)) {
          this.memoryCache.messageEvidence.set(k, v);
        }
      }
      if (Array.isArray(parsed.adminAudit)) {
        this.memoryCache.adminAudit = parsed.adminAudit.slice(-1000);
      }
      if (parsed.orders) {
        for (const [k, v] of Object.entries(parsed.orders)) {
          this.memoryCache.orders.set(k, v);
        }
      }
      if (parsed.coupons) {
        for (const [k, v] of Object.entries(parsed.coupons)) {
          this.memoryCache.coupons.set(k.toUpperCase(), v);
        }
      }
    } catch (err) {
      await this.persistAsync();
    }
  }

  // Non-blocking atomic persistence for local-dev adapter
  async persistAsync() {
    if (this.mode === 'firestore') return; // Firestore handles its own distributed persistence

    this.writeQueue = this.writeQueue
      .catch((queueErr) => {
        logger.warn('Previous write task warning', { error: queueErr ? queueErr.message : 'Unknown' });
      })
      .then(async () => {
        let tempPath = null;
        try {
          const usersObj = {};
          for (const [k, v] of this.memoryCache.users.entries()) usersObj[k] = v;

          const sessionsObj = {};
          for (const [k, v] of this.memoryCache.sessions.entries()) sessionsObj[k] = v;

          const dataObj = {};
          for (const [k, v] of this.memoryCache.data.entries()) dataObj[k] = v;

          const messagesObj = {};
          for (const [k, v] of this.memoryCache.messages.entries()) messagesObj[k] = v;

          const backupsObj = {};
          for (const [k, v] of this.memoryCache.backups.entries()) backupsObj[k] = v;

          const usageObj = {};
          for (const [k, v] of this.memoryCache.usage.entries()) usageObj[k] = v;

          const webhookEventsObj = {};
          for (const [k, v] of this.memoryCache.webhookEvents.entries()) webhookEventsObj[k] = v;

          const loginAttemptsObj = {};
          for (const [k, v] of this.memoryCache.loginAttempts.entries()) loginAttemptsObj[k] = v;

          const messageEvidenceObj = {};
          for (const [k, v] of this.memoryCache.messageEvidence.entries()) messageEvidenceObj[k] = v;

          const adminAuditArr = Array.isArray(this.memoryCache.adminAudit)
            ? this.memoryCache.adminAudit.slice(-1000)
            : [];

          const ordersObj = {};
          for (const [k, v] of this.memoryCache.orders.entries()) ordersObj[k] = v;

          const couponsObj = {};
          for (const [k, v] of this.memoryCache.coupons.entries()) couponsObj[k] = v;

          const payload = JSON.stringify({
            users: usersObj,
            sessions: sessionsObj,
            data: dataObj,
            messages: messagesObj,
            backups: backupsObj,
            usage: usageObj,
            webhookEvents: webhookEventsObj,
            loginAttempts: loginAttemptsObj,
            messageEvidence: messageEvidenceObj,
            adminAudit: adminAuditArr,
            orders: ordersObj,
            coupons: couponsObj
          }, null, 2);

          const dir = path.dirname(this.dataPath);
          await fsPromises.mkdir(dir, { recursive: true });
          tempPath = path.join(dir, `.tmp_${Date.now()}_${crypto.randomBytes(4).toString('hex')}.json`);
          await fsPromises.writeFile(tempPath, payload, 'utf8');

          let attempts = 0;
          while (attempts < 5) {
            try {
              await fsPromises.rename(tempPath, this.dataPath);
              tempPath = null;
              break;
            } catch (renameErr) {
              attempts++;
              if (renameErr.code === 'EPERM' || renameErr.code === 'EBUSY') {
                await new Promise(res => setTimeout(res, attempts * 40));
                if (attempts >= 5) {
                  await fsPromises.copyFile(tempPath, this.dataPath);
                  await fsPromises.unlink(tempPath).catch(() => {});
                  tempPath = null;
                  break;
                }
              } else {
                throw renameErr;
              }
            }
          }
        } catch (err) {
          logger.error('Asynchronous atomic write error', { error: err.message });
        } finally {
          if (tempPath) {
            await fsPromises.unlink(tempPath).catch(() => {});
          }
        }
      });

    return this.writeQueue;
  }

  getSnapshot() {
    const usersObj = {};
    for (const [k, v] of this.memoryCache.users.entries()) usersObj[k] = v;

    const sessionsObj = {};
    for (const [k, v] of this.memoryCache.sessions.entries()) sessionsObj[k] = v;

    const dataObj = {};
    for (const [k, v] of this.memoryCache.data.entries()) dataObj[k] = v;

    const messagesObj = {};
    for (const [k, v] of this.memoryCache.messages.entries()) messagesObj[k] = v;

    const backupsObj = {};
    for (const [k, v] of this.memoryCache.backups.entries()) backupsObj[k] = v;

    return {
      users: usersObj,
      sessions: sessionsObj,
      data: dataObj,
      messages: messagesObj,
      backups: backupsObj
    };
  }

  setSnapshot(dbObj) {
    if (!dbObj || typeof dbObj !== 'object') return;
    if (dbObj.users) {
      for (const [k, v] of Object.entries(dbObj.users)) {
        this.memoryCache.users.set(k.toLowerCase(), v);
        if (v && v.username && v.username.toLowerCase() !== k.toLowerCase()) {
          this.memoryCache.users.set(v.username.toLowerCase(), v);
        }
      }
    }
    if (dbObj.sessions) {
      for (const [k, v] of Object.entries(dbObj.sessions)) {
        this.memoryCache.sessions.set(k, v);
      }
    }
    if (dbObj.data) {
      for (const [k, v] of Object.entries(dbObj.data)) {
        this.memoryCache.data.set(k.toLowerCase(), v);
      }
    }
    if (dbObj.messages) {
      for (const [k, v] of Object.entries(dbObj.messages)) {
        this.memoryCache.messages.set(k, v);
      }
    }
    this.persistAsync();
  }

  // ==========================================
  // USER OPERATIONS
  // ==========================================
  async getUser(username, options = {}) {
    if (!username) return null;
    const key = username.toLowerCase().trim();
    const includeDeleted = options && options.includeDeleted === true;

    if (this.mode === 'firestore') {
      const [pubSnap, privSnap] = await Promise.all([
        this.firestore.collection('users').doc(key).get(),
        this.firestore.collection('_private').doc(key).get()
      ]);
      if (pubSnap.exists) {
        const pubData = pubSnap.data() || {};
        if (!includeDeleted && (pubData.isDeleted || pubData.deleted_at)) {
          return null;
        }
        return { ...pubData, ...(privSnap.exists ? privSnap.data() : {}) };
      }
      // Fallback query if document ID differs from username field
      const querySnap = await this.firestore.collection('users')
        .where('username', '==', key)
        .limit(1)
        .get();
      if (!querySnap.empty) {
        const doc = querySnap.docs[0];
        const pubData = doc.data() || {};
        if (!includeDeleted && (pubData.isDeleted || pubData.deleted_at)) {
          return null;
        }
        const privDoc = await this.firestore.collection('_private').doc(doc.id).get();
        return { ...pubData, ...(privDoc.exists ? privDoc.data() : {}) };
      }
      return null;
    }

    const direct = this.memoryCache.users.get(key);
    if (direct) {
      if (!includeDeleted && (direct.isDeleted || direct.deleted_at)) {
        return null;
      }
      return direct;
    }

    for (const u of this.memoryCache.users.values()) {
      if (u && u.username && u.username.toLowerCase().trim() === key) {
        if (!includeDeleted && (u.isDeleted || u.deleted_at)) {
          return null;
        }
        return u;
      }
    }
    return null;
  }

  async getUserByEmail(email, options = {}) {
    if (!email || !email.includes('@')) return null;
    const cleanEmail = email.toLowerCase().trim();
    const includeDeleted = options && options.includeDeleted === true;
    const verifiedOnly = !(options && options.verifiedOnly === false);

    if (this.mode === 'firestore') {
      // Parallel read: Query users collection by email AND check direct email document key simultaneously
      const [snap, directPubSnap, directPrivSnap] = await Promise.all([
        this.firestore.collection('users')
          .where('email', '==', cleanEmail)
          .limit(10)
          .get(),
        this.firestore.collection('users').doc(cleanEmail).get(),
        this.firestore.collection('_private').doc(cleanEmail).get()
      ]);

      if (directPubSnap.exists) {
        const u = directPubSnap.data() || {};
        const deleted = Boolean(u.isDeleted || u.deleted_at);
        if ((includeDeleted || !deleted) && (!verifiedOnly || u.emailVerified === true)) {
          return { ...u, ...(directPrivSnap.exists ? directPrivSnap.data() : {}) };
        }
      }

      if (!snap.empty) {
        for (const doc of snap.docs) {
          const u = doc.data() || {};
          if (!includeDeleted && (u.isDeleted || u.deleted_at)) continue;
          if (verifiedOnly && u.emailVerified !== true) continue;
          const [privDoc] = await Promise.all([
            this.firestore.collection('_private').doc(doc.id).get()
          ]);
          return { ...u, ...(privDoc.exists ? privDoc.data() : {}) };
        }
      }
      return null;
    }

    for (const user of this.memoryCache.users.values()) {
      if (user.email && user.email.toLowerCase() === cleanEmail) {
        if (!includeDeleted && (user.isDeleted || user.deleted_at)) continue;
        if (verifiedOnly && user.emailVerified !== true) continue;
        return user;
      }
    }
    return null;
  }

  async getUserByFirebaseUid(uid, options = {}) {
    if (!uid || typeof uid !== 'string') return null;
    const cleanUid = uid.trim();
    if (!cleanUid) return null;
    const exclude = options && options.excludeUsername ? String(options.excludeUsername).toLowerCase().trim() : null;

    if (this.mode === 'firestore') {
      const [byFbUid, byUid] = await Promise.all([
        this.firestore.collection('users').where('firebaseUid', '==', cleanUid).limit(5).get(),
        this.firestore.collection('users').where('uid', '==', cleanUid).limit(5).get()
      ]);
      for (const snap of [byFbUid, byUid]) {
        for (const doc of snap.docs) {
          const docKey = doc.id.toLowerCase().trim();
          if (exclude && docKey === exclude) continue;
          const u = doc.data() || {};
          if (u.isDeleted || u.deleted_at) continue;
          return { username: u.username || doc.id, ...u };
        }
      }
      return null;
    }

    for (const [key, user] of this.memoryCache.users.entries()) {
      if (!user || user.isDeleted || user.deleted_at) continue;
      const uKey = (user.username || key || '').toLowerCase().trim();
      if (exclude && uKey === exclude) continue;
      if (user.firebaseUid === cleanUid || user.firebase_uid === cleanUid || user.uid === cleanUid) {
        return user;
      }
    }
    return null;
  }

  async saveUser(username, userData) {
    if (!username || !userData || typeof userData !== 'object') return false;
    const key = username.toLowerCase().trim();
    if (!key || isPrototypePollutionKey(key)) return false;

    if (this.mode === 'firestore') {
      // Partial update support: split into public doc (client-visible) and _private doc (server-only)
      // Never write untouched fields (especially password/passwordHash) or empty doc updates.
      const PRIVATE_FIELDS = new Set(['password', 'passwordHash', 'friends', 'friendRequests',
        'role', 'isAdmin', 'sessions', 'pendingNudges', 'pendingEmail']);

      const publicData = {};
      const privateData = {};
      for (const k of Object.keys(userData)) {
        if (UNSAFE_OBJECT_KEYS.has(k)) continue;
        const v = userData[k];
        if (v === undefined) continue;
        if (k === 'cloudBackup' || k === 'backup') continue;
        if (PRIVATE_FIELDS.has(k)) {
          privateData[k] = v;
        } else {
          publicData[k] = v;
        }
      }
      if (userData.fullName !== undefined) {
        publicData.fullNameLower = (userData.fullName || '').trim().toLowerCase();
      } else if (userData.fullNameLower !== undefined) {
        publicData.fullNameLower = (userData.fullNameLower || '').trim().toLowerCase();
      }
      // Remove private fields and cloudBackup from the public doc defensively
      for (const f of PRIVATE_FIELDS) delete publicData[f];
      delete publicData.cloudBackup;
      delete publicData.backup;

      const hasPublicFields = Object.keys(publicData).length > 0;
      const hasPrivateFields = Object.keys(privateData).length > 0;
      if (!hasPublicFields && !hasPrivateFields) return true;

      if (hasPublicFields && publicData.username === undefined) {
        publicData.username = key;
      }

      const batch = this.firestore.batch();
      if (hasPublicFields) {
        batch.set(this.firestore.collection('users').doc(key), publicData, { merge: true });
      }
      if (hasPrivateFields) {
        batch.set(this.firestore.collection('_private').doc(key), privateData, { merge: true });
      }
      await batch.commit();
      return true;
    }

    const existing = this.memoryCache.users.get(key) || {};
    const definedUpdates = {};
    for (const k of Object.keys(userData)) {
      if (UNSAFE_OBJECT_KEYS.has(k)) continue;
      const v = userData[k];
      if (v === undefined || k === 'cloudBackup' || k === 'backup') continue;
      definedUpdates[k] = v;
    }
    const toSave = { ...existing, ...definedUpdates, username: existing.username || definedUpdates.username || key };
    if (definedUpdates.fullName !== undefined) {
      toSave.fullNameLower = (definedUpdates.fullName || '').trim().toLowerCase();
    } else if (definedUpdates.fullNameLower !== undefined) {
      toSave.fullNameLower = (definedUpdates.fullNameLower || '').trim().toLowerCase();
    }
    delete toSave.cloudBackup;
    delete toSave.backup;
    this.memoryCache.users.set(key, toSave);
    this.persistAsync();
    return true;
  }

  async changeUsername(oldUsername, newUsername) {
    if (!oldUsername || !newUsername) return { ok: false, reason: 'INVALID_INPUT' };
    const oldKey = oldUsername.toLowerCase().trim();
    const newKey = newUsername.toLowerCase().trim();
    if (!oldKey || !newKey || oldKey === newKey) return { ok: false, reason: 'INVALID_INPUT' };

    const replaceInList = (arr) => {
      if (!Array.isArray(arr)) return { changed: false, list: arr };
      let changed = false;
      const seen = new Set();
      const out = [];
      for (const item of arr) {
        const val = typeof item === 'string' ? item : (item && item.username ? item.username : null);
        if (!val) continue;
        const lower = val.toLowerCase().trim();
        const mapped = lower === oldKey ? newKey : val;
        if (lower === oldKey) changed = true;
        const mappedLower = mapped.toLowerCase().trim();
        if (!seen.has(mappedLower)) {
          seen.add(mappedLower);
          out.push(mapped);
        }
      }
      return { changed, list: out };
    };

    const rewriteNudgesFrom = (nudges) => {
      if (!Array.isArray(nudges)) return { changed: false, list: nudges };
      let changed = false;
      const list = nudges.map((n) => {
        if (n && typeof n.from === 'string' && n.from.toLowerCase().trim() === oldKey) {
          changed = true;
          return { ...n, from: newKey };
        }
        return n;
      });
      return { changed, list };
    };

    const rewriteThreadMessages = (thread) => {
      if (!Array.isArray(thread)) return [];
      return thread.map((m) => {
        if (!m || typeof m !== 'object') return m;
        const next = { ...m };
        if (typeof next.from === 'string' && next.from.toLowerCase().trim() === oldKey) next.from = newKey;
        if (typeof next.to === 'string' && next.to.toLowerCase().trim() === oldKey) next.to = newKey;
        return next;
      });
    };

    if (this.mode === 'firestore') {
      const nowIso = new Date().toISOString();
      const oldUserRef = this.firestore.collection('users').doc(oldKey);
      const newUserRef = this.firestore.collection('users').doc(newKey);
      const oldPrivRef = this.firestore.collection('_private').doc(oldKey);
      const newPrivRef = this.firestore.collection('_private').doc(newKey);
      const oldBackupRef = this.firestore.collection('backups').doc(oldKey);
      const newBackupRef = this.firestore.collection('backups').doc(newKey);
      const oldDataRef = this.firestore.collection('userData').doc(oldKey);
      const newDataRef = this.firestore.collection('userData').doc(newKey);

      // 1. Atomic transaction: claim newKey, copy core docs, and HARD-delete old docs (no soft delete)
      let txResult;
      try {
        txResult = await this.firestore.runTransaction(async (tx) => {
          const [oldUserSnap, newUserSnap, oldPrivSnap, oldBackupSnap, oldDataSnap] = await Promise.all([
            tx.get(oldUserRef),
            tx.get(newUserRef),
            tx.get(oldPrivRef),
            tx.get(oldBackupRef),
            tx.get(oldDataRef)
          ]);

          if (!oldUserSnap.exists) {
            return { ok: false, reason: 'NOT_FOUND' };
          }
          const oldUserData = oldUserSnap.data() || {};
          if (oldUserData.isDeleted || oldUserData.deleted_at) {
            return { ok: false, reason: 'NOT_FOUND' };
          }
          if (newUserSnap.exists) {
            return { ok: false, reason: 'TAKEN' };
          }

          const newUserData = { ...oldUserData, username: newKey, updatedAt: nowIso };
          delete newUserData.isDeleted;
          delete newUserData.deleted_at;
          delete newUserData.deletionScheduledAt;

          tx.create(newUserRef, newUserData);
          tx.delete(oldUserRef);

          const oldPrivData = oldPrivSnap.exists ? (oldPrivSnap.data() || {}) : null;
          if (oldPrivData) {
            tx.set(newPrivRef, oldPrivData);
            tx.delete(oldPrivRef);
          }

          if (oldBackupSnap.exists) {
            const oldBackupData = oldBackupSnap.data() || {};
            tx.set(newBackupRef, { ...oldBackupData, username: newKey });
            tx.delete(oldBackupRef);
          }

          if (oldDataSnap.exists) {
            tx.set(newDataRef, oldDataSnap.data() || {});
            tx.delete(oldDataRef);
          }

          return {
            ok: true,
            friends: Array.isArray(oldPrivData?.friends) ? oldPrivData.friends : [],
            friendRequests: Array.isArray(oldPrivData?.friendRequests) ? oldPrivData.friendRequests : []
          };
        });
      } catch (err) {
        if (err && (err.code === 6 || /already exists/i.test(err.message || ''))) {
          return { ok: false, reason: 'TAKEN' };
        }
        throw err;
      }

      if (!txResult || !txResult.ok) {
        return txResult || { ok: false, reason: 'FAILED' };
      }

      // 2. Re-point all active sessions of oldKey -> newKey (strictly preserving createdAt & expiresAt)
      const sessSnap = await this.firestore.collection('sessions')
        .where('username', '==', oldKey)
        .get();
      if (!sessSnap.empty) {
        const docs = sessSnap.docs;
        for (let i = 0; i < docs.length; i += 450) {
          const batch = this.firestore.batch();
          for (const doc of docs.slice(i, i + 450)) {
            const d = doc.data() || {};
            const expMs = d.expiresAt ? Date.parse(d.expiresAt) : NaN;
            if (Number.isFinite(expMs) && expMs > Date.now()) {
              batch.update(doc.ref, { username: newKey });
            } else {
              batch.delete(doc.ref);
            }
          }
          await batch.commit();
        }
      }

      // 3. Update every friend's & request peer's _private doc (friends, friendRequests, pendingNudges)
      const [friendsContainingOld, reqsContainingOld] = await Promise.all([
        this.firestore.collection('_private').where('friends', 'array-contains', oldKey).get(),
        this.firestore.collection('_private').where('friendRequests', 'array-contains', oldKey).get()
      ]);

      const affectedPeers = new Set();
      for (const f of txResult.friends) if (f) affectedPeers.add(String(f).toLowerCase().trim());
      for (const r of txResult.friendRequests) if (r) affectedPeers.add(String(r).toLowerCase().trim());
      friendsContainingOld.forEach(d => affectedPeers.add(d.id.toLowerCase().trim()));
      reqsContainingOld.forEach(d => affectedPeers.add(d.id.toLowerCase().trim()));
      affectedPeers.delete(oldKey);
      affectedPeers.delete(newKey);

      const peerIds = Array.from(affectedPeers);
      if (peerIds.length > 0) {
        const peerRefs = peerIds.map(id => this.firestore.collection('_private').doc(id));
        const peerSnaps = await this.firestore.getAll(...peerRefs);
        const updates = [];
        for (const snap of peerSnaps) {
          if (!snap.exists) continue;
          const pData = snap.data() || {};
          const fRes = replaceInList(pData.friends);
          const rRes = replaceInList(pData.friendRequests);
          const nRes = rewriteNudgesFrom(pData.pendingNudges);
          if (fRes.changed || rRes.changed || nRes.changed) {
            const patch = {};
            if (fRes.changed) patch.friends = fRes.list;
            if (rRes.changed) patch.friendRequests = rRes.list;
            if (nRes.changed) patch.pendingNudges = nRes.list;
            updates.push({ ref: snap.ref, patch });
          }
        }
        for (let i = 0; i < updates.length; i += 450) {
          const batch = this.firestore.batch();
          for (const u of updates.slice(i, i + 450)) {
            batch.update(u.ref, u.patch);
          }
          await batch.commit();
        }
      }

      // 4. Re-key message threads (pairKey) & rewrite from/to inside thread messages
      const threadPeers = [...new Set([...peerIds, newKey])];
      const msgOps = [];
      for (const peer of threadPeers) {
        const oldPeer = peer === newKey ? oldKey : peer;
        const oldPairKey = [oldKey, oldPeer].sort().join(':');
        const newPairKey = [newKey, peer].sort().join(':');
        const oldMsgRef = this.firestore.collection('messages').doc(oldPairKey);
        const oldMsgSnap = await oldMsgRef.get();
        if (oldMsgSnap.exists) {
          const oldMsgData = oldMsgSnap.data() || {};
          const rewrittenThread = rewriteThreadMessages(oldMsgData.thread);
          msgOps.push({
            oldRef: oldMsgRef,
            newRef: this.firestore.collection('messages').doc(newPairKey),
            sameKey: oldPairKey === newPairKey,
            data: { ...oldMsgData, thread: rewrittenThread }
          });
        }
      }
      for (let i = 0; i < msgOps.length; i += 200) {
        const batch = this.firestore.batch();
        for (const op of msgOps.slice(i, i + 200)) {
          batch.set(op.newRef, op.data);
          if (!op.sameKey) {
            batch.delete(op.oldRef);
          }
        }
        await batch.commit();
      }

      return { ok: true, affectedFriends: peerIds };
    }

    // Async-local mode (synchronous atomic check-and-move — zero await before commit)
    const oldUser = this.memoryCache.users.get(oldKey);
    if (!oldUser || oldUser.isDeleted || oldUser.deleted_at) {
      return { ok: false, reason: 'NOT_FOUND' };
    }
    if (this.memoryCache.users.has(newKey)) {
      return { ok: false, reason: 'TAKEN' };
    }

    const nowIso = new Date().toISOString();
    const movedUser = { ...oldUser, username: newKey, updatedAt: nowIso };
    delete movedUser.isDeleted;
    delete movedUser.deleted_at;
    delete movedUser.deletionScheduledAt;

    // Hard-move user record (no soft-delete, no restore path)
    this.memoryCache.users.set(newKey, movedUser);
    this.memoryCache.users.delete(oldKey);

    // Move backup
    const oldBackup = this.memoryCache.backups.get(oldKey);
    if (oldBackup) {
      this.memoryCache.backups.set(newKey, { ...oldBackup, username: newKey });
      this.memoryCache.backups.delete(oldKey);
    }

    // Move userData
    const oldData = this.memoryCache.data.get(oldKey);
    if (oldData) {
      this.memoryCache.data.set(newKey, oldData);
      this.memoryCache.data.delete(oldKey);
    }

    // Re-point active sessions (preserving createdAt & expiresAt)
    for (const [tok, sess] of this.memoryCache.sessions.entries()) {
      if (sess && sess.username && sess.username.toLowerCase().trim() === oldKey) {
        const expMs = sess.expiresAt ? Date.parse(sess.expiresAt) : NaN;
        if (Number.isFinite(expMs) && expMs > Date.now()) {
          sess.username = newKey;
        } else {
          this.memoryCache.sessions.delete(tok);
        }
      }
    }

    // Update friends, friendRequests, and pendingNudges across all users
    const affectedFriends = new Set();
    if (Array.isArray(movedUser.friends)) {
      movedUser.friends.forEach(f => f && affectedFriends.add(String(f).toLowerCase().trim()));
    }
    for (const [uKey, uObj] of this.memoryCache.users.entries()) {
      if (!uObj || uKey === newKey) continue;
      const fRes = replaceInList(uObj.friends);
      const rRes = replaceInList(uObj.friendRequests);
      const nRes = rewriteNudgesFrom(uObj.pendingNudges);
      if (fRes.changed) {
        uObj.friends = fRes.list;
        affectedFriends.add(uKey);
      }
      if (rRes.changed) {
        uObj.friendRequests = rRes.list;
        affectedFriends.add(uKey);
      }
      if (nRes.changed) {
        uObj.pendingNudges = nRes.list;
      }
    }

    // Re-key message threads & rewrite from/to
    const msgEntries = Array.from(this.memoryCache.messages.entries());
    for (const [pairKey, thread] of msgEntries) {
      const parts = pairKey.split(':');
      if (!parts.includes(oldKey)) continue;
      const newPairKey = parts.map(p => (p === oldKey ? newKey : p)).sort().join(':');
      const isArr = Array.isArray(thread);
      const rawArr = isArr ? thread : (Array.isArray(thread?.thread) ? thread.thread : []);
      const rewrittenArr = rewriteThreadMessages(rawArr);
      this.memoryCache.messages.delete(pairKey);
      if (isArr) {
        this.memoryCache.messages.set(newPairKey, rewrittenArr);
      } else {
        const newUnread = {};
        if (thread && thread.unreadCounts) {
          for (const [uk, uv] of Object.entries(thread.unreadCounts)) {
            newUnread[uk === oldKey ? newKey : uk] = uv;
          }
        }
        this.memoryCache.messages.set(newPairKey, {
          ...thread,
          thread: rewrittenArr,
          unreadCounts: newUnread,
          lastMessage: this._computeLastMessage(rewrittenArr)
        });
      }
    }

    this.persistAsync();
    return { ok: true, affectedFriends: Array.from(affectedFriends) };
  }

  async deleteUser(username) {
    if (!username) return false;
    const key = username.toLowerCase().trim();
    const now = new Date();
    const nowIso = now.toISOString();
    const purgeDate = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
    const purgeIso = purgeDate.toISOString();

    if (this.mode === 'firestore') {
      // Soft-delete user documents with 30-day recovery window.
      // All user habits, activity, backups, userData, friend links and messages are kept intact but hidden.
      const batch = this.firestore.batch();
      batch.set(this.firestore.collection('users').doc(key), {
        isDeleted: true,
        deleted_at: nowIso,
        deletionScheduledAt: purgeIso,
        recoveryWindowDays: 30,
        status: 'deactivated'
      }, { merge: true });

      batch.set(this.firestore.collection('_private').doc(key), {
        isDeleted: true,
        deleted_at: nowIso,
        deletionScheduledAt: purgeIso,
        recoveryWindowDays: 30
      }, { merge: true });

      await batch.commit();

      // Revoke and delete active sessions for this user so they cannot make authenticated calls while deleted
      const sessSnap = await this.firestore.collection('sessions')
        .where('username', '==', key)
        .get();
      if (!sessSnap.empty) {
        const sessBatch = this.firestore.batch();
        sessSnap.forEach(doc => sessBatch.delete(doc.ref));
        await sessBatch.commit();
      }
      return true;
    }

    const existing = this.memoryCache.users.get(key) || {};
    this.memoryCache.users.set(key, {
      ...existing,
      isDeleted: true,
      deleted_at: nowIso,
      deletionScheduledAt: purgeIso,
      recoveryWindowDays: 30,
      status: 'deactivated'
    });

    for (const [tok, sess] of this.memoryCache.sessions.entries()) {
      if (sess.username && sess.username.toLowerCase() === key) {
        this.memoryCache.sessions.delete(tok);
      }
    }

    this.persistAsync();
    return true;
  }

  async restoreUser(username) {
    if (!username) return false;
    const key = username.toLowerCase().trim();
    if (this.mode === 'firestore') {
      const userRef = this.firestore.collection('users').doc(key);
      const privRef = this.firestore.collection('_private').doc(key);
      const [uSnap, pSnap] = await Promise.all([userRef.get(), privRef.get()]);
      if (!uSnap.exists) return false;
      const data = uSnap.data();
      if (!data.isDeleted) return true;
      if (data.deletionScheduledAt && new Date(data.deletionScheduledAt) < new Date()) {
        return false;
      }
      const batch = this.firestore.batch();
      batch.update(userRef, {
        isDeleted: false,
        deleted_at: null,
        deletionScheduledAt: null,
        recoveryWindowDays: null,
        status: 'active'
      });
      if (pSnap.exists) {
        batch.update(privRef, {
          isDeleted: false,
          deleted_at: null,
          deletionScheduledAt: null,
          recoveryWindowDays: null
        });
      }
      await batch.commit();
      return true;
    }
    const memUser = this.memoryCache.users.get(key);
    if (!memUser) return false;
    if (memUser.deletionScheduledAt && new Date(memUser.deletionScheduledAt) < new Date()) {
      return false;
    }
    memUser.isDeleted = false;
    memUser.deleted_at = null;
    memUser.deletionScheduledAt = null;
    memUser.recoveryWindowDays = null;
    memUser.status = 'active';
    this.persistAsync();
    return true;
  }

  async purgeExpiredDeletedUsers({ dryRun = false, now = new Date() } = {}) {
    const referenceTime = new Date(now).getTime();
    const purgedUsers = [];

    if (this.mode === 'firestore') {
      const snap = await this.firestore.collection('users').get();
      const expiredDocIds = [];

      snap.forEach(doc => {
        const data = doc.data() || {};
        if (data.isDeleted && data.deletionScheduledAt) {
          const schedTime = new Date(data.deletionScheduledAt).getTime();
          if (schedTime <= referenceTime) {
            expiredDocIds.push(doc.id.toLowerCase().trim());
          }
        }
      });

      if (dryRun || expiredDocIds.length === 0) {
        return {
          dryRun: Boolean(dryRun),
          purgedCount: expiredDocIds.length,
          purgedUsers: expiredDocIds
        };
      }

      const { FieldValue } = require('firebase-admin/firestore');

      for (const expiredKey of expiredDocIds) {
        // 1. Discover mutual friends to scrub references permanently
        const privDocRef = this.firestore.collection('_private').doc(expiredKey);
        const privSnap = await privDocRef.get();
        const affectedFriends = new Set();

        if (privSnap.exists) {
          const privData = privSnap.data() || {};
          if (Array.isArray(privData.friends)) {
            privData.friends.forEach(f => affectedFriends.add(String(f).toLowerCase().trim()));
          }
          if (Array.isArray(privData.friendRequests)) {
            privData.friendRequests.forEach(f => affectedFriends.add(String(f).toLowerCase().trim()));
          }
        }
        affectedFriends.delete(expiredKey);

        if (affectedFriends.size > 0) {
          const cleanupBatch = this.firestore.batch();
          for (const friendName of affectedFriends) {
            const ref = this.firestore.collection('_private').doc(friendName);
            cleanupBatch.set(ref, {
              friends: FieldValue.arrayRemove(expiredKey),
              friendRequests: FieldValue.arrayRemove(expiredKey)
            }, { merge: true });
          }
          await cleanupBatch.commit().catch(err => {
            logger.warn('Failed to cleanup friend references on purge', { error: err.message });
          });

          // Delete direct message threads
          const msgBatch = this.firestore.batch();
          for (const friendName of affectedFriends) {
            const pairKey = [expiredKey, friendName].sort().join(':');
            msgBatch.delete(this.firestore.collection('messages').doc(pairKey));
          }
          await msgBatch.commit().catch(err => {
            logger.warn('Failed to delete message threads on purge', { error: err.message });
          });
        }

        // 2. Permanently delete all docs of the expired user
        const batch = this.firestore.batch();
        batch.delete(this.firestore.collection('users').doc(expiredKey));
        batch.delete(this.firestore.collection('_private').doc(expiredKey));
        batch.delete(this.firestore.collection('backups').doc(expiredKey));
        batch.delete(this.firestore.collection('userData').doc(expiredKey));
        batch.delete(this.firestore.collection('_login_attempts').doc(expiredKey));
        await batch.commit();

        // 3. Delete any remaining sessions
        const sessSnap = await this.firestore.collection('sessions')
          .where('username', '==', expiredKey)
          .get();
        if (!sessSnap.empty) {
          const sessBatch = this.firestore.batch();
          sessSnap.forEach(d => sessBatch.delete(d.ref));
          await sessBatch.commit();
        }

        purgedUsers.push(expiredKey);
      }

      return {
        dryRun: false,
        purgedCount: purgedUsers.length,
        purgedUsers
      };
    }

    // In-memory / local mode:
    const expiredKeys = [];
    for (const [key, u] of this.memoryCache.users.entries()) {
      if (u.isDeleted && u.deletionScheduledAt) {
        const schedTime = new Date(u.deletionScheduledAt).getTime();
        if (schedTime <= referenceTime) {
          expiredKeys.push(key);
        }
      }
    }

    if (dryRun || expiredKeys.length === 0) {
      return {
        dryRun: Boolean(dryRun),
        purgedCount: expiredKeys.length,
        purgedUsers: expiredKeys
      };
    }

    for (const key of expiredKeys) {
      this.memoryCache.users.delete(key);
      this.memoryCache.backups.delete(key);
      this.memoryCache.data.delete(key);

      // Scrub mutual friends
      for (const u of this.memoryCache.users.values()) {
        if (Array.isArray(u.friends)) {
          u.friends = u.friends.filter(f => (typeof f === 'string' ? f : f.username || '').toLowerCase() !== key);
        }
        if (Array.isArray(u.friendRequests)) {
          u.friendRequests = u.friendRequests.filter(f => (typeof f === 'string' ? f : f.username || '').toLowerCase() !== key);
        }
      }

      // Delete message threads
      for (const pairKey of this.memoryCache.messages.keys()) {
        const parts = pairKey.split(':');
        if (parts.includes(key)) {
          this.memoryCache.messages.delete(pairKey);
        }
      }

      // Delete sessions and login throttle records
      for (const [tok, sess] of this.memoryCache.sessions.entries()) {
        if (sess.username && sess.username.toLowerCase() === key) {
          this.memoryCache.sessions.delete(tok);
        }
      }
      this.memoryCache.loginAttempts.delete(key);

      purgedUsers.push(key);
    }

    this.persistAsync();
    return {
      dryRun: false,
      purgedCount: purgedUsers.length,
      purgedUsers
    };
  }

  // ==========================================
  // SESSION OPERATIONS
  // ==========================================
  // Hash a plaintext session token for safe at-rest storage
  _hashToken(token) {
    return crypto.createHash('sha256').update(token).digest('hex');
  }

  async createSession(username, expiryHours = 24) {
    const token = crypto.randomBytes(32).toString('hex');
    const sessionData = {
      username: username.toLowerCase().trim(),
      createdAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + expiryHours * 60 * 60 * 1000).toISOString()
    };

    if (this.mode === 'firestore') {
      // Store keyed by SHA-256 hash of the token — raw token never touches Firestore
      const tokenHash = this._hashToken(token);
      await this.firestore.collection('sessions').doc(tokenHash).set(sessionData);
      return token; // Return plaintext to caller (stored in client cookie/header only)
    }

    this.memoryCache.sessions.set(token, sessionData);
    this.persistAsync();
    return token;
  }

  async getSession(token) {
    if (!token) return null;

    if (this.mode === 'firestore') {
      const tokenHash = this._hashToken(token);
      const snap = await this.firestore.collection('sessions').doc(tokenHash).get();
      return snap.exists ? snap.data() : null;
    }

    return this.memoryCache.sessions.get(token) || null;
  }

  async deleteSession(token) {
    if (!token) return;

    if (this.mode === 'firestore') {
      const tokenHash = this._hashToken(token);
      await this.firestore.collection('sessions').doc(tokenHash).delete();
      return;
    }

    this.memoryCache.sessions.delete(token);
    this.persistAsync();
  }

  async deleteUserSessions(username, exceptToken = null) {
    if (!username) return;
    const cleanUser = username.toLowerCase().trim();
    const exceptHash = exceptToken ? this._hashToken(exceptToken) : null;

    if (this.mode === 'firestore') {
      const sessSnap = await this.firestore.collection('sessions')
        .where('username', '==', cleanUser)
        .get();
      if (!sessSnap.empty) {
        const batch = this.firestore.batch();
        sessSnap.forEach(doc => {
          if (!exceptHash || doc.id !== exceptHash) {
            batch.delete(doc.ref);
          }
        });
        await batch.commit();
      }
      return;
    }

    for (const [tok, sess] of this.memoryCache.sessions.entries()) {
      if (sess && sess.username && sess.username.toLowerCase().trim() === cleanUser) {
        if (!exceptToken || tok !== exceptToken) {
          this.memoryCache.sessions.delete(tok);
        }
      }
    }
    this.persistAsync();
  }

  async updateSessionUsername(token, newUsername) {
    if (!token || !newUsername) return false;
    const cleanUser = newUsername.toLowerCase().trim();

    if (this.mode === 'firestore') {
      const tokenHash = this._hashToken(token);
      const docRef = this.firestore.collection('sessions').doc(tokenHash);
      const snap = await docRef.get();
      if (!snap.exists) return false;
      const data = snap.data() || {};
      const expMs = data.expiresAt ? Date.parse(data.expiresAt) : NaN;
      if (!Number.isFinite(expMs) || expMs <= Date.now()) {
        await docRef.delete();
        return false;
      }
      await docRef.update({ username: cleanUser });
      return true;
    }

    const sess = this.memoryCache.sessions.get(token);
    if (!sess) return false;
    const expMs = sess.expiresAt ? Date.parse(sess.expiresAt) : NaN;
    if (!Number.isFinite(expMs) || expMs <= Date.now()) {
      this.memoryCache.sessions.delete(token);
      this.persistAsync();
      return false;
    }
    sess.username = cleanUser;
    this.memoryCache.sessions.set(token, sess);
    this.persistAsync();
    return true;
  }

  async purgeExpiredSessions({ dryRun = false, now = new Date() } = {}) {
    const nowMs = now instanceof Date ? now.getTime() : Date.parse(now);
    let expiredCount = 0;

    if (this.mode === 'firestore') {
      const snap = await this.firestore.collection('sessions').get();
      const expiredRefs = [];
      for (const doc of snap.docs) {
        const d = doc.data() || {};
        const expMs = d.expiresAt ? Date.parse(d.expiresAt) : NaN;
        if (!Number.isFinite(expMs) || expMs <= nowMs) {
          expiredRefs.push(doc.ref);
        }
      }
      expiredCount = expiredRefs.length;
      if (!dryRun && expiredRefs.length > 0) {
        for (let i = 0; i < expiredRefs.length; i += 450) {
          const batch = this.firestore.batch();
          for (const ref of expiredRefs.slice(i, i + 450)) {
            batch.delete(ref);
          }
          await batch.commit();
        }
      }
      return { purgedSessionsCount: expiredCount };
    }

    for (const [tok, sess] of this.memoryCache.sessions.entries()) {
      const expMs = sess && sess.expiresAt ? Date.parse(sess.expiresAt) : NaN;
      if (!Number.isFinite(expMs) || expMs <= nowMs) {
        expiredCount++;
        if (!dryRun) {
          this.memoryCache.sessions.delete(tok);
        }
      }
    }
    if (!dryRun && expiredCount > 0) {
      this.persistAsync();
    }
    return { purgedSessionsCount: expiredCount };
  }

  // ==========================================
  // BACKUP OPERATIONS
  // ==========================================
  async saveBackup(username, backupPayload) {
    const key = username.toLowerCase().trim();

    if (this.mode === 'firestore') {
      await this.firestore.collection('backups').doc(key).set(backupPayload);
      return true;
    }

    this.memoryCache.backups.set(key, backupPayload);
    this.persistAsync();
    return true;
  }

  async getBackup(username) {
    const key = username.toLowerCase().trim();

    if (this.mode === 'firestore') {
      const snap = await this.firestore.collection('backups').doc(key).get();
      if (snap.exists) return snap.data();
      const userSnap = await this.firestore.collection('users').doc(key).get();
      return userSnap.exists ? (userSnap.data().cloudBackup || null) : null;
    }

    return this.memoryCache.backups.get(key) || this.memoryCache.users.get(key)?.cloudBackup || null;
  }

  // ==========================================
  // USER DATA & CHALLENGES
  // ==========================================
  async getUserData(username) {
    const key = username.toLowerCase().trim();

    if (this.mode === 'firestore') {
      const snap = await this.firestore.collection('userData').doc(key).get();
      if (snap.exists) return snap.data();
      const user = await this.getUser(key);
      return { plan: user?.plan || 'free', activeChallenges: [] };
    }

    return this.memoryCache.data.get(key) || { plan: 'free', activeChallenges: [] };
  }

  async saveUserData(username, data) {
    const key = username.toLowerCase().trim();

    if (this.mode === 'firestore') {
      await this.firestore.collection('userData').doc(key).set(data, { merge: true });
      return true;
    }

    this.memoryCache.data.set(key, data);
    this.persistAsync();
    return true;
  }

  // ==========================================
  // SOCIAL & FRIENDS OPERATIONS
  // ==========================================
  async getFriends(username, limit = 100, offset = 0) {
    const user = await this.getUser(username);
    if (!user) return [];

    const friendUsernames = Array.isArray(user.friends) ? user.friends : [];
    const pagedUsernames = friendUsernames.slice(offset, offset + limit);
    if (pagedUsernames.length === 0) return [];

    // Single batch read of only public user profiles — eliminates all _private N+1 reads
    let friendObjects = [];
    if (this.mode === 'firestore' && this.firestore) {
      const docRefs = pagedUsernames.map(fName => this.firestore.collection('users').doc(fName.toLowerCase().trim()));
      const snaps = await this.firestore.getAll(...docRefs);
      friendObjects = snaps.map(s => (s.exists ? s.data() : null));
    } else {
      friendObjects = pagedUsernames.map(fName => {
        const key = fName.toLowerCase().trim();
        const direct = this.memoryCache.users.get(key);
        if (direct) return direct;
        for (const u of this.memoryCache.users.values()) {
          if (u && u.username && u.username.toLowerCase().trim() === key) return u;
        }
        return null;
      });
    }

    const friends = [];
    for (let i = 0; i < pagedUsernames.length; i++) {
      const fName = pagedUsernames[i];
      const fObj = friendObjects[i];
      if (fObj) {
        if (fObj.isDeleted || fObj.deleted_at) continue;
        friends.push({
          username: fObj.username || fName,
          fullName: fObj.fullName || fObj.username || fName,
          photo: fObj.photo || '',
          bloodGroup: fObj.bloodGroup || 'Not specified',
          highestStreak: (fObj.activity && fObj.activity.highestStreak) || 0,
          todayCompleted: (fObj.activity && fObj.activity.todayCompleted) || 0,
          todayTotal: (fObj.activity && fObj.activity.todayTotal) || 0,
          uid: extractSafeFirebaseUid(fObj, fName),
          isFriend: true
        });
      }
    }
    return friends;
  }

  async sendFriendRequest(currentUsername, friendUsername) {
    const MAX_FRIEND_REQUESTS = 200;
    const curr = currentUsername.toLowerCase().trim();
    const target = friendUsername.toLowerCase().trim();

    if (curr === target) {
      throw new Error('You cannot add yourself as a friend.');
    }

    const currentUser = await this.getUser(curr);
    const targetUser = await this.getUser(target);

    if (!targetUser) {
      throw new Error(`User '${friendUsername}' was not found.`);
    }

    if (isSystemAccount(target, targetUser)) {
      throw new Error(`Cannot send friend request to '${friendUsername}'. System and community accounts do not accept friend requests.`);
    }

    const currFriends = Array.isArray(currentUser?.friends) ? currentUser.friends : [];
    if (currFriends.some(f => f.toLowerCase() === target)) {
      throw new Error('You are already friends with this user.');
    }

    const existingReqs = Array.isArray(targetUser.friendRequests) ? targetUser.friendRequests : [];
    if (existingReqs.some(f => typeof f === 'string' && f.toLowerCase() === curr)) {
      return targetUser.username || target;
    }
    if (existingReqs.length >= MAX_FRIEND_REQUESTS) {
      const capErr = new Error('This user has reached the maximum number of pending friend requests.');
      capErr.statusCode = 400;
      throw capErr;
    }

    if (this.mode === 'firestore') {
      const { FieldValue } = require('firebase-admin/firestore');
      const targetPrivRef = this.firestore.collection('_private').doc(target);
      await targetPrivRef.set({ friendRequests: FieldValue.arrayUnion(curr) }, { merge: true });
      return targetUser.username || target;
    }

    // Local adapter: mutate live cache object directly so concurrent ops never clobber other fields (e.g. password)
    const liveTarget = this.memoryCache.users.get(target);
    if (!liveTarget) {
      throw new Error(`User '${friendUsername}' was not found.`);
    }
    const liveReqs = Array.isArray(liveTarget.friendRequests) ? liveTarget.friendRequests : [];
    if (!liveReqs.some(f => typeof f === 'string' && f.toLowerCase() === curr)) {
      if (liveReqs.length >= MAX_FRIEND_REQUESTS) {
        const capErr = new Error('This user has reached the maximum number of pending friend requests.');
        capErr.statusCode = 400;
        throw capErr;
      }
      liveTarget.friendRequests = [...liveReqs, curr];
      this.persistAsync();
    }

    return liveTarget.username || target;
  }

  async getFriendRequests(username, limit = 50) {
    const user = await this.getUser(username);
    if (!user) return [];

    const requestsList = Array.isArray(user.friendRequests) ? user.friendRequests.slice(0, limit) : [];
    const requestObjects = await Promise.all(requestsList.map(fName => this.getUser(fName)));
    const requests = [];

    for (let i = 0; i < requestsList.length; i++) {
      const fName = requestsList[i];
      const fObj = requestObjects[i];
      if (fObj) {
        requests.push({
          username: fObj.username || fName,
          fullName: fObj.fullName || fObj.username || fName,
          photo: fObj.photo || '',
          uid: null
        });
      }
    }
    return requests;
  }

  async getOutgoingFriendRequests(username, limit = 50) {
    if (!username) return [];
    const curr = username.toLowerCase().trim();
    const outgoing = [];

    if (this.mode === 'firestore') {
      try {
        const snap = await this.firestore.collection('_private')
          .where('friendRequests', 'array-contains', curr)
          .limit(limit)
          .get();
        const targetUsers = await Promise.all(snap.docs.map(doc => this.getUser(doc.id)));
        for (let i = 0; i < snap.docs.length; i++) {
          const targetUname = snap.docs[i].id;
          const targetUser = targetUsers[i];
          if (targetUser) {
            outgoing.push({
              username: targetUser.username || targetUname,
              fullName: targetUser.fullName || targetUser.username || targetUname,
              photo: targetUser.photo || '',
              uid: null
            });
          }
        }
      } catch (e) {
        // Index not available or query fallback
      }
      return outgoing;
    }

    for (const [uname, uObj] of this.memoryCache.users.entries()) {
      if (uname === curr) continue;
      const reqs = Array.isArray(uObj.friendRequests) ? uObj.friendRequests : [];
      if (reqs.some(r => (typeof r === 'string' ? r : r.username || '').toLowerCase() === curr)) {
        outgoing.push({
          username: uObj.username || uname,
          fullName: uObj.fullName || uObj.username || uname,
          photo: uObj.photo || '',
          uid: null
        });
      }
    }
    return outgoing;
  }

  async acceptFriendRequest(currentUsername, friendUsername) {
    const curr = currentUsername.toLowerCase().trim();
    const target = friendUsername.toLowerCase().trim();

    const targetUser = await this.getUser(target);
    if (!targetUser) {
      throw new Error(`User '${friendUsername}' was not found.`);
    }

    if (this.mode === 'firestore') {
      const { FieldValue } = require('firebase-admin/firestore');
      const currPrivRef = this.firestore.collection('_private').doc(curr);
      const targetPrivRef = this.firestore.collection('_private').doc(target);
      await this.firestore.runTransaction(async (tx) => {
        const currSnap = await tx.get(currPrivRef);
        const reqs = currSnap.exists && Array.isArray(currSnap.data().friendRequests)
          ? currSnap.data().friendRequests
          : [];
        const matchedEntry = reqs.find(f => typeof f === 'string' && f.toLowerCase() === target);
        if (!matchedEntry) {
          throw new Error('No pending friend request from this user.');
        }
        tx.set(currPrivRef, {
          friendRequests: FieldValue.arrayRemove(matchedEntry),
          friends: FieldValue.arrayUnion(target)
        }, { merge: true });
        tx.set(targetPrivRef, {
          friends: FieldValue.arrayUnion(curr)
        }, { merge: true });
      });
      return targetUser.username || target;
    }

    const liveCurr = this.memoryCache.users.get(curr);
    const liveTarget = this.memoryCache.users.get(target);
    if (!liveTarget) {
      throw new Error(`User '${friendUsername}' was not found.`);
    }
    const currReqs = Array.isArray(liveCurr?.friendRequests) ? liveCurr.friendRequests : [];
    const reqIdx = currReqs.findIndex(f => typeof f === 'string' && f.toLowerCase() === target);
    if (reqIdx === -1) {
      throw new Error('No pending friend request from this user.');
    }

    liveCurr.friendRequests = currReqs.filter((_, idx) => idx !== reqIdx);
    const currFriends = Array.isArray(liveCurr.friends) ? liveCurr.friends : [];
    const targetFriends = Array.isArray(liveTarget.friends) ? liveTarget.friends : [];
    if (!currFriends.some(f => typeof f === 'string' && f.toLowerCase() === target)) {
      liveCurr.friends = [...currFriends, target];
    }
    if (!targetFriends.some(f => typeof f === 'string' && f.toLowerCase() === curr)) {
      liveTarget.friends = [...targetFriends, curr];
    }
    this.persistAsync();
    return liveTarget.username || target;
  }

  async rejectFriendRequest(currentUsername, friendUsername) {
    const curr = currentUsername.toLowerCase().trim();
    const target = friendUsername.toLowerCase().trim();

    if (this.mode === 'firestore') {
      const { FieldValue } = require('firebase-admin/firestore');
      const currPrivRef = this.firestore.collection('_private').doc(curr);
      await this.firestore.runTransaction(async (tx) => {
        const snap = await tx.get(currPrivRef);
        if (!snap.exists) return;
        const reqs = Array.isArray(snap.data().friendRequests) ? snap.data().friendRequests : [];
        const matched = reqs.filter(f => typeof f === 'string' && f.toLowerCase() === target);
        if (matched.length > 0) {
          tx.set(currPrivRef, { friendRequests: FieldValue.arrayRemove(...matched) }, { merge: true });
        }
      });
      return true;
    }

    const liveCurr = this.memoryCache.users.get(curr);
    if (!liveCurr) return false;
    const reqs = Array.isArray(liveCurr.friendRequests) ? liveCurr.friendRequests : [];
    const next = reqs.filter(f => !(typeof f === 'string' && f.toLowerCase() === target));
    if (next.length !== reqs.length) {
      liveCurr.friendRequests = next;
      this.persistAsync();
    }
    return true;
  }

  async cancelFriendRequest(currentUsername, friendUsername) {
    const curr = currentUsername.toLowerCase().trim();
    const target = friendUsername.toLowerCase().trim();

    const targetUser = await this.getUser(target);
    if (!targetUser) {
      throw new Error(`User '${friendUsername}' was not found.`);
    }

    if (this.mode === 'firestore') {
      const { FieldValue } = require('firebase-admin/firestore');
      const targetPrivRef = this.firestore.collection('_private').doc(target);
      await this.firestore.runTransaction(async (tx) => {
        const snap = await tx.get(targetPrivRef);
        if (!snap.exists) return;
        const reqs = Array.isArray(snap.data().friendRequests) ? snap.data().friendRequests : [];
        const matched = reqs.filter(f => typeof f === 'string' && f.toLowerCase() === curr);
        if (matched.length > 0) {
          tx.set(targetPrivRef, { friendRequests: FieldValue.arrayRemove(...matched) }, { merge: true });
        }
      });
      return true;
    }

    const liveTarget = this.memoryCache.users.get(target);
    if (!liveTarget) {
      throw new Error(`User '${friendUsername}' was not found.`);
    }
    const reqs = Array.isArray(liveTarget.friendRequests) ? liveTarget.friendRequests : [];
    const next = reqs.filter(f => !(typeof f === 'string' && f.toLowerCase() === curr));
    if (next.length !== reqs.length) {
      liveTarget.friendRequests = next;
      this.persistAsync();
    }
    return true;
  }

  async removeFriend(currentUsername, friendUsername) {
    const curr = currentUsername.toLowerCase().trim();
    const target = friendUsername.toLowerCase().trim();

    if (this.mode === 'firestore') {
      const { FieldValue } = require('firebase-admin/firestore');
      const currPrivRef = this.firestore.collection('_private').doc(curr);
      const targetPrivRef = this.firestore.collection('_private').doc(target);
      await this.firestore.runTransaction(async (tx) => {
        const [currSnap, targetSnap] = await Promise.all([tx.get(currPrivRef), tx.get(targetPrivRef)]);
        if (currSnap.exists && Array.isArray(currSnap.data().friends)) {
          const matched = currSnap.data().friends.filter(f => typeof f === 'string' && f.toLowerCase() === target);
          if (matched.length > 0) {
            tx.set(currPrivRef, { friends: FieldValue.arrayRemove(...matched) }, { merge: true });
          }
        }
        if (targetSnap.exists && Array.isArray(targetSnap.data().friends)) {
          const matched = targetSnap.data().friends.filter(f => typeof f === 'string' && f.toLowerCase() === curr);
          if (matched.length > 0) {
            tx.set(targetPrivRef, { friends: FieldValue.arrayRemove(...matched) }, { merge: true });
          }
        }
      });
      return true;
    }

    const liveCurr = this.memoryCache.users.get(curr);
    const liveTarget = this.memoryCache.users.get(target);
    let dirty = false;
    if (liveCurr && Array.isArray(liveCurr.friends)) {
      const next = liveCurr.friends.filter(f => !(typeof f === 'string' && f.toLowerCase() === target));
      if (next.length !== liveCurr.friends.length) {
        liveCurr.friends = next;
        dirty = true;
      }
    }
    if (liveTarget && Array.isArray(liveTarget.friends)) {
      const next = liveTarget.friends.filter(f => !(typeof f === 'string' && f.toLowerCase() === curr));
      if (next.length !== liveTarget.friends.length) {
        liveTarget.friends = next;
        dirty = true;
      }
    }
    if (dirty) this.persistAsync();
    return true;
  }

  async queuePendingNudge(targetUsername, nudgeEntry) {
    const MAX_PENDING_NUDGES = 50;
    const target = String(targetUsername || '').toLowerCase().trim();
    if (!target) return false;

    const normalizedEntry = {
      ...(nudgeEntry || {}),
      id: (nudgeEntry && nudgeEntry.id) || ('nudge_' + crypto.randomUUID())
    };

    if (this.mode === 'firestore') {
      const targetPrivRef = this.firestore.collection('_private').doc(target);
      await this.firestore.runTransaction(async (tx) => {
        const snap = await tx.get(targetPrivRef);
        const existing = snap.exists && Array.isArray(snap.data().pendingNudges)
          ? snap.data().pendingNudges
          : [];
        const updated = [...existing, normalizedEntry].slice(-MAX_PENDING_NUDGES);
        tx.set(targetPrivRef, { pendingNudges: updated }, { merge: true });
      });
      return true;
    }

    const liveTarget = this.memoryCache.users.get(target);
    if (!liveTarget) return false;
    const existing = Array.isArray(liveTarget.pendingNudges) ? liveTarget.pendingNudges : [];
    liveTarget.pendingNudges = [...existing, normalizedEntry].slice(-MAX_PENDING_NUDGES);
    this.persistAsync();
    return true;
  }

  async verifyFriendship(currentUsername, friendUsername) {
    const curr = currentUsername.toLowerCase().trim();
    const target = friendUsername.toLowerCase().trim();

    const targetUser = await this.getUser(target);
    if (!targetUser) return false;

    const currentUser = await this.getUser(curr);
    if (!currentUser || !Array.isArray(currentUser.friends)) return false;
    return currentUser.friends.some(f => f.toLowerCase() === target);
  }

  async createNudge({ from, fromUsername, to, toUid, emoji, timestamp }) {
    const recipientKey = String(to || '').toLowerCase().trim();
    if (!recipientKey || !toUid) return null;

    const payload = {
      from: String(from || fromUsername || 'friend'),
      fromUsername: String(fromUsername || from || 'friend'),
      to: recipientKey,
      toUid: String(toUid),
      emoji: String(emoji || '🔥'),
      timestamp: timestamp || new Date().toISOString()
    };

    if (this.mode === 'firestore') {
      const ref = await this.firestore.collection('nudges').add(payload);
      return { id: ref.id, ...payload };
    }

    if (!this.memoryCache.nudges) {
      this.memoryCache.nudges = new Map();
    }
    const existing = this.memoryCache.nudges.get(recipientKey) || [];
    const entry = { id: 'nudge_' + crypto.randomUUID(), ...payload };
    this.memoryCache.nudges.set(recipientKey, [...existing, entry]);
    this.persistAsync();
    return entry;
  }

  async deliverPendingNudges(username, uid) {
    if (!username || !uid) return 0;
    const key = username.toLowerCase().trim();
    const user = await this.getUser(key);
    if (!user) return 0;

    const pending = Array.isArray(user.pendingNudges) ? [...user.pendingNudges] : [];
    if (pending.length === 0) return 0;

    const cleanUid = String(uid).trim();

    if (this.mode === 'firestore' && this.firestore) {
      const batch = this.firestore.batch();
      for (const nudge of pending) {
        const nudgeRef = this.firestore.collection('nudges').doc();
        batch.set(nudgeRef, {
          from: nudge.from || 'friend',
          fromUsername: nudge.from || 'friend',
          to: key,
          toUid: cleanUid,
          emoji: nudge.emoji || '🔥',
          timestamp: nudge.timestamp || new Date().toISOString(),
          read: false,
          queuedDelivery: true
        });
      }
      await batch.commit();
    } else {
      if (!this.memoryCache.nudges) {
        this.memoryCache.nudges = new Map();
      }
      const existing = this.memoryCache.nudges.get(key) || [];
      const newDelivered = pending.map(nudge => ({
        from: nudge.from || 'friend',
        fromUsername: nudge.from || 'friend',
        to: key,
        toUid: cleanUid,
        emoji: nudge.emoji || '🔥',
        timestamp: nudge.timestamp || new Date().toISOString(),
        read: false,
        queuedDelivery: true
      }));
      this.memoryCache.nudges.set(key, [...existing, ...newDelivered]);
    }

    // Clear pendingNudges and record the linked uid using a targeted partial update (never touches password/friends)
    await this.saveUser(key, {
      pendingNudges: [],
      uid: cleanUid,
      firebaseUid: cleanUid,
      firebase_uid: cleanUid
    });
    return pending.length;
  }

  async getDeliveredNudges(username) {
    const key = username.toLowerCase().trim();
    if (this.mode === 'firestore' && this.firestore) {
      const snap = await this.firestore.collection('nudges').where('to', '==', key).get();
      const list = [];
      snap.forEach(d => list.push({ id: d.id, ...d.data() }));
      return list;
    }
    return (this.memoryCache.nudges && this.memoryCache.nudges.get(key)) || [];
  }

  async getFriendProfile(currentUsername, targetUsername) {
    const curr = currentUsername.toLowerCase().trim();
    const target = targetUsername.toLowerCase().trim();

    const targetUser = await this.getUser(target);
    if (!targetUser) return null;

    const isFriend = (curr === target) || await this.verifyFriendship(curr, target);
    if (!isFriend) {
      return { isFriend: false };
    }

    return {
      success: true,
      isFriend: true,
      username: targetUser.username || target,
      fullName: targetUser.fullName || targetUser.username || target,
      className: targetUser.className || '',
      photo: targetUser.photo || '',
      bloodGroup: targetUser.bloodGroup || 'Not specified',
      highestStreak: (targetUser.activity && targetUser.activity.highestStreak) || 0,
      todayCompleted: (targetUser.activity && targetUser.activity.todayCompleted) || 0,
      todayTotal: (targetUser.activity && targetUser.activity.todayTotal) || 0
    };
  }

  // ==========================================
  // DIRECT MESSAGES OPERATIONS (Edit, Unsend, Replies, Reactions, Unread, Evidence)
  // ==========================================
  _setNowProvider(fn) {
    this._nowProvider = (typeof fn === "function") ? fn : (() => new Date());
  }

  _getNow() {
    return this._nowProvider ? this._nowProvider() : new Date();
  }

  getMessageEditWindowMinutes() {
    const v = parseInt(process.env.MESSAGE_EDIT_WINDOW_MINUTES || "15", 10);
    return (Number.isFinite(v) && v > 0) ? v : 15;
  }

  getMessageUnsendWindowMinutes() {
    const v = parseInt(process.env.MESSAGE_UNSEND_WINDOW_MINUTES || "60", 10);
    return (Number.isFinite(v) && v > 0) ? v : 60;
  }

  getMessageEvidenceRetentionDays() {
    const v = parseInt(process.env.MESSAGE_EVIDENCE_RETENTION_DAYS || "30", 10);
    return (Number.isFinite(v) && v > 0) ? v : 30;
  }

  _getEvidenceEncryptionKey() {
    const dedicated = (process.env.MESSAGE_EVIDENCE_KEY || '').trim();
    if (dedicated) {
      if (process.env.NODE_ENV === 'production' && dedicated.length < 32) {
        throw new Error('MESSAGE_EVIDENCE_KEY must be at least 32 characters in production.');
      }
      return crypto.createHash("sha256").update(dedicated).digest();
    }
    if (process.env.NODE_ENV === 'production') {
      throw new Error('MESSAGE_EVIDENCE_KEY must be configured in production.');
    }
    const raw = process.env.SESSION_SECRET || "habbittracker-dev-evidence-key";
    return crypto.createHash("sha256").update(String(raw)).digest();
  }

  _getEvidenceDecryptionKeys() {
    const keys = [this._getEvidenceEncryptionKey()];
    const prevRaw = (process.env.MESSAGE_EVIDENCE_KEY_PREV || '').trim();
    if (prevRaw) {
      for (const prev of prevRaw.split(',').map((s) => s.trim()).filter(Boolean)) {
        keys.push(crypto.createHash("sha256").update(prev).digest());
      }
    }
    return keys;
  }

  _encryptEvidence(payloadObj) {
    const key = this._getEvidenceEncryptionKey();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
    const plaintext = Buffer.from(JSON.stringify(payloadObj), "utf8");
    const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const tag = cipher.getAuthTag();
    return {
      alg: "aes-256-gcm",
      iv: iv.toString("base64"),
      tag: tag.toString("base64"),
      ciphertext: encrypted.toString("base64")
    };
  }

  _decryptEvidence(encObj) {
    if (!encObj || !encObj.iv || !encObj.tag || !encObj.ciphertext) return null;
    const keys = this._getEvidenceDecryptionKeys();
    const ivBuf = Buffer.from(encObj.iv, "base64");
    const tagBuf = Buffer.from(encObj.tag, "base64");
    const ctBuf = Buffer.from(encObj.ciphertext, "base64");
    let lastErr = null;
    for (const key of keys) {
      try {
        const decipher = crypto.createDecipheriv("aes-256-gcm", key, ivBuf);
        decipher.setAuthTag(tagBuf);
        const decrypted = Buffer.concat([decipher.update(ctBuf), decipher.final()]);
        return JSON.parse(decrypted.toString("utf8"));
      } catch (err) {
        lastErr = err;
      }
    }
    throw lastErr || new Error('Unable to decrypt moderation evidence');
  }

  _createMessageError(status, code, message) {
    const err = new Error(message);
    err.status = status;
    err.code = code;
    return err;
  }

  async _withPairLock(pairKey, fn) {
    const prev = this._messagePairLocks.get(pairKey) || Promise.resolve();
    let release;
    const next = new Promise(resolve => { release = resolve; });
    this._messagePairLocks.set(pairKey, prev.then(() => next));
    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (this._messagePairLocks.get(pairKey) === next) {
        this._messagePairLocks.delete(pairKey);
      }
    }
  }

  _computeLastMessage(thread) {
    if (!Array.isArray(thread) || thread.length === 0) return null;
    const last = thread[thread.length - 1];
    if (!last) return null;
    if (last.deletedForEveryone) {
      return {
        id: last.id,
        from: last.from,
        text: "This message was deleted",
        timestamp: last.timestamp,
        deletedForEveryone: true,
        deletedAt: last.deletedAt || null,
        editedAt: null
      };
    }
    return {
      id: last.id,
      from: last.from,
      text: last.text || (last.habitSnapshot ? "🔥 Shared a habit snapshot" : ""),
      timestamp: last.timestamp,
      deletedForEveryone: false,
      deletedAt: null,
      editedAt: last.editedAt || null
    };
  }

  _normalizeThreadDoc(raw) {
    if (Array.isArray(raw)) {
      return {
        thread: raw,
        unreadCounts: {},
        lastMessage: this._computeLastMessage(raw),
        updatedAt: raw.length ? (raw[raw.length - 1].updatedAt || raw[raw.length - 1].timestamp || null) : null
      };
    }
    const thread = Array.isArray(raw?.thread) ? raw.thread : [];
    const unreadCounts = (raw && raw.unreadCounts && typeof raw.unreadCounts === "object") ? { ...raw.unreadCounts } : {};
    return {
      thread,
      unreadCounts,
      lastMessage: raw?.lastMessage || this._computeLastMessage(thread),
      updatedAt: raw?.updatedAt || (thread.length ? (thread[thread.length - 1].updatedAt || thread[thread.length - 1].timestamp || null) : null)
    };
  }

  _sanitizeMessageForClient(msg, viewerKey, thread) {
    if (!msg) return null;
    const isDeleted = Boolean(msg.deletedForEveryone);
    let replyTo = null;
    if (!isDeleted && msg.replyTo && msg.replyTo.id) {
      const target = Array.isArray(thread) ? thread.find(m => m && m.id === msg.replyTo.id) : null;
      if (target && target.deletedForEveryone) {
        replyTo = {
          id: msg.replyTo.id,
          from: target.from || msg.replyTo.from || "",
          text: "This message was deleted",
          deletedForEveryone: true
        };
      } else if (target) {
        replyTo = {
          id: target.id,
          from: target.from,
          text: target.text || (target.habitSnapshot ? "🔥 Habit Snapshot" : ""),
          deletedForEveryone: false
        };
      } else {
        replyTo = {
          id: msg.replyTo.id,
          from: msg.replyTo.from || "",
          text: msg.replyTo.deletedForEveryone ? "This message was deleted" : (msg.replyTo.text || ""),
          deletedForEveryone: Boolean(msg.replyTo.deletedForEveryone)
        };
      }
    }

    return {
      id: msg.id,
      from: msg.from,
      to: msg.to,
      text: isDeleted ? "" : (msg.text || ""),
      habitSnapshot: isDeleted ? null : (msg.habitSnapshot || null),
      replyTo,
      reactions: isDeleted ? {} : (msg.reactions && typeof msg.reactions === "object" ? msg.reactions : {}),
      deletedForEveryone: isDeleted,
      deletedAt: isDeleted ? (msg.deletedAt || null) : null,
      editedAt: isDeleted ? null : (msg.editedAt || null),
      editCount: isDeleted ? 0 : (Number(msg.editCount) || 0),
      deliveredAt: msg.deliveredAt || msg.timestamp || null,
      readAt: msg.readAt || null,
      timestamp: msg.timestamp,
      updatedAt: msg.updatedAt || msg.timestamp
    };
  }

  async _assertMessagingAllowed(curr, friend, { notFoundForStranger = false } = {}) {
    const [currUser, friendUser] = await Promise.all([
      this.getUser(curr, { includeDeleted: true }),
      this.getUser(friend, { includeDeleted: true })
    ]);
    if (!currUser || currUser.isDeleted || !friendUser || friendUser.isDeleted) {
      if (notFoundForStranger) {
        throw this._createMessageError(404, "NOT_FOUND", "Message not found.");
      }
      throw this._createMessageError(403, "FORBIDDEN", "You can only message active confirmed friends.");
    }
    const currBlocked = Array.isArray(currUser.blockedUsers) ? currUser.blockedUsers.map(u => String(u).toLowerCase()) : [];
    const friendBlocked = Array.isArray(friendUser.blockedUsers) ? friendUser.blockedUsers.map(u => String(u).toLowerCase()) : [];
    if (currBlocked.includes(friend) || friendBlocked.includes(curr)) {
      throw this._createMessageError(403, "FORBIDDEN", "Messaging is blocked in this conversation.");
    }
    const isFriend = (curr === friend) || await this.verifyFriendship(curr, friend);
    if (!isFriend) {
      if (notFoundForStranger) {
        throw this._createMessageError(404, "NOT_FOUND", "Message not found.");
      }
      throw this._createMessageError(403, "FORBIDDEN", "You can only message confirmed friends.");
    }
    return { currUser, friendUser };
  }

  async _storeMessageEvidence(msgId, pairKey, msg, extra = {}) {
    const now = this._getNow();
    const retentionDays = this.getMessageEvidenceRetentionDays();
    const expiresAt = new Date(now.getTime() + retentionDays * 24 * 60 * 60 * 1000).toISOString();
    const encrypted = this._encryptEvidence({
      id: msg.id,
      from: msg.from,
      to: msg.to,
      text: msg.text || "",
      habitSnapshot: msg.habitSnapshot || null,
      replyTo: msg.replyTo || null,
      editHistory: Array.isArray(msg.editHistory) ? msg.editHistory : [],
      timestamp: msg.timestamp,
      capturedAt: now.toISOString(),
      ...extra
    });
    const record = {
      id: msgId,
      pairKey,
      sender: (msg.from || "").toLowerCase(),
      recipient: (msg.to || "").toLowerCase(),
      reported: Boolean(extra.reported || (Array.isArray(msg.reportedBy) && msg.reportedBy.length > 0)),
      reason: extra.reason || (msg.deletedForEveryone ? "unsend" : "moderation"),
      encrypted,
      createdAt: now.toISOString(),
      expiresAt
    };
    if (this.mode === "firestore" && this.firestore) {
      await this.firestore.collection("_message_evidence").doc(msgId).set(record, { merge: true });
    } else {
      this.memoryCache.messageEvidence.set(msgId, record);
      this.persistAsync();
    }
    return record;
  }

  async getMessageEvidenceForAdmin(msgId) {
    if (!msgId) return null;
    let rec = null;
    if (this.mode === "firestore" && this.firestore) {
      const snap = await this.firestore.collection("_message_evidence").doc(msgId).get();
      rec = snap.exists ? snap.data() : null;
    } else {
      rec = this.memoryCache.messageEvidence.get(msgId) || null;
    }
    if (!rec) return null;
    const decrypted = this._decryptEvidence(rec.encrypted);
    return {
      id: rec.id,
      pairKey: rec.pairKey,
      sender: rec.sender,
      recipient: rec.recipient,
      reported: Boolean(rec.reported),
      reason: rec.reason,
      createdAt: rec.createdAt,
      expiresAt: rec.expiresAt,
      payload: decrypted
    };
  }

  async purgeExpiredMessageEvidence(options = {}) {
    const dryRun = Boolean(options.dryRun);
    const now = options.now ? new Date(options.now) : this._getNow();
    const nowMs = now.getTime();
    let purgedEvidenceCount = 0;

    if (this.mode === "firestore" && this.firestore) {
      const snap = await this.firestore.collection("_message_evidence").get();
      const expiredRefs = [];
      snap.forEach(doc => {
        const data = doc.data() || {};
        const expMs = data.expiresAt ? new Date(data.expiresAt).getTime() : 0;
        if (!expMs || expMs <= nowMs) expiredRefs.push(doc.ref);
      });
      purgedEvidenceCount = expiredRefs.length;
      if (!dryRun && expiredRefs.length > 0) {
        const batch = this.firestore.batch();
        expiredRefs.forEach(ref => batch.delete(ref));
        await batch.commit();
      }
      return { purgedEvidenceCount };
    }

    for (const [id, rec] of Array.from(this.memoryCache.messageEvidence.entries())) {
      const expMs = rec && rec.expiresAt ? new Date(rec.expiresAt).getTime() : 0;
      if (!expMs || expMs <= nowMs) {
        purgedEvidenceCount++;
        if (!dryRun) this.memoryCache.messageEvidence.delete(id);
      }
    }
    if (!dryRun && purgedEvidenceCount > 0) this.persistAsync();
    return { purgedEvidenceCount };
  }

  async getMessagesWithMeta(currentUsername, friendUsername, options = {}) {
    const curr = currentUsername.toLowerCase().trim();
    const friend = friendUsername.toLowerCase().trim();
    const limit = typeof options === "number" ? options : (Number(options.limit) || 100);
    const since = (options && options.since) ? String(options.since).trim() : null;
    const markRead = (options && options.markRead === false) ? false : true;

    await this._assertMessagingAllowed(curr, friend);
    const pairKey = [curr, friend].sort().join(":");
    const nowIso = this._getNow().toISOString();

    let docData;
    if (this.mode === "firestore" && this.firestore) {
      const ref = this.firestore.collection("messages").doc(pairKey);
      const snap = await ref.get();
      docData = this._normalizeThreadDoc(snap.exists ? snap.data() : null);
      if (markRead && docData.thread.length > 0) {
        let changed = false;
        const updatedThread = docData.thread.map(m => {
          if (m && (m.to || "").toLowerCase() === curr && !m.readAt && !m.deletedForEveryone) {
            changed = true;
            return { ...m, readAt: nowIso };
          }
          return m;
        });
        if (changed || (docData.unreadCounts[curr] || 0) > 0) {
          docData.thread = updatedThread;
          docData.unreadCounts[curr] = 0;
          await ref.set({ thread: docData.thread, unreadCounts: docData.unreadCounts, lastMessage: docData.lastMessage, updatedAt: docData.updatedAt || nowIso }, { merge: true });
        }
      }
    } else {
      docData = this._normalizeThreadDoc(this.memoryCache.messages.get(pairKey));
      if (markRead && docData.thread.length > 0) {
        let changed = false;
        docData.thread = docData.thread.map(m => {
          if (m && (m.to || "").toLowerCase() === curr && !m.readAt && !m.deletedForEveryone) {
            changed = true;
            return { ...m, readAt: nowIso };
          }
          return m;
        });
        if (changed || (docData.unreadCounts[curr] || 0) > 0) {
          docData.unreadCounts[curr] = 0;
          this.memoryCache.messages.set(pairKey, docData);
          this.persistAsync();
        }
      }
    }

    const visible = docData.thread.filter(m => {
      if (!m) return false;
      const delFor = Array.isArray(m.deletedFor) ? m.deletedFor : [];
      return !delFor.includes(curr);
    });

    const sliced = visible.slice(-limit);
    let filtered = sliced;
    if (since) {
      const sinceMs = new Date(since).getTime();
      if (Number.isFinite(sinceMs)) {
        filtered = sliced.filter(m => {
          const mUpd = new Date(m.updatedAt || m.timestamp || 0).getTime();
          return mUpd > sinceMs;
        });
      }
    }

    const sanitized = filtered.map(m => this._sanitizeMessageForClient(m, curr, docData.thread));
    let cursor = docData.updatedAt || null;
    for (const m of sliced) {
      const u = m.updatedAt || m.timestamp;
      if (u && (!cursor || u > cursor)) cursor = u;
    }

    return {
      messages: sanitized,
      cursor,
      lastMessage: docData.lastMessage,
      unreadCount: Math.max(0, Number(docData.unreadCounts[curr]) || 0)
    };
  }

  async getMessages(currentUsername, friendUsername, limit = 100) {
    const res = await this.getMessagesWithMeta(currentUsername, friendUsername, { limit, markRead: true });
    return res.messages;
  }

  async getConversationsSummary(currentUsername) {
    const curr = currentUsername.toLowerCase().trim();
    const user = await this.getUser(curr);
    const friends = Array.isArray(user?.friends) ? user.friends.map(f => String(f).toLowerCase().trim()) : [];
    const conversations = [];
    let totalUnreadConversations = 0;

    for (const friend of friends) {
      const pairKey = [curr, friend].sort().join(":");
      let raw = null;
      if (this.mode === "firestore" && this.firestore) {
        const snap = await this.firestore.collection("messages").doc(pairKey).get();
        raw = snap.exists ? snap.data() : null;
      } else {
        raw = this.memoryCache.messages.get(pairKey) || null;
      }
      const docData = this._normalizeThreadDoc(raw);
      const unreadCount = Math.max(0, Number(docData.unreadCounts[curr]) || 0);
      if (unreadCount > 0) totalUnreadConversations++;
      // Recompute preview excluding messages hidden only for curr
      const visible = docData.thread.filter(m => m && !(Array.isArray(m.deletedFor) && m.deletedFor.includes(curr)));
      const lastMessage = this._computeLastMessage(visible);
      conversations.push({
        friendUsername: friend,
        unreadCount,
        lastMessage,
        updatedAt: docData.updatedAt
      });
    }

    return { conversations, totalUnreadConversations };
  }

  async sendMessage(currentUsername, friendUsername, messageData) {
    const curr = currentUsername.toLowerCase().trim();
    const friend = friendUsername.toLowerCase().trim();
    await this._assertMessagingAllowed(curr, friend);

    const pairKey = [curr, friend].sort().join(":");
    const nowIso = this._getNow().toISOString();
    const normalizedText = String(messageData.text || "").normalize("NFC").trim().slice(0, 500);

    const buildNewMsg = (thread) => {
      let replyTo = null;
      if (messageData.replyToId) {
        const target = thread.find(m => m && m.id === messageData.replyToId);
        if (target) {
          replyTo = {
            id: target.id,
            from: target.from,
            text: target.deletedForEveryone ? "This message was deleted" : (target.text || (target.habitSnapshot ? "🔥 Habit Snapshot" : "")),
            deletedForEveryone: Boolean(target.deletedForEveryone)
          };
        }
      }
      return {
        id: "msg_" + crypto.randomUUID(),
        from: currentUsername,
        to: friendUsername,
        text: normalizedText,
        habitSnapshot: messageData.habitSnapshot ? {
          completed: Number(messageData.habitSnapshot.completed) || 0,
          total: Number(messageData.habitSnapshot.total) || 0,
          streak: Number(messageData.habitSnapshot.streak) || 0,
          date: (/^\d{4}-\d{2}-\d{2}$/.test(String(messageData.habitSnapshot.date || "").trim()))
            ? String(messageData.habitSnapshot.date).trim()
            : nowIso.split("T")[0]
        } : null,
        replyTo,
        reactions: {},
        deletedFor: [],
        deletedForEveryone: false,
        deletedAt: null,
        editedAt: null,
        editCount: 0,
        editHistory: [],
        reportedBy: [],
        deliveredAt: nowIso,
        readAt: null,
        timestamp: nowIso,
        updatedAt: nowIso
      };
    };

    if (this.mode === "firestore" && this.firestore) {
      const ref = this.firestore.collection("messages").doc(pairKey);
      return await this.firestore.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        const docData = this._normalizeThreadDoc(snap.exists ? snap.data() : null);
        const newMsg = buildNewMsg(docData.thread);
        const thread = [...docData.thread, newMsg].slice(-100);
        const unreadCounts = { ...docData.unreadCounts };
        unreadCounts[friend] = Math.max(0, Number(unreadCounts[friend]) || 0) + 1;
        const lastMessage = this._computeLastMessage(thread);
        tx.set(ref, { thread, unreadCounts, lastMessage, updatedAt: nowIso }, { merge: true });
        return this._sanitizeMessageForClient(newMsg, curr, thread);
      });
    }

    return await this._withPairLock(pairKey, async () => {
      const docData = this._normalizeThreadDoc(this.memoryCache.messages.get(pairKey));
      const newMsg = buildNewMsg(docData.thread);
      const thread = [...docData.thread, newMsg].slice(-100);
      const unreadCounts = { ...docData.unreadCounts };
      unreadCounts[friend] = Math.max(0, Number(unreadCounts[friend]) || 0) + 1;
      const lastMessage = this._computeLastMessage(thread);
      this.memoryCache.messages.set(pairKey, { thread, unreadCounts, lastMessage, updatedAt: nowIso });
      this.persistAsync();
      return this._sanitizeMessageForClient(newMsg, curr, thread);
    });
  }

  async deleteMessageForMe(currentUsername, friendUsername, msgId) {
    const curr = currentUsername.toLowerCase().trim();
    const friend = friendUsername.toLowerCase().trim();
    await this._assertMessagingAllowed(curr, friend, { notFoundForStranger: true });
    const pairKey = [curr, friend].sort().join(":");
    const nowIso = this._getNow().toISOString();

    const applyHide = (docData) => {
      const idx = docData.thread.findIndex(m => m && m.id === msgId);
      if (idx === -1) {
        throw this._createMessageError(404, "NOT_FOUND", "Message not found.");
      }
      const msg = { ...docData.thread[idx] };
      const delFor = Array.isArray(msg.deletedFor) ? [...msg.deletedFor] : [];
      if (!delFor.includes(curr)) delFor.push(curr);
      msg.deletedFor = delFor;
      const unreadCounts = { ...docData.unreadCounts };
      if ((msg.to || "").toLowerCase() === curr && !msg.readAt && !msg.deletedForEveryone) {
        msg.readAt = nowIso;
        unreadCounts[curr] = Math.max(0, (Number(unreadCounts[curr]) || 0) - 1);
      }
      const thread = [...docData.thread];
      thread[idx] = msg;
      return { thread, unreadCounts, lastMessage: docData.lastMessage, updatedAt: docData.updatedAt || nowIso };
    };

    if (this.mode === "firestore" && this.firestore) {
      const ref = this.firestore.collection("messages").doc(pairKey);
      await this.firestore.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        const docData = this._normalizeThreadDoc(snap.exists ? snap.data() : null);
        const updated = applyHide(docData);
        tx.set(ref, updated, { merge: true });
      });
      return { success: true, scope: "me", id: msgId };
    }

    return await this._withPairLock(pairKey, async () => {
      const docData = this._normalizeThreadDoc(this.memoryCache.messages.get(pairKey));
      const updated = applyHide(docData);
      this.memoryCache.messages.set(pairKey, updated);
      this.persistAsync();
      return { success: true, scope: "me", id: msgId };
    });
  }

  async unsendMessage(currentUsername, friendUsername, msgId) {
    const curr = currentUsername.toLowerCase().trim();
    const friend = friendUsername.toLowerCase().trim();
    await this._assertMessagingAllowed(curr, friend, { notFoundForStranger: true });
    const pairKey = [curr, friend].sort().join(":");
    const now = this._getNow();
    const nowIso = now.toISOString();
    const windowMs = this.getMessageUnsendWindowMinutes() * 60 * 1000;

    let evidenceSnapshot = null;

    const applyUnsend = (docData) => {
      const idx = docData.thread.findIndex(m => m && m.id === msgId);
      if (idx === -1) {
        throw this._createMessageError(404, "NOT_FOUND", "Message not found.");
      }
      const msg = docData.thread[idx];
      if ((msg.from || "").toLowerCase() !== curr) {
        throw this._createMessageError(403, "FORBIDDEN", "Only the sender can unsend this message.");
      }
      // Idempotent: already unsent returns success without modifying anything
      if (msg.deletedForEveryone) {
        return {
          noOp: true,
          doc: docData,
          sanitized: this._sanitizeMessageForClient(msg, curr, docData.thread)
        };
      }
      const createdMs = new Date(msg.timestamp || 0).getTime();
      if (!Number.isFinite(createdMs) || (now.getTime() - createdMs) > windowMs) {
        throw this._createMessageError(403, "UNSEND_WINDOW_EXPIRED", `Messages can only be unsent within ${this.getMessageUnsendWindowMinutes()} minutes.`);
      }

      evidenceSnapshot = { ...msg };
      const recipientKey = (msg.to || friend).toLowerCase();
      const unreadCounts = { ...docData.unreadCounts };
      if (!msg.readAt) {
        unreadCounts[recipientKey] = Math.max(0, (Number(unreadCounts[recipientKey]) || 0) - 1);
      }

      const tombstone = {
        ...msg,
        text: "",
        habitSnapshot: null,
        replyTo: null,
        reactions: {},
        editHistory: [],
        deletedForEveryone: true,
        deletedAt: nowIso,
        updatedAt: nowIso
      };

      const thread = docData.thread.map((m, i) => {
        if (i === idx) return tombstone;
        if (m && m.replyTo && m.replyTo.id === msgId) {
          return {
            ...m,
            replyTo: { id: msgId, from: msg.from, text: "", deletedForEveryone: true },
            updatedAt: nowIso
          };
        }
        return m;
      });

      const lastMessage = this._computeLastMessage(thread);
      const nextDoc = { thread, unreadCounts, lastMessage, updatedAt: nowIso };
      return {
        noOp: false,
        doc: nextDoc,
        sanitized: this._sanitizeMessageForClient(tombstone, curr, thread)
      };
    };

    let outcome;
    if (this.mode === "firestore" && this.firestore) {
      const ref = this.firestore.collection("messages").doc(pairKey);
      outcome = await this.firestore.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        const docData = this._normalizeThreadDoc(snap.exists ? snap.data() : null);
        const res = applyUnsend(docData);
        if (!res.noOp) {
          tx.set(ref, res.doc, { merge: true });
        }
        return res;
      });
    } else {
      outcome = await this._withPairLock(pairKey, async () => {
        const docData = this._normalizeThreadDoc(this.memoryCache.messages.get(pairKey));
        const res = applyUnsend(docData);
        if (!res.noOp) {
          this.memoryCache.messages.set(pairKey, res.doc);
          this.persistAsync();
        }
        return res;
      });
    }

    if (evidenceSnapshot) {
      await this._storeMessageEvidence(msgId, pairKey, evidenceSnapshot, { reason: "unsend" });
    }

    return {
      success: true,
      scope: "everyone",
      alreadyDeleted: outcome.noOp,
      message: outcome.sanitized,
      lastMessage: outcome.doc.lastMessage,
      recipientUnreadCount: Math.max(0, Number(outcome.doc.unreadCounts[friend]) || 0)
    };
  }

  async editMessage(currentUsername, friendUsername, msgId, newText, expectedEditCount) {
    const curr = currentUsername.toLowerCase().trim();
    const friend = friendUsername.toLowerCase().trim();
    await this._assertMessagingAllowed(curr, friend, { notFoundForStranger: true });
    const pairKey = [curr, friend].sort().join(":");
    const now = this._getNow();
    const nowIso = now.toISOString();
    const windowMs = this.getMessageEditWindowMinutes() * 60 * 1000;
    const MAX_EDITS = 10;

    const normalized = String(newText || "").normalize("NFC").trim();
    if (!normalized) {
      throw this._createMessageError(400, "VALIDATION_ERROR", "Edited message cannot be empty.");
    }
    if (normalized.length > 500) {
      throw this._createMessageError(400, "VALIDATION_ERROR", "Message text cannot exceed 500 characters.");
    }

    const applyEdit = (docData) => {
      const idx = docData.thread.findIndex(m => m && m.id === msgId);
      if (idx === -1) {
        throw this._createMessageError(404, "NOT_FOUND", "Message not found.");
      }
      const msg = docData.thread[idx];
      if ((msg.from || "").toLowerCase() !== curr) {
        throw this._createMessageError(403, "FORBIDDEN", "Only the sender can edit this message.");
      }
      if (msg.deletedForEveryone) {
        throw this._createMessageError(409, "ALREADY_DELETED", "Cannot edit a deleted message.");
      }
      if (!msg.text && msg.habitSnapshot) {
        throw this._createMessageError(400, "FORBIDDEN", "Only text messages can be edited.");
      }
      const createdMs = new Date(msg.timestamp || 0).getTime();
      if (!Number.isFinite(createdMs) || (now.getTime() - createdMs) > windowMs) {
        throw this._createMessageError(403, "EDIT_WINDOW_EXPIRED", `Messages can only be edited within ${this.getMessageEditWindowMinutes()} minutes.`);
      }
      const currentEditCount = Number(msg.editCount) || 0;
      if (currentEditCount >= MAX_EDITS) {
        throw this._createMessageError(400, "EDIT_LIMIT_REACHED", `Messages can be edited at most ${MAX_EDITS} times.`);
      }
      if (expectedEditCount !== undefined && expectedEditCount !== null && Number(expectedEditCount) !== currentEditCount) {
        throw this._createMessageError(409, "CONFLICT", "Message was modified concurrently. Please refresh and try again.");
      }
      if (normalized === (msg.text || "").normalize("NFC").trim()) {
        throw this._createMessageError(400, "NO_CHANGES", "Message text is unchanged.");
      }

      const prevHistory = Array.isArray(msg.editHistory) ? msg.editHistory : [];
      const nextHistory = [...prevHistory, { text: msg.text || "", editedAt: nowIso }].slice(-MAX_EDITS);

      const updatedMsg = {
        ...msg,
        text: normalized,
        editedAt: nowIso,
        editCount: currentEditCount + 1,
        editHistory: nextHistory,
        updatedAt: nowIso
      };

      const thread = docData.thread.map((m, i) => {
        if (i === idx) return updatedMsg;
        if (m && m.replyTo && m.replyTo.id === msgId) {
          return {
            ...m,
            replyTo: { ...m.replyTo, text: normalized },
            updatedAt: nowIso
          };
        }
        return m;
      });

      const lastMessage = this._computeLastMessage(thread);
      const nextDoc = {
        thread,
        unreadCounts: { ...docData.unreadCounts },
        lastMessage,
        updatedAt: nowIso
      };
      return {
        doc: nextDoc,
        sanitized: this._sanitizeMessageForClient(updatedMsg, curr, thread)
      };
    };

    let outcome;
    if (this.mode === "firestore" && this.firestore) {
      const ref = this.firestore.collection("messages").doc(pairKey);
      outcome = await this.firestore.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        const docData = this._normalizeThreadDoc(snap.exists ? snap.data() : null);
        const res = applyEdit(docData);
        tx.set(ref, res.doc, { merge: true });
        return res;
      });
    } else {
      outcome = await this._withPairLock(pairKey, async () => {
        const docData = this._normalizeThreadDoc(this.memoryCache.messages.get(pairKey));
        const res = applyEdit(docData);
        this.memoryCache.messages.set(pairKey, res.doc);
        this.persistAsync();
        return res;
      });
    }

    return {
      success: true,
      message: outcome.sanitized,
      lastMessage: outcome.doc.lastMessage
    };
  }

  async reactToMessage(currentUsername, friendUsername, msgId, emoji) {
    const curr = currentUsername.toLowerCase().trim();
    const friend = friendUsername.toLowerCase().trim();
    await this._assertMessagingAllowed(curr, friend, { notFoundForStranger: true });
    const pairKey = [curr, friend].sort().join(":");
    const nowIso = this._getNow().toISOString();

    const applyReact = (docData) => {
      const idx = docData.thread.findIndex(m => m && m.id === msgId);
      if (idx === -1) throw this._createMessageError(404, "NOT_FOUND", "Message not found.");
      const msg = docData.thread[idx];
      if (msg.deletedForEveryone) throw this._createMessageError(409, "ALREADY_DELETED", "Cannot react to a deleted message.");
      const reactions = { ...(msg.reactions || {}) };
      const list = Array.isArray(reactions[emoji]) ? [...reactions[emoji]] : [];
      const pos = list.indexOf(curr);
      if (pos >= 0) list.splice(pos, 1);
      else list.push(curr);
      if (list.length === 0) delete reactions[emoji];
      else reactions[emoji] = list;
      const updatedMsg = { ...msg, reactions, updatedAt: nowIso };
      const thread = [...docData.thread];
      thread[idx] = updatedMsg;
      return { doc: { ...docData, thread, updatedAt: nowIso }, sanitized: this._sanitizeMessageForClient(updatedMsg, curr, thread) };
    };

    if (this.mode === "firestore" && this.firestore) {
      const ref = this.firestore.collection("messages").doc(pairKey);
      const res = await this.firestore.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        const docData = this._normalizeThreadDoc(snap.exists ? snap.data() : null);
        const out = applyReact(docData);
        tx.set(ref, out.doc, { merge: true });
        return out;
      });
      return { success: true, message: res.sanitized };
    }

    return await this._withPairLock(pairKey, async () => {
      const docData = this._normalizeThreadDoc(this.memoryCache.messages.get(pairKey));
      const out = applyReact(docData);
      this.memoryCache.messages.set(pairKey, out.doc);
      this.persistAsync();
      return { success: true, message: out.sanitized };
    });
  }

  async reportMessage(currentUsername, friendUsername, msgId, reason = "abuse") {
    const curr = currentUsername.toLowerCase().trim();
    const friend = friendUsername.toLowerCase().trim();
    await this._assertMessagingAllowed(curr, friend, { notFoundForStranger: true });
    const pairKey = [curr, friend].sort().join(":");
    let targetMsg = null;

    const applyReport = (docData) => {
      const idx = docData.thread.findIndex(m => m && m.id === msgId);
      if (idx === -1) throw this._createMessageError(404, "NOT_FOUND", "Message not found.");
      const msg = { ...docData.thread[idx] };
      const reportedBy = Array.isArray(msg.reportedBy) ? [...msg.reportedBy] : [];
      if (!reportedBy.includes(curr)) reportedBy.push(curr);
      msg.reportedBy = reportedBy;
      targetMsg = msg;
      const thread = [...docData.thread];
      thread[idx] = msg;
      return { ...docData, thread };
    };

    if (this.mode === "firestore" && this.firestore) {
      const ref = this.firestore.collection("messages").doc(pairKey);
      await this.firestore.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        const docData = this._normalizeThreadDoc(snap.exists ? snap.data() : null);
        const out = applyReport(docData);
        tx.set(ref, out, { merge: true });
      });
    } else {
      await this._withPairLock(pairKey, async () => {
        const docData = this._normalizeThreadDoc(this.memoryCache.messages.get(pairKey));
        const out = applyReport(docData);
        this.memoryCache.messages.set(pairKey, out);
        this.persistAsync();
      });
    }

    if (targetMsg) {
      await this._storeMessageEvidence(msgId, pairKey, targetMsg, { reported: true, reason: String(reason || "abuse").slice(0, 120), reportedBy: curr });
    }
    return { success: true, id: msgId };
  }

  // ==========================================
  // LEADERBOARD OPERATION
  // ==========================================
  async getLeaderboard(currentUsername, limit = 50) {
    const curr = currentUsername.toLowerCase().trim();
    const currentUser = await this.getUser(curr);
    const friendsList = Array.isArray(currentUser?.friends) ? currentUser.friends : [];

    const cohort = [...new Set([curr, ...friendsList.map(f => f.toLowerCase().trim())])];
    if (cohort.length === 0) {
      return { leaderboard: [], totalParticipants: 0 };
    }
    
    // Batch fetch public cohort profiles only via firestore.getAll — zero _private reads
    let userObjects = [];
    if (this.mode === 'firestore' && this.firestore) {
      const docRefs = cohort.map(uName => this.firestore.collection('users').doc(uName));
      const snaps = await this.firestore.getAll(...docRefs);
      userObjects = snaps.map(s => (s.exists ? s.data() : null));
    } else {
      userObjects = cohort.map(uName => {
        const direct = this.memoryCache.users.get(uName);
        if (direct) return direct;
        for (const u of this.memoryCache.users.values()) {
          if (u && u.username && u.username.toLowerCase().trim() === uName) return u;
        }
        return null;
      });
    }
    const entries = [];

    for (let i = 0; i < cohort.length; i++) {
      const uName = cohort[i];
      const uObj = userObjects[i];
      if (uObj) {
        if (uObj.isDeleted || uObj.deleted_at) continue;
        const activity = uObj.activity || {};
        const streak = Number(activity.highestStreak) || 0;
        const completed = Number(activity.todayCompleted) || 0;
        const total = Number(activity.todayTotal) || 0;
        const compRate = total > 0 ? Math.round((completed / total) * 100) : 0;
        const score = (compRate * 10) + (streak * 5) + (completed * 2);

        entries.push({
          username: uObj.username || uName,
          fullName: uObj.fullName || uObj.username || uName,
          photo: uObj.photo || '',
          highestStreak: streak,
          todayCompleted: completed,
          todayTotal: total,
          completionRate: compRate,
          score,
          isCurrentUser: (uObj.username || uName).toLowerCase() === curr
        });
      }
    }

    entries.sort((a, b) => b.score - a.score || b.highestStreak - a.highestStreak);

    const capped = entries.slice(0, limit);
    const ranked = capped.map((item, idx) => ({
      ...item,
      rank: idx + 1,
      badge: idx === 0 ? '🥇' : (idx === 1 ? '🥈' : (idx === 2 ? '🥉' : '🎖️'))
    }));

    return {
      leaderboard: ranked,
      totalParticipants: entries.length
    };
  }

  // ==========================================
  // SEARCH & ADMIN OPERATIONS
  // ==========================================
  async searchUsers(query, currentUsername, limit = 20) {
    const q = (query || '').toLowerCase().trim();
    const curr = (currentUsername || '').toLowerCase().trim();
    const results = [];
    const maxResults = Math.min(Math.max(1, limit), 20);
    const seenUsernames = new Set();

    if (this.mode === 'firestore') {
      const queries = [];
      const endQ = q + '\uf8ff';
      // Buffer query limit slightly so excluded accounts (self, soft-deleted, system) do not starve the results below maxResults
      const queryLimit = Math.min(maxResults + 10, 30);

      // 1. Username prefix range query
      queries.push(
        this.firestore.collection('users')
          .where('username', '>=', q)
          .where('username', '<=', endQ)
          .limit(queryLimit)
          .get()
      );

      // 2. Email query (strictly exact full email match, case-insensitive, verified emails only)
      const emailQueryIdx = q.includes('@') ? queries.length : -1;
      if (q.includes('@')) {
        queries.push(
          this.firestore.collection('users')
            .where('email', '==', q)
            .limit(queryLimit)
            .get()
        );
      }

      // 3. Normalized full name prefix range query (case-insensitive prefix search)
      queries.push(
        this.firestore.collection('users')
          .where('fullNameLower', '>=', q)
          .where('fullNameLower', '<=', endQ)
          .limit(queryLimit)
          .get()
      );

      const snapshots = await Promise.all(queries);
      for (let snapIdx = 0; snapIdx < snapshots.length; snapIdx++) {
        const snap = snapshots[snapIdx];
        const isEmailBranch = snapIdx === emailQueryIdx;
        for (const doc of snap.docs) {
          if (results.length >= maxResults) break;
          const u = doc.data() || {};
          if (isEmailBranch && u.emailVerified !== true) continue;
          const docId = (doc.id || '').toLowerCase().trim();
          const objUsername = (u.username || '').toLowerCase().trim();
          const uname = objUsername || docId;
          const email = (u.email || '').toLowerCase().trim();
          const emailPrefix = email ? email.split('@')[0] : '';

          // Caller self-exclusion: exclude if calling user matches username, docId, or email prefix
          if (uname === curr || docId === curr || (emailPrefix && emailPrefix === curr)) continue;
          if (u.isDeleted || u.deleted_at) continue;
          if (isSystemAccount(uname, u) || isSystemAccount(docId, u)) continue;

          const effectiveUsername = u.username || doc.id;
          const effectiveKey = effectiveUsername.toLowerCase();
          if (seenUsernames.has(effectiveKey)) continue;

          seenUsernames.add(effectiveKey);
          results.push({
            username: effectiveUsername,
            fullName: u.fullName || effectiveUsername,
            photo: u.photo || '',
            uid: extractSafeFirebaseUid(u, doc.id)
          });
        }
      }
      return results;
    }

    let count = 0;

    for (const [key, uObj] of this.memoryCache.users.entries()) {
      const mapKey = (key || '').toLowerCase().trim();
      const objUsername = (uObj.username || '').toLowerCase().trim();
      const uname = objUsername || mapKey;
      const email = (uObj.email || '').toLowerCase().trim();
      const emailPrefix = email ? email.split('@')[0] : '';
      const rawFullName = uObj.fullName || '';
      const fnLower = (uObj.fullNameLower || rawFullName).toLowerCase().trim();

      if (uname === curr || mapKey === curr || (emailPrefix && emailPrefix === curr)) continue;
      if (uObj.isDeleted || uObj.deleted_at) continue;
      if (isSystemAccount(uname, uObj) || isSystemAccount(mapKey, uObj)) continue;

      const effectiveUsername = uObj.username || key;
      const effectiveKey = effectiveUsername.toLowerCase();
      if (seenUsernames.has(effectiveKey)) continue;

      // Prefix range matching identical to Firestore mode (no substring / contains matching)
      const matchMapKey = mapKey.startsWith(q);
      const matchUsername = objUsername ? objUsername.startsWith(q) : false;
      const matchFullName = fnLower.startsWith(q);
      const matchEmail = q.includes('@') ? (email === q && uObj.emailVerified === true) : false;

      if (matchMapKey || matchUsername || matchFullName || matchEmail) {
        seenUsernames.add(effectiveKey);
        results.push({
          username: effectiveUsername,
          fullName: uObj.fullName || effectiveUsername,
          photo: uObj.photo || '',
          uid: extractSafeFirebaseUid(uObj, key)
        });
        count++;
        if (count >= maxResults) break;
      }
    }
    return results;
  }

  /**
   * Batched lookup of `_private` docs for a list of usernames (eliminates N+1 in user search).
   * Returns Map<lowercaseUsername, privateDocData>.
   */
  async getUsersPrivateBatch(usernames) {
    const result = new Map();
    if (!Array.isArray(usernames) || usernames.length === 0) return result;
    const keys = [...new Set(usernames.map(u => String(u || '').toLowerCase().trim()).filter(Boolean))];
    if (keys.length === 0) return result;

    if (this.mode === 'firestore') {
      const refs = keys.map(k => this.firestore.collection('_private').doc(k));
      const snaps = await this.firestore.getAll(...refs);
      for (const snap of snaps) {
        if (snap.exists) {
          result.set(snap.id.toLowerCase(), snap.data() || {});
        }
      }
      return result;
    }

    for (const k of keys) {
      const u = this.memoryCache.users.get(k);
      if (u) result.set(k, u);
    }
    return result;
  }

  async getAllUsersForAdmin(options = {}) {
    const rawLimit = parseInt(options.limit, 10);
    const pageSize = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 200) : 50;
    const startAfterCursor = options.startAfter ? String(options.startAfter).toLowerCase().trim() : null;

    if (this.mode === 'firestore') {
      const { FieldPath } = require('firebase-admin/firestore');
      const colRef = this.firestore.collection('users');
      let q = colRef.orderBy(FieldPath.documentId()).limit(pageSize + 1);
      if (startAfterCursor) {
        q = q.startAfter(startAfterCursor);
      }
      const [snap, countSnap] = await Promise.all([
        q.get(),
        colRef.count().get().catch(() => null)
      ]);
      const docs = snap.docs;
      const hasMore = docs.length > pageSize;
      const pageDocs = hasMore ? docs.slice(0, pageSize) : docs;
      const users = pageDocs.map(doc => {
        const u = doc.data() || {};
        return {
          username: u.username || doc.id,
          email: u.email || 'N/A',
          plan: u.plan || 'free',
          habitCount: (u.basic_habit_names || []).length,
          createdAt: u.createdAt || 'Unknown'
        };
      });
      const nextCursor = hasMore && pageDocs.length > 0 ? pageDocs[pageDocs.length - 1].id : null;
      const totalUsers = countSnap && typeof countSnap.data === 'function'
        ? Number(countSnap.data().count)
        : users.length;
      return { users, totalUsers, nextCursor, hasMore };
    }

    // Local adapter: deduplicate canonical entries, sort by username, and apply cursor pagination
    const seen = new Set();
    const allUsers = [];
    for (const [k, u] of this.memoryCache.users.entries()) {
      if (!u) continue;
      const canonical = (u.username || k).toLowerCase();
      if (seen.has(canonical)) continue;
      seen.add(canonical);
      allUsers.push({
        _sortKey: canonical,
        username: u.username || k,
        email: u.email || 'N/A',
        plan: u.plan || 'free',
        habitCount: (u.basic_habit_names || []).length,
        createdAt: u.createdAt || 'Unknown'
      });
    }
    allUsers.sort((a, b) => a._sortKey.localeCompare(b._sortKey));
    const totalUsers = allUsers.length;
    const filtered = startAfterCursor
      ? allUsers.filter(u => u._sortKey > startAfterCursor)
      : allUsers;
    const hasMore = filtered.length > pageSize;
    const pageSlice = (hasMore ? filtered.slice(0, pageSize) : filtered).map(({ _sortKey, ...rest }) => rest);
    const nextCursor = hasMore && pageSlice.length > 0
      ? pageSlice[pageSlice.length - 1].username.toLowerCase()
      : null;

    return { users: pageSlice, totalUsers, nextCursor, hasMore };
  }

  // =============================================
  // PERSISTENT AI USAGE COUNTERS (_usage)
  // =============================================
  async getUsageCount(key) {
    await this.init();
    const docId = String(key).replace(/\//g, '_');
    if (this.mode === 'firestore') {
      const snap = await this.firestore.collection('_usage').doc(docId).get();
      if (!snap.exists) return 0;
      return Number(snap.data().count) || 0;
    }
    const rec = this.memoryCache.usage.get(docId);
    return rec ? (Number(rec.count) || 0) : 0;
  }

  async incrementUsageCount(key, delta = 1, meta = {}) {
    await this.init();
    const docId = String(key).replace(/\//g, '_');
    const nowIso = new Date().toISOString();
    if (this.mode === 'firestore') {
      const { FieldValue } = require('firebase-admin/firestore');
      const ref = this.firestore.collection('_usage').doc(docId);
      await ref.set(
        Object.assign({ count: FieldValue.increment(delta), updatedAt: nowIso }, meta),
        { merge: true }
      );
      const snap = await ref.get();
      return snap.exists ? (Number(snap.data().count) || 0) : delta;
    }
    const prev = this.memoryCache.usage.get(docId);
    const nextCount = (prev ? (Number(prev.count) || 0) : 0) + delta;
    this.memoryCache.usage.set(docId, Object.assign({ count: nextCount, updatedAt: nowIso }, meta));
    await this.persistAsync();
    return nextCount;
  }

  resetUsageCounters() {
    this.memoryCache.usage.clear();
    if (this.mode === 'async-local' && this.isInitialized) {
      this.persistAsync().catch(() => {});
    }
  }

  // =============================================
  // PERSISTENT WEBHOOK IDEMPOTENCY (_webhook_events)
  // =============================================
  async hasProcessedWebhookEvent(eventId) {
    await this.init();
    const docId = crypto.createHash('sha256').update(String(eventId)).digest('hex');
    const now = Date.now();
    if (this.mode === 'firestore') {
      const snap = await this.firestore.collection('_webhook_events').doc(docId).get();
      if (!snap.exists) return false;
      const data = snap.data();
      if (data.expiresAt && new Date(data.expiresAt).getTime() < now) return false;
      return true;
    }
    const rec = this.memoryCache.webhookEvents.get(docId);
    if (!rec) return false;
    if (rec.expiresAt && new Date(rec.expiresAt).getTime() < now) {
      this.memoryCache.webhookEvents.delete(docId);
      return false;
    }
    return true;
  }

  async markWebhookEventProcessed(eventId, ttlDays = 30) {
    await this.init();
    const docId = crypto.createHash('sha256').update(String(eventId)).digest('hex');
    const now = Date.now();
    const record = {
      eventId: String(eventId).slice(0, 256),
      processedAt: new Date(now).toISOString(),
      expiresAt: new Date(now + ttlDays * 24 * 60 * 60 * 1000).toISOString()
    };
    if (this.mode === 'firestore') {
      await this.firestore.collection('_webhook_events').doc(docId).set(record);
      return record;
    }
    this.memoryCache.webhookEvents.set(docId, record);
    await this.persistAsync();
    return record;
  }

  // Atomic claim for webhook event idempotency (prevents concurrent replay races)
  async claimWebhookEvent(eventId, ttlDays = 30) {
    await this.init();
    const docId = crypto.createHash('sha256').update(String(eventId)).digest('hex');
    const now = Date.now();
    const record = {
      eventId: String(eventId).slice(0, 256),
      processedAt: new Date(now).toISOString(),
      expiresAt: new Date(now + ttlDays * 24 * 60 * 60 * 1000).toISOString()
    };

    if (this.mode === 'firestore') {
      const ref = this.firestore.collection('_webhook_events').doc(docId);
      return this.firestore.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (snap.exists) {
          const data = snap.data() || {};
          if (!data.expiresAt || new Date(data.expiresAt).getTime() >= now) {
            return { claimed: false, existing: data };
          }
        }
        tx.set(ref, record);
        return { claimed: true, record };
      });
    }

    const prevLock = this._webhookClaimLocks.get(docId) || Promise.resolve();
    let release;
    const nextLock = new Promise(resolve => { release = resolve; });
    this._webhookClaimLocks.set(docId, prevLock.then(() => nextLock));
    await prevLock;
    try {
      const existing = this.memoryCache.webhookEvents.get(docId);
      if (existing && (!existing.expiresAt || new Date(existing.expiresAt).getTime() >= now)) {
        return { claimed: false, existing };
      }
      this.memoryCache.webhookEvents.set(docId, record);
      await this.persistAsync();
      return { claimed: true, record };
    } finally {
      release();
    }
  }

  // =============================================
  // SERVER-PERSISTED ORDERS (_orders)
  // =============================================
  async createPaymentOrder(order) {
    await this.init();
    if (!order || !order.orderId) throw new Error('orderId is required');
    const orderId = String(order.orderId).trim();
    const normalized = {
      orderId,
      username: String(order.username || '').toLowerCase().trim(),
      itemId: String(order.itemId || '').trim(),
      itemType: String(order.itemType || 'plan').trim(),
      amountCents: Number.isSafeInteger(order.amountCents) ? order.amountCents : 0,
      currency: String(order.currency || 'USD').toUpperCase().trim(),
      couponCode: order.couponCode ? String(order.couponCode).toUpperCase().trim() : null,
      status: String(order.status || 'pending'),
      createdAt: order.createdAt || new Date().toISOString(),
      expiresAt: order.expiresAt || new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
    };
    if (this.mode === 'firestore') {
      await this.firestore.collection('_orders').doc(orderId).set(normalized);
      return normalized;
    }
    this.memoryCache.orders.set(orderId, normalized);
    await this.persistAsync();
    return normalized;
  }

  async getPaymentOrder(orderId) {
    await this.init();
    if (!orderId) return null;
    const key = String(orderId).trim();
    if (this.mode === 'firestore') {
      const snap = await this.firestore.collection('_orders').doc(key).get();
      return snap.exists ? snap.data() : null;
    }
    return this.memoryCache.orders.get(key) || null;
  }

  async updatePaymentOrder(orderId, patch = {}) {
    await this.init();
    if (!orderId) return null;
    const key = String(orderId).trim();
    const updatedPatch = { ...patch, updatedAt: new Date().toISOString() };
    if (this.mode === 'firestore') {
      const ref = this.firestore.collection('_orders').doc(key);
      await ref.set(updatedPatch, { merge: true });
      const snap = await ref.get();
      return snap.exists ? snap.data() : null;
    }
    const existing = this.memoryCache.orders.get(key);
    if (!existing) return null;
    const next = { ...existing, ...updatedPatch };
    this.memoryCache.orders.set(key, next);
    await this.persistAsync();
    return next;
  }

  // =============================================
  // TRANSACTIONAL PROMO / COUPON REDEMPTION (_coupons)
  // =============================================
  async createCoupon({ code, discountCents = 0, discountPercent = 0, maxPerUser = 1, maxGlobalUses = null, expiresAt = null, active = true } = {}) {
    await this.init();
    const normCode = String(code || '').toUpperCase().trim();
    if (!normCode || !/^[A-Z0-9_-]{2,40}$/.test(normCode)) {
      throw new Error('Invalid coupon code format.');
    }
    const intDiscountCents = Number(discountCents) || 0;
    const intDiscountPercent = Number(discountPercent) || 0;
    if (!Number.isSafeInteger(intDiscountCents) || intDiscountCents < 0 || intDiscountCents > 10000000) {
      throw new Error('discountCents must be an integer between 0 and 10000000.');
    }
    if (!Number.isSafeInteger(intDiscountPercent) || intDiscountPercent < 0 || intDiscountPercent > 100) {
      throw new Error('discountPercent must be an integer between 0 and 100.');
    }
    const intMaxPerUser = (maxPerUser === null || maxPerUser === undefined) ? 1 : Number(maxPerUser);
    if (!Number.isSafeInteger(intMaxPerUser) || intMaxPerUser < 1 || intMaxPerUser > 1000) {
      throw new Error('maxPerUser must be a safe positive integer.');
    }
    const intMaxGlobal = (maxGlobalUses === null || maxGlobalUses === undefined) ? null : Number(maxGlobalUses);
    if (intMaxGlobal !== null && (!Number.isSafeInteger(intMaxGlobal) || intMaxGlobal < 1 || intMaxGlobal > 10000000)) {
      throw new Error('maxGlobalUses must be null or a safe positive integer.');
    }

    const couponDoc = {
      code: normCode,
      discountCents: intDiscountCents,
      discountPercent: intDiscountPercent,
      maxPerUser: intMaxPerUser,
      maxGlobalUses: intMaxGlobal,
      globalUses: 0,
      expiresAt: expiresAt ? new Date(expiresAt).toISOString() : null,
      active: Boolean(active),
      redemptions: {},
      createdAt: new Date().toISOString()
    };

    if (this.mode === 'firestore') {
      const { redemptions, ...firestoreMeta } = couponDoc;
      await this.firestore.collection('_coupons').doc(normCode).set(firestoreMeta);
      return couponDoc;
    }
    this.memoryCache.coupons.set(normCode, couponDoc);
    await this.persistAsync();
    return couponDoc;
  }

  async redeemCoupon({ code, username, basePriceCents } = {}) {
    await this.init();
    const normCode = String(code || '').toUpperCase().trim();
    const normUser = String(username || '').toLowerCase().trim();
    if (!normCode || !normUser || !Number.isSafeInteger(basePriceCents) || basePriceCents < 0 || basePriceCents > 10000000) {
      return { ok: false, status: 400, code: 'INVALID_COUPON_REQUEST', error: 'Invalid coupon or integer price amount.' };
    }

    const computeAndValidate = (coupon, userUseCount) => {
      if (!coupon) {
        return { ok: false, status: 404, code: 'COUPON_NOT_FOUND', error: 'Coupon code not found.' };
      }
      if (!coupon.active) {
        return { ok: false, status: 409, code: 'COUPON_INACTIVE', error: 'This coupon is no longer active.' };
      }
      if (coupon.expiresAt && new Date(coupon.expiresAt).getTime() <= Date.now()) {
        return { ok: false, status: 409, code: 'COUPON_EXPIRED', error: 'This coupon has expired.' };
      }
      const maxPerUser = Number.isSafeInteger(coupon.maxPerUser) ? coupon.maxPerUser : 1;
      if (userUseCount >= maxPerUser) {
        return { ok: false, status: 409, code: 'COUPON_ALREADY_REDEEMED', error: 'You have already redeemed this coupon the maximum number of times.' };
      }
      if (coupon.maxGlobalUses !== null && coupon.maxGlobalUses !== undefined && (coupon.globalUses || 0) >= coupon.maxGlobalUses) {
        return { ok: false, status: 409, code: 'COUPON_EXHAUSTED', error: 'This coupon has reached its global redemption limit.' };
      }
      let discount = 0;
      if (Number.isSafeInteger(coupon.discountPercent) && coupon.discountPercent > 0) {
        discount += Math.floor((basePriceCents * coupon.discountPercent) / 100);
      }
      if (Number.isSafeInteger(coupon.discountCents) && coupon.discountCents > 0) {
        discount += coupon.discountCents;
      }
      const discountAppliedCents = Math.min(basePriceCents, Math.max(0, discount));
      const finalPriceCents = Math.max(0, basePriceCents - discountAppliedCents);
      return { ok: true, discountAppliedCents, finalPriceCents };
    };

    if (this.mode === 'firestore') {
      const couponRef = this.firestore.collection('_coupons').doc(normCode);
      const userRedeemRef = couponRef.collection('redemptions').doc(normUser);
      return this.firestore.runTransaction(async (tx) => {
        const [cSnap, uSnap] = await Promise.all([tx.get(couponRef), tx.get(userRedeemRef)]);
        const coupon = cSnap.exists ? cSnap.data() : null;
        const userCount = uSnap.exists ? (Number(uSnap.data().count) || 0) : 0;
        const check = computeAndValidate(coupon, userCount);
        if (!check.ok) return check;
        const nowIso = new Date().toISOString();
        tx.update(couponRef, { globalUses: (coupon.globalUses || 0) + 1, updatedAt: nowIso });
        tx.set(userRedeemRef, { username: normUser, count: userCount + 1, lastRedeemedAt: nowIso });
        return {
          ok: true,
          couponCode: normCode,
          discountAppliedCents: check.discountAppliedCents,
          finalPriceCents: check.finalPriceCents
        };
      });
    }

    const prevLock = this._couponLocks.get(normCode) || Promise.resolve();
    let release;
    const nextLock = new Promise(resolve => { release = resolve; });
    this._couponLocks.set(normCode, prevLock.then(() => nextLock));
    await prevLock;
    try {
      const coupon = this.memoryCache.coupons.get(normCode) || null;
      const redemptions = (coupon && coupon.redemptions && typeof coupon.redemptions === 'object') ? coupon.redemptions : {};
      const userCount = Number(redemptions[normUser]?.count) || 0;
      const check = computeAndValidate(coupon, userCount);
      if (!check.ok) return check;

      coupon.globalUses = (coupon.globalUses || 0) + 1;
      redemptions[normUser] = { username: normUser, count: userCount + 1, lastRedeemedAt: new Date().toISOString() };
      coupon.redemptions = redemptions;
      this.memoryCache.coupons.set(normCode, coupon);
      await this.persistAsync();
      return {
        ok: true,
        couponCode: normCode,
        discountAppliedCents: check.discountAppliedCents,
        finalPriceCents: check.finalPriceCents
      };
    } finally {
      release();
    }
  }

  // =============================================
  // PERSISTENT PER-ACCOUNT LOGIN THROTTLING (_login_attempts)
  // =============================================
  async getLoginThrottle(username) {
    await this.init();
    const key = String(username || '').trim().toLowerCase();
    if (!key) return null;
    if (this.mode === 'firestore') {
      const snap = await this.firestore.collection('_login_attempts').doc(key).get();
      return snap.exists ? snap.data() : null;
    }
    return this.memoryCache.loginAttempts.get(key) || null;
  }

  async recordLoginFailure(username, options = {}) {
    await this.init();
    const key = String(username || '').trim().toLowerCase();
    if (!key) return null;
    const windowMs = options.windowMs || 15 * 60 * 1000;
    const threshold = options.threshold || 5;
    const baseLockMs = options.baseLockMs || 30 * 1000;
    const maxLockMs = options.maxLockMs || 30 * 60 * 1000;
    const now = Date.now();

    const computeNext = (prev) => {
      let failures = 1;
      let windowStart = now;
      if (prev && typeof prev.windowStart === 'number' && (now - prev.windowStart) <= windowMs) {
        failures = (Number(prev.failures) || 0) + 1;
        windowStart = prev.windowStart;
      }
      let lockedUntil = 0;
      if (failures >= threshold) {
        const exponent = Math.min(10, failures - threshold);
        const lockDuration = Math.min(maxLockMs, baseLockMs * Math.pow(2, exponent));
        lockedUntil = now + lockDuration;
      }
      return {
        username: key,
        failures,
        windowStart,
        lockedUntil,
        updatedAt: new Date(now).toISOString()
      };
    };

    if (this.mode === 'firestore') {
      const ref = this.firestore.collection('_login_attempts').doc(key);
      return this.firestore.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        const next = computeNext(snap.exists ? snap.data() : null);
        tx.set(ref, next);
        return next;
      });
    }

    const prev = this.memoryCache.loginAttempts.get(key) || null;
    const next = computeNext(prev);
    this.memoryCache.loginAttempts.set(key, next);
    await this.persistAsync();
    return next;
  }

  async clearLoginFailures(username) {
    await this.init();
    const key = String(username || '').trim().toLowerCase();
    if (!key) return;
    if (this.mode === 'firestore') {
      await this.firestore.collection('_login_attempts').doc(key).delete().catch(() => {});
      return;
    }
    if (this.memoryCache.loginAttempts.delete(key)) {
      await this.persistAsync();
    }
  }

  resetLoginThrottles() {
    this.memoryCache.loginAttempts.clear();
    if (this.mode === 'async-local' && this.isInitialized) {
      this.persistAsync().catch(() => {});
    }
  }

  // =============================================
  // ADMIN SECURITY AUDIT LOG (_admin_audit)
  // =============================================
  async recordAdminAuditEvent(event = {}) {
    await this.init();
    const cleanStr = (val, maxLen = 128) =>
      String(val || '').replace(/[\r\n\x00-\x1f\x7f]/g, ' ').trim().slice(0, maxLen);

    const record = {
      id: 'audit_' + crypto.randomUUID(),
      action: cleanStr(event.action || 'admin.event', 64),
      outcome: cleanStr(event.outcome || 'info', 32),
      ip: cleanStr(event.ip || '', 64),
      requestId: cleanStr(event.requestId || '', 64),
      target: cleanStr(event.target || '', 128),
      timestamp: new Date().toISOString()
    };

    if (this.mode === 'firestore' && this.firestore) {
      await this.firestore.collection('_admin_audit').doc(record.id).set(record);
      return record;
    }

    if (!Array.isArray(this.memoryCache.adminAudit)) {
      this.memoryCache.adminAudit = [];
    }
    this.memoryCache.adminAudit.push(record);
    if (this.memoryCache.adminAudit.length > 1000) {
      this.memoryCache.adminAudit = this.memoryCache.adminAudit.slice(-1000);
    }
    await this.persistAsync();
    return record;
  }

  async getAdminAuditEvents(limit = 100) {
    await this.init();
    const capped = Math.min(Math.max(parseInt(limit, 10) || 100, 1), 500);
    if (this.mode === 'firestore' && this.firestore) {
      const snap = await this.firestore.collection('_admin_audit')
        .orderBy('timestamp', 'desc')
        .limit(capped)
        .get();
      return snap.docs.map(d => d.data());
    }
    const arr = Array.isArray(this.memoryCache.adminAudit) ? this.memoryCache.adminAudit : [];
    return arr.slice(-capped).reverse();
  }

  /**
   * Health check probe for Render, uptime monitors, and container orchestrators.
   * Probes Firestore connectivity or local memory cache readiness.
   */
  async checkHealth() {
    if (this.mode === 'firestore') {
      if (!this.firestore) {
        return { healthy: false, error: 'Firestore client not initialized' };
      }
      try {
        const timeoutPromise = new Promise((_, reject) =>
          setTimeout(() => reject(new Error('Firestore health probe timed out after 3000ms')), 3000)
        );
        const probePromise = this.firestore.collection('_private').doc('health_probe').get();
        await Promise.race([probePromise, timeoutPromise]);
        return { healthy: true };
      } catch (err) {
        return { healthy: false, error: err.message };
      }
    }

    try {
      if (!this.memoryCache || !this.memoryCache.users) {
        return { healthy: false, error: 'Local cache uninitialized' };
      }
      return { healthy: true };
    } catch (err) {
      return { healthy: false, error: err.message };
    }
  }
}

const dbAdapter = new DatabaseAdapter();
dbAdapter.DatabaseAdapter = DatabaseAdapter;
dbAdapter.PROTECTED_USER_FIELDS = PROTECTED_USER_FIELDS;
dbAdapter.stripProtectedUserFields = stripProtectedUserFields;
module.exports = dbAdapter;
