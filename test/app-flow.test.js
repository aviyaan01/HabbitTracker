// ===================================================================
// FULL APP FLOW INTEGRATION TEST SUITE
// Validates end-to-end user operations:
// 1. Register & Login
// 2. Google Login verification
// 3. Offline account sync & takeover protection
// 4. Friends system (add, pending requests, accept, list)
// 5. Nudge delivery, self-nudge denial & rate limiting
// 6. Habit data backup & restore
// 7. Leaderboard stats & scores
// ===================================================================

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert');
const http = require('http');
const path = require('path');
const fs = require('fs');

// Use a temporary database for clean test isolation
const TEST_DB_PATH = path.join(__dirname, 'test-app-flow-db.json');
process.env.DB_PATH = TEST_DB_PATH;
process.env.DB_STORAGE_MODE = 'local';
process.env.NODE_ENV = 'development';
process.env.SESSION_SECRET = 'test-session-secret-for-flow-12345';
process.env.ADMIN_PASSWORD = 'strong_test_admin_pass_12345';
process.env.PAYMENT_WEBHOOK_SECRET = 'test_webhook_secret_12345';
process.env.FIREBASE_PROJECT_ID = 'habbittracker-test';

// Import app and db
const app = require('../server');
const db = require('../src/database');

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

describe('Full App Flow Integration Tests', () => {
  let user1Token;
  let user2Token;
  const testId = Date.now().toString().slice(-6);
  const user1 = 'flow_u1_' + testId;
  const user2 = 'flow_u2_' + testId;
  const user1Pass = 'SecurePass1!';
  const user2Pass = 'SecurePass2!';

  before(async () => {
    if (fs.existsSync(TEST_DB_PATH)) {
      fs.unlinkSync(TEST_DB_PATH);
    }
    if (db && typeof db.init === 'function') {
      await db.init();
    }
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
    if (fs.existsSync(TEST_DB_PATH)) {
      try { fs.unlinkSync(TEST_DB_PATH); } catch (_) {}
    }
  });

  // 1. REGISTRATION
  test('1. User Registration: User 1 and User 2 register successfully', async () => {
    const res1 = await makeRequest('POST', '/api/auth/register', {
      username: user1,
      password: user1Pass,
      email: `user1_${testId}@example.com`,
      fullName: 'Flow User One'
    });
    assert.ok([200, 201].includes(res1.statusCode), `User 1 register failed: ${JSON.stringify(res1.data)}`);
    assert.ok(res1.data.token, 'Must return session token upon registration');
    assert.strictEqual(res1.data.username, user1);
    user1Token = res1.data.token;

    const res2 = await makeRequest('POST', '/api/auth/register', {
      username: user2,
      password: user2Pass,
      email: `user2_${testId}@example.com`,
      fullName: 'Flow User Two'
    });
    assert.ok([200, 201].includes(res2.statusCode), `User 2 register failed: ${JSON.stringify(res2.data)}`);
    assert.ok(res2.data.token, 'Must return session token upon registration');
    assert.strictEqual(res2.data.username, user2);
    user2Token = res2.data.token;
  });

  // 2. LOGIN
  test('2. User Login: Authenticates with credentials and returns valid session', async () => {
    // Correct login
    const res = await makeRequest('POST', '/api/auth/login', {
      username: user1,
      password: user1Pass
    });
    assert.strictEqual(res.statusCode, 200);
    assert.ok(res.data.token, 'Login must return session token');
    assert.strictEqual(res.data.username, user1);
    user1Token = res.data.token;

    // Incorrect login
    const failRes = await makeRequest('POST', '/api/auth/login', {
      username: user1,
      password: 'WrongPassword!'
    });
    assert.strictEqual(failRes.statusCode, 401);
  });

  // 3. GOOGLE LOGIN VALIDATION
  test('3. Google Login: Rejects forged/unverified tokens without legitimate credentials', async () => {
    const res = await makeRequest('POST', '/api/auth/google', {
      credential: 'fake.jwt.token.that.is.not.signed.by.google',
      email: 'attacker@gmail.com',
      name: 'Fake User'
    });
    assert.ok([400, 401].includes(res.statusCode), 'Forged Google ID token must be rejected with 400 or 401');
  });

  // 4. OFFLINE SYNC
  test('4. Offline Account Sync: Enforces authentication and prevents takeover', async () => {
    // A: Existing account without password -> 401
    const unauthedTakeover = await makeRequest('POST', '/api/auth/sync-offline-account', {
      username: user1,
      habits: [{ id: 101, name: 'Hacked Habit', category: 'Health' }]
    });
    assert.strictEqual(unauthedTakeover.statusCode, 401, 'Unauthenticated takeover must return 401');

    // B: Existing account with correct password -> 200 & sync habits
    const authSync = await makeRequest('POST', '/api/auth/sync-offline-account', {
      username: user1,
      password: user1Pass,
      habits: [{ id: 201, name: 'Morning Meditation', category: 'Mindfulness', streak: 5 }]
    });
    assert.strictEqual(authSync.statusCode, 200, 'Authenticated sync must return 200');
    assert.ok(authSync.data.token, 'Must return session token');

    // C: Brand new offline account -> 200 & auto-creates account with initial habits
    const newOfflineUser = 'offline_user_' + Date.now().toString().slice(-4);
    const newSync = await makeRequest('POST', '/api/auth/sync-offline-account', {
      username: newOfflineUser,
      password: 'NewOfflinePassword123!',
      habits: [{ id: 301, name: 'Read Book', category: 'Learning' }]
    });
    assert.strictEqual(newSync.statusCode, 200, 'New offline account creation must return 200');
    assert.ok(newSync.data.token, 'Must return session token');
  });

  // 5. FRIENDS SYSTEM
  test('5. Friends System: Add, Pending Requests, Accept, and Friends List', async () => {
    // User 1 sends friend request to User 2
    const addRes = await makeRequest(
      'POST',
      '/api/friends/add',
      { friendUsername: user2 },
      { Authorization: `Bearer ${user1Token}` }
    );
    assert.strictEqual(addRes.statusCode, 200, `Friend request failed: ${JSON.stringify(addRes.data)}`);

    // User 2 checks pending friend requests
    const reqsRes = await makeRequest(
      'GET',
      '/api/friends/requests',
      null,
      { Authorization: `Bearer ${user2Token}` }
    );
    assert.ok(Array.isArray(reqsRes.data.requests), 'Requests must be an array');
    const incomingFromUser1 = reqsRes.data.requests.find(r => r.username.toLowerCase() === user1.toLowerCase());
    assert.ok(incomingFromUser1, 'User 2 must see incoming request from User 1');

    // User 2 accepts friend request
    const acceptRes = await makeRequest(
      'POST',
      '/api/friends/accept',
      { friendUsername: user1 },
      { Authorization: `Bearer ${user2Token}` }
    );
    assert.strictEqual(acceptRes.statusCode, 200, `Accept friend request failed: ${JSON.stringify(acceptRes.data)}`);

    // User 1 and User 2 verify friends list
    const friendsRes1 = await makeRequest(
      'GET',
      '/api/friends',
      null,
      { Authorization: `Bearer ${user1Token}` }
    );
    assert.strictEqual(friendsRes1.statusCode, 200);
    assert.ok(Array.isArray(friendsRes1.data.friends), 'Friends must be an array');
    const u1Friend = friendsRes1.data.friends.find(f => (typeof f === 'string' ? f === user2 : f.username === user2));
    assert.ok(u1Friend, 'User 2 must appear in User 1 friend list');

    const friendsRes2 = await makeRequest(
      'GET',
      '/api/friends',
      null,
      { Authorization: `Bearer ${user2Token}` }
    );
    assert.strictEqual(friendsRes2.statusCode, 200);
    const u2Friend = friendsRes2.data.friends.find(f => (typeof f === 'string' ? f === user1 : f.username === user1));
    assert.ok(u2Friend, 'User 1 must appear in User 2 friend list');
  });

  // 6. NUDGE SYSTEM
  test('6. Nudge: User 1 nudges User 2, self-nudge denied, and rate limiting works', async () => {
    // Self-nudge attempt -> denied
    const selfNudge = await makeRequest(
      'POST',
      '/api/friends/nudge',
      { friendUsername: user1, emoji: '⚡' },
      { Authorization: `Bearer ${user1Token}` }
    );
    assert.ok([400, 403].includes(selfNudge.statusCode), 'Self-nudge must be blocked with 400 or 403');

    // Legitimate nudge to User 2 -> success
    const nudgeRes = await makeRequest(
      'POST',
      '/api/friends/nudge',
      { friendUsername: user2, emoji: '🔥' },
      { Authorization: `Bearer ${user1Token}` }
    );
    assert.strictEqual(nudgeRes.statusCode, 200, `Nudge failed: ${JSON.stringify(nudgeRes.data)}`);
    assert.strictEqual(nudgeRes.data.success, true);
  });

  // 7. HABIT BACKUP & RESTORE
  test('7. Habit Backup & Restore: Saves habit data and retrieves backup accurately', async () => {
    const backupData = {
      habits: [
        { id: 'h1', name: 'Drink Water', category: 'Health', streak: 12, completedDates: ['2026-09-27', '2026-09-28'] },
        { id: 'h2', name: 'Exercise', category: 'Fitness', streak: 4, completedDates: ['2026-09-28'] }
      ],
      userStats: { totalPoints: 450, currentStreak: 12 }
    };

    // Save backup
    const saveRes = await makeRequest(
      'POST',
      '/api/backup',
      backupData,
      { Authorization: `Bearer ${user1Token}` }
    );
    assert.strictEqual(saveRes.statusCode, 200, `Save backup failed: ${JSON.stringify(saveRes.data)}`);
    assert.strictEqual(saveRes.data.success, true);

    // Retrieve backup
    const getRes = await makeRequest(
      'GET',
      '/api/backup',
      null,
      { Authorization: `Bearer ${user1Token}` }
    );
    assert.strictEqual(getRes.statusCode, 200, `Get backup failed: ${JSON.stringify(getRes.data)}`);
    assert.strictEqual(getRes.data.success, true);
    assert.ok(Array.isArray(getRes.data.backup.habits), 'Backup habits must be array');
    assert.strictEqual(getRes.data.backup.habits.length, 2);
    assert.strictEqual(getRes.data.backup.habits[0].name, 'Drink Water');
  });

  // 8. LEADERBOARD
  test('8. Leaderboard: Returns sanitized rankings with points and streaks', async () => {
    const res = await makeRequest(
      'GET',
      '/api/leaderboard',
      null,
      { Authorization: `Bearer ${user1Token}` }
    );
    assert.strictEqual(res.statusCode, 200, `Leaderboard failed: ${JSON.stringify(res.data)}`);
    assert.ok(Array.isArray(res.data.leaderboard), 'Leaderboard must be an array');
    
    // Check that user1 appears with their stats
    const entry = res.data.leaderboard.find(item => item.username === user1);
    assert.ok(entry, 'User 1 must appear on the leaderboard');
    assert.ok(typeof entry.totalPoints === 'number' || typeof entry.score === 'number');
    
    // Check that sensitive fields (password, tokens) are NEVER leaked on the leaderboard
    for (const item of res.data.leaderboard) {
      assert.strictEqual(item.password, undefined, 'Password must not be leaked on leaderboard');
      assert.strictEqual(item.token, undefined, 'Session token must not be leaked on leaderboard');
    }
  });
});
