// ===================================================================
// FIRESTORE STORE INTEGRATION TEST SUITE
// Proves that when DatabaseAdapter runs in Cloud Firestore mode:
// 1. User Registration & Login works and persists in Firestore
// 2. Habit Sync (GET & POST /api/sync) updates Firestore docs
// 3. Friends operations (add, requests, accept, list, profile) work
// 4. Friend Nudge validation works
// 5. Cloud Backup & Restore (POST & GET /api/backup) persists in Firestore
// 6. Leaderboard calculates rankings directly from Firestore store
// 7. Direct Firestore SDK inspection proves collections exist
// ===================================================================

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert');
const http = require('http');
const path = require('path');
const crypto = require('crypto');

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

// Enforce Firestore Storage Mode
process.env.DB_STORAGE_MODE = 'firestore';
process.env.NODE_ENV = 'development';
process.env.SESSION_SECRET = 'test-firestore-session-secret-12345';
process.env.ADMIN_PASSWORD = 'strong_test_admin_pass_12345';
process.env.PAYMENT_WEBHOOK_SECRET = 'test_webhook_secret_12345';
process.env.FIREBASE_PROJECT_ID = process.env.FIREBASE_PROJECT_ID || 'habbittracker-test';

// If emulator host is not set, default to standard local port 8080
if (!process.env.FIRESTORE_EMULATOR_HOST) {
  process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8080';
}

const db = require('../src/database');
const app = require('../server');

let server;
let baseUrl;

function makeRequest(method, endpoint, body = null, headers = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(endpoint, baseUrl);
    const reqHeaders = { ...headers };
    let postData = null;

    if (body) {
      postData = JSON.stringify(body);
      reqHeaders['Content-Type'] = 'application/json';
      reqHeaders['Content-Length'] = Buffer.byteLength(postData);
    }

    const options = {
      hostname: url.hostname,
      port: url.port,
      path: url.pathname + url.search,
      method: method,
      headers: reqHeaders
    };

    const req = http.request(options, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        let json = null;
        try {
          json = JSON.parse(data);
        } catch (_) {
          json = data;
        }
        resolve({
          statusCode: res.statusCode,
          headers: res.headers,
          data: json
        });
      });
    });

    req.on('error', (err) => reject(err));
    if (postData) {
      req.write(postData);
    }
    req.end();
  });
}

