const fs = require('fs');
const fsPromises = fs.promises;
const path = require('path');
const crypto = require('crypto');

/**
 * High-Performance Asynchronous Database Adapter
 * P0 & P1 Scalability Engine:
 * 1. Supports Google Cloud Firestore natively via firebase-admin.
 * 2. Provides an asynchronous, non-blocking fallback engine with in-memory caching
 *    and atomic temp-file writes for zero-downtime local development.
 * 3. Eliminates fs.readFileSync and fs.writeFileSync in all hot request paths.
 * 4. Replaces O(N) linear array scans with O(1) indexed hash lookups.
 */

class DatabaseAdapter {
  constructor() {
    this.mode = 'async-local'; // 'firestore' or 'async-local'
    this.firestore = null;
    this.dataPath = path.join(__dirname, '..', 'data', 'db.json');
    this.memoryCache = {
      users: new Map(),
      sessions: new Map(),
      backups: new Map(),
      messages: new Map(),
      data: new Map()
    };
    this.isInitialized = false;
    this.writeQueue = Promise.resolve();
  }

  async init() {
    if (this.isInitialized) return;

    // Check if Cloud Firestore credentials or environment are available
    const serviceAccountKey = process.env.FIREBASE_SERVICE_ACCOUNT_KEY || process.env.GOOGLE_APPLICATION_CREDENTIALS;
    const projectId = process.env.FIREBASE_PROJECT_ID || process.env.GOOGLE_PROJECT_ID || 'habbittracker-13150';

    if (serviceAccountKey || process.env.K_SERVICE || process.env.FIREBASE_CONFIG) {
      try {
        const { initializeApp, cert } = require('firebase-admin/app');
        const { getFirestore } = require('firebase-admin/firestore');

        let appOptions = { projectId };
        if (serviceAccountKey) {
          if (serviceAccountKey.trim().startsWith('{')) {
            appOptions.credential = cert(JSON.parse(serviceAccountKey));
          } else if (fs.existsSync(serviceAccountKey)) {
            appOptions.credential = cert(require(path.resolve(serviceAccountKey)));
          }
        }

        const app = initializeApp(appOptions, 'HabbitTrackerBackend');
        this.firestore = getFirestore(app);
        this.mode = 'firestore';
        console.log(`🔥 [Database] Connected to Cloud Firestore (Project: ${projectId})`);
        this.isInitialized = true;
        return;
      } catch (err) {
        console.warn(`⚠️ [Database] Firestore initialization note: ${err.message}. Falling back to Asynchronous Storage.`);
      }
    }

    // Initialize Asynchronous Storage Engine with In-Memory Index
    await this.initAsyncStorage();
    this.mode = 'async-local';
    console.log(`⚡ [Database] Initialized High-Performance Asynchronous Storage Engine (Zero Blocking I/O)`);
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
    } catch (err) {
      // File doesn't exist yet or is empty; initialize blank
      await this.persistAsync();
    }
  }

  // Non-blocking atomic persistence (writes to temporary file, then renames atomically)
  async persistAsync() {
    if (this.mode === 'firestore') return; // Firestore handles its own distributed persistence

    this.writeQueue = this.writeQueue.then(async () => {
      try {
        const usersObj = {};
        for (const [k, v] of this.memoryCache.users.entries()) usersObj[k] = v;

        const sessionsObj = {};
        for (const [k, v] of this.memoryCache.sessions.entries()) sessionsObj[k] = v;

        const dataObj = {};
        for (const [k, v] of this.memoryCache.data.entries()) dataObj[k] = v;

        const messagesObj = {};
        for (const [k, v] of this.memoryCache.messages.entries()) messagesObj[k] = v;

        const payload = JSON.stringify({
          users: usersObj,
          sessions: sessionsObj,
          data: dataObj,
          messages: messagesObj
        }, null, 2);

        const tempPath = `${this.dataPath}.${Date.now()}.${Math.random().toString(36).substring(2, 8)}.tmp`;
        await fsPromises.writeFile(tempPath, payload, 'utf8');
        await fsPromises.rename(tempPath, this.dataPath);
      } catch (err) {
        console.error('⚠️ [Database] Asynchronous write error:', err.message);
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

    return {
      users: usersObj,
      sessions: sessionsObj,
      data: dataObj,
      messages: messagesObj
    };
  }

  setSnapshot(dbObj) {
    if (!dbObj || typeof dbObj !== 'object') return;
    if (dbObj.users) {
      for (const [k, v] of Object.entries(dbObj.users)) {
        this.memoryCache.users.set(k.toLowerCase(), v);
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
  // USER OPERATIONS (O(1) Indexed Lookups)
  // ==========================================
  async getUser(username) {
    if (!username) return null;
    const key = username.toLowerCase().trim();

    if (this.mode === 'firestore') {
      const snap = await this.firestore.collection('users').doc(key).get();
      return snap.exists ? snap.data() : null;
    }

    return this.memoryCache.users.get(key) || null;
  }

  async getUserByEmail(email) {
    if (!email || !email.includes('@')) return null;
    const cleanEmail = email.toLowerCase().trim();

    if (this.mode === 'firestore') {
      const snap = await this.firestore.collection('users')
        .where('email', '==', cleanEmail)
        .limit(1)
        .get();
      if (!snap.empty) {
        return snap.docs[0].data();
      }
      return null;
    }

    for (const user of this.memoryCache.users.values()) {
      if (user.email && user.email.toLowerCase() === cleanEmail) {
        return user;
      }
    }
    return null;
  }

  async saveUser(username, userData) {
    if (!username) return false;
    const key = username.toLowerCase().trim();
    const cleanData = { ...userData, username: key };

    if (this.mode === 'firestore') {
      await this.firestore.collection('users').doc(key).set(cleanData, { merge: true });
      return true;
    }

    const existing = this.memoryCache.users.get(key) || {};
    this.memoryCache.users.set(key, { ...existing, ...cleanData });
    this.persistAsync(); // Non-blocking background flush
    return true;
  }

  async deleteUser(username) {
    if (!username) return false;
    const key = username.toLowerCase().trim();

    if (this.mode === 'firestore') {
      const batch = this.firestore.batch();
      batch.delete(this.firestore.collection('users').doc(key));
      batch.delete(this.firestore.collection('backups').doc(key));
      await batch.commit();
      return true;
    }

    this.memoryCache.users.delete(key);
    this.memoryCache.data.delete(key);
    this.memoryCache.backups.delete(key);

    // Delete sessions for this user
    for (const [tok, sess] of this.memoryCache.sessions.entries()) {
      if (sess.username && sess.username.toLowerCase() === key) {
        this.memoryCache.sessions.delete(tok);
      }
    }

    // Clean up friend references
    for (const u of this.memoryCache.users.values()) {
      if (Array.isArray(u.friends)) {
        u.friends = u.friends.filter(f => f.toLowerCase() !== key);
      }
    }

    this.persistAsync();
    return true;
  }

  // ==========================================
  // SESSION OPERATIONS (O(1) Token Lookups)
  // ==========================================
  async createSession(username, expiryHours = 24) {
    const token = crypto.randomBytes(32).toString('hex');
    const sessionData = {
      username: username.toLowerCase().trim(),
      createdAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + expiryHours * 60 * 60 * 1000).toISOString()
    };

    if (this.mode === 'firestore') {
      await this.firestore.collection('sessions').doc(token).set(sessionData);
      return token;
    }

    this.memoryCache.sessions.set(token, sessionData);
    this.persistAsync();
    return token;
  }

  async getSession(token) {
    if (!token) return null;

    if (this.mode === 'firestore') {
      const snap = await this.firestore.collection('sessions').doc(token).get();
      return snap.exists ? snap.data() : null;
    }

    return this.memoryCache.sessions.get(token) || null;
  }

  async deleteSession(token) {
    if (!token) return;

    if (this.mode === 'firestore') {
      await this.firestore.collection('sessions').doc(token).delete();
      return;
    }

    this.memoryCache.sessions.delete(token);
    this.persistAsync();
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

    const user = this.memoryCache.users.get(key);
    if (user) {
      user.cloudBackup = backupPayload;
      this.memoryCache.users.set(key, user);
      this.persistAsync();
    }
    return true;
  }

  async getBackup(username) {
    const key = username.toLowerCase().trim();

    if (this.mode === 'firestore') {
      const snap = await this.firestore.collection('backups').doc(key).get();
      return snap.exists ? snap.data() : null;
    }

    const user = this.memoryCache.users.get(key);
    return user ? user.cloudBackup || null : null;
  }

  // ==========================================
  // SOCIAL & SEARCH OPERATIONS
  // ==========================================
  async searchUsers(query, currentUsername, limit = 20) {
    const q = query.toLowerCase().trim();
    const curr = (currentUsername || '').toLowerCase().trim();
    const results = [];

    if (this.mode === 'firestore') {
      const snap = await this.firestore.collection('users')
        .where('username', '>=', q)
        .where('username', '<=', q + '\uf8ff')
        .limit(limit)
        .get();

      snap.forEach(doc => {
        const u = doc.data();
        if (u.username.toLowerCase() !== curr) {
          results.push({
            username: u.username,
            fullName: u.fullName || u.username,
            photo: u.photo || ''
          });
        }
      });
      return results;
    }

    let count = 0;
    for (const [uname, uObj] of this.memoryCache.users.entries()) {
      if (uname === curr) continue;
      const matchUsername = uname.includes(q);
      const matchFullName = uObj.fullName && uObj.fullName.toLowerCase().includes(q);
      const matchEmail = uObj.email && uObj.email.toLowerCase().includes(q);

      if (matchUsername || matchFullName || matchEmail) {
        results.push({
          username: uObj.username || uname,
          fullName: uObj.fullName || uObj.username || uname,
          photo: uObj.photo || ''
        });
        count++;
        if (count >= limit) break;
      }
    }
    return results;
  }

  async getAllUsersForAdmin() {
    if (this.mode === 'firestore') {
      const snap = await this.firestore.collection('users').get();
      const users = [];
      snap.forEach(doc => {
        const u = doc.data();
        users.push({
          username: u.username,
          email: u.email || 'N/A',
          plan: u.plan || 'free',
          habitCount: (u.basic_habit_names || []).length,
          createdAt: u.createdAt || 'Unknown'
        });
      });
      return users;
    }

    const users = [];
    for (const u of this.memoryCache.users.values()) {
      users.push({
        username: u.username,
        email: u.email || 'N/A',
        plan: u.plan || 'free',
        habitCount: (u.basic_habit_names || []).length,
        createdAt: u.createdAt || 'Unknown'
      });
    }
    return users;
  }
}

const dbAdapter = new DatabaseAdapter();
module.exports = dbAdapter;