describe('Cloud Firestore Production Store Integration Tests', () => {
  let user1Token;
  let user2Token;
  const testId = Date.now().toString().slice(-6);
  const user1 = 'fs_u1_' + testId;
  const user2 = 'fs_u2_' + testId;
  const user1Pass = 'SecureFirestorePass1!';
  const user2Pass = 'SecureFirestorePass2!';

  before(async () => {
    // Initialize DatabaseAdapter in Firestore mode
    await db.init();
    assert.strictEqual(db.mode, 'firestore', 'Database adapter MUST be running in Firestore mode for these tests');

    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const port = server.address().port;
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  after(async () => {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  // 1. REGISTRATION & LOGIN ON FIRESTORE
  test('1. Firestore: User Registration and Login persist to Firestore store', async () => {
    // Register User 1
    const res1 = await makeRequest('POST', '/api/auth/register', {
      username: user1,
      password: user1Pass,
      email: `fs1_${testId}@example.com`,
      fullName: 'Firestore User One'
    });
    assert.ok([200, 201].includes(res1.statusCode), `Register failed: ${JSON.stringify(res1.data)}`);
    assert.ok(res1.data.token, 'Must return token');
    user1Token = res1.data.token;

    // Register User 2
    const res2 = await makeRequest('POST', '/api/auth/register', {
      username: user2,
      password: user2Pass,
      email: `fs2_${testId}@example.com`,
      fullName: 'Firestore User Two'
    });
    assert.ok([200, 201].includes(res2.statusCode), `Register failed: ${JSON.stringify(res2.data)}`);
    assert.ok(res2.data.token, 'Must return token');
    user2Token = res2.data.token;

    // Verify User 1 document physically exists in Firestore collection 'users'
    const userDocSnap = await db.firestore.collection('users').doc(user1.toLowerCase()).get();
    assert.strictEqual(userDocSnap.exists, true, 'User document must physically exist in Firestore users collection');
    assert.strictEqual(userDocSnap.data().username, user1.toLowerCase());

    // Verify Session document physically exists in Firestore collection 'sessions'
    // Sessions are keyed by SHA-256(token) — never the raw plaintext token
    const tokenHash = hashToken(user1Token);
    const sessionDocSnap = await db.firestore.collection('sessions').doc(tokenHash).get();
    assert.strictEqual(sessionDocSnap.exists, true, 'Session document must physically exist in Firestore sessions collection (keyed by SHA-256 hash)');
    assert.strictEqual(sessionDocSnap.data().username, user1.toLowerCase());

    // Test Login via endpoint
    const loginRes = await makeRequest('POST', '/api/auth/login', {
      username: user1,
      password: user1Pass
    });
    assert.strictEqual(loginRes.statusCode, 200);
    assert.ok(loginRes.data.token);
  });

  // 2. HABIT SYNC ON FIRESTORE
  test('2. Firestore: Habit Sync updates habits and activity in Firestore doc', async () => {
    const syncData = {
      basic_habit_names: ['Morning Meditation', 'Drink Water', 'Evening Read'],
      activity: {
        highestStreak: 7,
        todayCompleted: 2,
        todayTotal: 3
      }
    };

    const postSyncRes = await makeRequest(
      'POST',
      '/api/sync',
      syncData,
      { Authorization: `Bearer ${user1Token}` }
    );
    assert.strictEqual(postSyncRes.statusCode, 200, `Post sync failed: ${JSON.stringify(postSyncRes.data)}`);
    assert.strictEqual(postSyncRes.data.basic_habit_names.length, 3);

    // Verify GET /api/sync reads directly from Firestore
    const getSyncRes = await makeRequest(
      'GET',
      '/api/sync',
      null,
      { Authorization: `Bearer ${user1Token}` }
    );
    assert.strictEqual(getSyncRes.statusCode, 200);
    assert.deepStrictEqual(getSyncRes.data.basic_habit_names, syncData.basic_habit_names);

    // Direct Firestore verification
    const uDoc = await db.firestore.collection('users').doc(user1.toLowerCase()).get();
    assert.deepStrictEqual(uDoc.data().basic_habit_names, syncData.basic_habit_names);
    assert.strictEqual(uDoc.data().activity.highestStreak, 7);
  });

  // 3. FRIENDS SYSTEM ON FIRESTORE
  test('3. Firestore: Friend Request, Pending Requests, Accept, and Friends List', async () => {
    // User 1 sends friend request to User 2
    const addRes = await makeRequest(
      'POST',
      '/api/friends/add',
      { friendUsername: user2 },
      { Authorization: `Bearer ${user1Token}` }
    );
    assert.strictEqual(addRes.statusCode, 200, `Add friend failed: ${JSON.stringify(addRes.data)}`);

    // Verify User 2 sees incoming pending request
    const reqsRes = await makeRequest(
      'GET',
      '/api/friends/requests',
      null,
      { Authorization: `Bearer ${user2Token}` }
    );
    assert.strictEqual(reqsRes.statusCode, 200);
    assert.ok(Array.isArray(reqsRes.data.requests));
    assert.ok(reqsRes.data.requests.some(r => r.username.toLowerCase() === user1.toLowerCase()));

    // User 2 accepts request
    const acceptRes = await makeRequest(
      'POST',
      '/api/friends/accept',
      { friendUsername: user1 },
      { Authorization: `Bearer ${user2Token}` }
    );
    assert.strictEqual(acceptRes.statusCode, 200, `Accept failed: ${JSON.stringify(acceptRes.data)}`);

    // Verify both users show each other as confirmed friends
    const friendsRes1 = await makeRequest(
      'GET',
      '/api/friends',
      null,
      { Authorization: `Bearer ${user1Token}` }
    );
    assert.strictEqual(friendsRes1.statusCode, 200);
    assert.ok(friendsRes1.data.friends.some(f => f.username.toLowerCase() === user2.toLowerCase()));

    // Verify friend's private profile access (streaks and activity stats)
    const profileRes = await makeRequest(
      'GET',
      `/api/friends/${user1}`,
      null,
      { Authorization: `Bearer ${user2Token}` }
    );
    assert.strictEqual(profileRes.statusCode, 200);
    assert.strictEqual(profileRes.data.isFriend, true);
    assert.strictEqual(profileRes.data.highestStreak, 7);
  });

  // 4. FRIEND NUDGE ON FIRESTORE
  test('4. Firestore: Friend Nudge validates confirmed friendship', async () => {
    // Legitimate nudge between confirmed friends
    const nudgeRes = await makeRequest(
      'POST',
      '/api/friends/nudge',
      { friendUsername: user2, emoji: '⚡' },
      { Authorization: `Bearer ${user1Token}` }
    );
    assert.strictEqual(nudgeRes.statusCode, 200, `Nudge failed: ${JSON.stringify(nudgeRes.data)}`);
    assert.strictEqual(nudgeRes.data.success, true);

    // Self-nudge attempt -> denied
    const selfNudge = await makeRequest(
      'POST',
      '/api/friends/nudge',
      { friendUsername: user1, emoji: '⚡' },
      { Authorization: `Bearer ${user1Token}` }
    );
    assert.ok([400, 403].includes(selfNudge.statusCode), 'Self-nudge must be denied');
  });

  // 5. CLOUD BACKUP ON FIRESTORE
  test('5. Firestore: Cloud Backup & Restore persists to Firestore backups collection', async () => {
    const backupPayload = {
      version: '2.0',
      exportedAt: new Date().toISOString(),
      habits: [
        { id: 'h1', name: 'Workout 45m', streak: 14 },
        { id: 'h2', name: 'Clean Code', streak: 30 }
      ],
      completions: { '2026-09-28': { h1: true, h2: true } },
      activity: { highestStreak: 30, todayCompleted: 2, todayTotal: 2 }
    };

    // Save Backup
    const saveRes = await makeRequest(
      'POST',
      '/api/backup',
      backupPayload,
      { Authorization: `Bearer ${user1Token}` }
    );
    assert.strictEqual(saveRes.statusCode, 200, `Save backup failed: ${JSON.stringify(saveRes.data)}`);
    assert.strictEqual(saveRes.data.success, true);

    // Verify backup physically exists in Firestore collection 'backups'
    const backupDocSnap = await db.firestore.collection('backups').doc(user1.toLowerCase()).get();
    assert.strictEqual(backupDocSnap.exists, true, 'Backup doc must physically exist in Firestore backups collection');
    assert.strictEqual(backupDocSnap.data().habits.length, 2);

    // Retrieve Backup via API
    const getRes = await makeRequest(
      'GET',
      '/api/backup',
      null,
      { Authorization: `Bearer ${user1Token}` }
    );
    assert.strictEqual(getRes.statusCode, 200);
    assert.strictEqual(getRes.data.success, true);
    assert.strictEqual(getRes.data.backup.habits.length, 2);
    assert.strictEqual(getRes.data.backup.habits[0].name, 'Workout 45m');
  });

  // 6. FRIENDS LEADERBOARD ON FIRESTORE
  test('6. Firestore: Leaderboard calculates scores from Firestore user records', async () => {
    const res = await makeRequest(
      'GET',
      '/api/leaderboard',
      null,
      { Authorization: `Bearer ${user1Token}` }
    );
    assert.strictEqual(res.statusCode, 200, `Leaderboard failed: ${JSON.stringify(res.data)}`);
    assert.ok(Array.isArray(res.data.leaderboard));

    const user1Entry = res.data.leaderboard.find(e => e.username.toLowerCase() === user1.toLowerCase());
    assert.ok(user1Entry, 'User 1 must appear in leaderboard');
    assert.ok(typeof user1Entry.score === 'number');
    assert.ok(user1Entry.rank >= 1);
  });
});
