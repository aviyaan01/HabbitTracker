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
  test('3. Firestore: User Search, Friend Request, Pending Requests, Accept, and Friends List', async () => {
    // Search before request: User 1 searches User 2
    const searchBeforeRes = await makeRequest(
      'GET',
      `/api/users/search?q=${user2.slice(0, 6)}`,
      null,
      { Authorization: `Bearer ${user1Token}` }
    );
    assert.strictEqual(searchBeforeRes.statusCode, 200);
    const foundBefore = searchBeforeRes.data.users.find(u => u.username.toLowerCase() === user2.toLowerCase());
    assert.ok(foundBefore, 'Must find User 2 in Firestore search');
    assert.strictEqual(foundBefore.status, 'none');
    assert.strictEqual(foundBefore.email, undefined, 'No email leaked in Firestore search');
    assert.strictEqual(foundBefore.passwordHash, undefined, 'No passwordHash leaked');

    // Verify all system accounts are hidden from Firestore search & friend add fails with 400 SYSTEM_ACCOUNT_TARGET
    const systemAccounts = [
      'habit_coach',
      'alex_runner',
      'sarah_zen',
      'david_focus',
      'emma_reader',
      'habbittracker_team'
    ];

    for (const sysAccount of systemAccounts) {
      const systemSearchRes = await makeRequest(
        'GET',
        `/api/users/search?q=${sysAccount}`,
        null,
        { Authorization: `Bearer ${user1Token}` }
      );
      assert.strictEqual(systemSearchRes.statusCode, 200);
      assert.strictEqual(systemSearchRes.data.users.length, 0, `System account '${sysAccount}' must be hidden from Firestore search`);

      const systemAddRes = await makeRequest(
        'POST',
        '/api/friends/add',
        { friendUsername: sysAccount },
        { Authorization: `Bearer ${user1Token}` }
      );
      assert.strictEqual(systemAddRes.statusCode, 400, `Friend request to '${sysAccount}' must fail with 400`);
      assert.strictEqual(systemAddRes.data.code, 'SYSTEM_ACCOUNT_TARGET');
    }

    // User 1 sends friend request to User 2
    const addRes = await makeRequest(
      'POST',
      '/api/friends/add',
      { friendUsername: user2 },
      { Authorization: `Bearer ${user1Token}` }
    );
    assert.strictEqual(addRes.statusCode, 200, `Add friend failed: ${JSON.stringify(addRes.data)}`);

    // Verify User 2 sees incoming pending request via search
    const searchPendingRes = await makeRequest(
      'GET',
      `/api/users/search?q=${user1}`,
      null,
      { Authorization: `Bearer ${user2Token}` }
    );
    assert.strictEqual(searchPendingRes.statusCode, 200);
    const foundPending = searchPendingRes.data.users.find(u => u.username.toLowerCase() === user1.toLowerCase());
    assert.ok(foundPending);
    assert.strictEqual(foundPending.status, 'request_received');
    assert.strictEqual(foundPending.isRequestReceived, true);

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

    // Verify search reflects confirmed friends
    const searchAfterRes = await makeRequest(
      'GET',
      `/api/users/search?q=${user2}`,
      null,
      { Authorization: `Bearer ${user1Token}` }
    );
    assert.strictEqual(searchAfterRes.statusCode, 200);
    const foundAfter = searchAfterRes.data.users.find(u => u.username.toLowerCase() === user2.toLowerCase());
    assert.ok(foundAfter);
    assert.strictEqual(foundAfter.status, 'friends');
    assert.strictEqual(foundAfter.isFriend, true);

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

    // Register a 3rd user without Firebase UID, make friends with User 1, and test queued nudge delivery on Firestore
    const user3 = 'fs_u3_' + testId;
    const reg3 = await makeRequest('POST', '/api/auth/register', {
      username: user3,
      password: 'SecurePassWord3!'
    });
    assert.strictEqual(reg3.statusCode, 200);
    const user3Token = reg3.data.token;

    // Connect User 1 and User 3 as friends
    await makeRequest('POST', '/api/friends/add', { friendUsername: user3 }, { Authorization: `Bearer ${user1Token}` });
    await makeRequest('POST', '/api/friends/accept', { friendUsername: user1 }, { Authorization: `Bearer ${user3Token}` });

    // User 1 nudges User 3 via /api/nudge (User 3 has no Firebase UID yet) -> queued safely
    const queueRes = await makeRequest(
      'POST',
      '/api/nudge',
      { friendUsername: user3, emoji: '🌟' },
      { Authorization: `Bearer ${user1Token}` }
    );
    assert.strictEqual(queueRes.statusCode, 200);
    assert.strictEqual(queueRes.data.queued, true);
    assert.strictEqual(queueRes.data.toUid, null);

    // Verify nudge is safely stored in user3's pendingNudges in memory and Firestore /_private
    const u3Before = await db.getUser(user3);
    assert.ok(Array.isArray(u3Before.pendingNudges));
    assert.strictEqual(u3Before.pendingNudges.length, 1, 'Nudge must be queued in pendingNudges');
    assert.strictEqual(u3Before.pendingNudges[0].from, user1);
    assert.strictEqual(u3Before.pendingNudges[0].emoji, '🌟');

    const privBefore = await db.firestore.collection('_private').doc(user3.toLowerCase()).get();
    assert.ok(privBefore.exists, '/_private doc must exist in Firestore');
    assert.strictEqual(privBefore.data().pendingNudges.length, 1, 'Firestore /_private must store pendingNudges');

    // Verify unauthenticated deliver-pending is denied (401)
    const unauthedRes = await makeRequest('POST', '/api/nudges/deliver-pending', { firebaseUid: 'some_uid' });
    assert.strictEqual(unauthedRes.statusCode, 401, 'Unauthenticated deliver-pending must return 401');

    // Verify User 1 cannot deliver User 3's queue (403)
    const crossDeliverRes = await makeRequest(
      'POST',
      '/api/nudges/deliver-pending',
      { username: user3, firebaseUid: 'attacker_uid' },
      { Authorization: `Bearer ${user1Token}` }
    );
    assert.strictEqual(crossDeliverRes.statusCode, 403, 'Cannot deliver another user queue');

    // User 3 links Firebase UID and flushes pending nudges
    const targetUid = 'fs_target_firebase_uid_' + testId;
    const deliverRes = await makeRequest(
      'POST',
      '/api/nudges/deliver-pending',
      { firebaseUid: targetUid },
      { Authorization: `Bearer ${user3Token}` }
    );
    assert.strictEqual(deliverRes.statusCode, 200);
    assert.strictEqual(deliverRes.data.success, true);
    assert.strictEqual(deliverRes.data.deliveredCount, 1);

    // Verify user3's pendingNudges becomes empty in both DB adapter and Firestore /_private
    const u3After = await db.getUser(user3);
    assert.deepStrictEqual(u3After.pendingNudges, [], 'pendingNudges must be empty after delivery');

    const privAfter = await db.firestore.collection('_private').doc(user3.toLowerCase()).get();
    assert.deepStrictEqual(privAfter.data().pendingNudges, [], 'pendingNudges in /_private must become empty');

    // Recipient's listener query where("toUid", "==", targetUid) reads delivered nudge
    const listenerQuerySnap = await db.firestore.collection('nudges').where('toUid', '==', targetUid).get();
    assert.strictEqual(listenerQuerySnap.empty, false, 'Recipient listener query where("toUid", "==", targetUid) must find delivered nudge');
    assert.strictEqual(listenerQuerySnap.size, 1);
    const deliveredDoc = listenerQuerySnap.docs[0].data();
    assert.strictEqual(deliveredDoc.toUid, targetUid);
    assert.strictEqual(deliveredDoc.from, user1);
    assert.strictEqual(deliveredDoc.emoji, '🌟');
    assert.strictEqual(deliveredDoc.queuedDelivery, true);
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

  // 7. ACCOUNT DELETION ON FIRESTORE
  test('7. Firestore: Account Deletion purges documents and removes reference from mutual friends _private', async () => {
    // Verify user1 initially exists in user2's _private friends list
    const u2PrivBefore = await db.firestore.collection('_private').doc(user2.toLowerCase()).get();
    assert.strictEqual(u2PrivBefore.exists, true);
    assert.ok((u2PrivBefore.data().friends || []).includes(user1.toLowerCase()), 'User 1 must initially be in User 2 friends on Firestore');

    // Create a message thread between user1 and user2
    const pairKey = [user1.toLowerCase(), user2.toLowerCase()].sort().join(':');
    await db.firestore.collection('messages').doc(pairKey).set({
      thread: [{ id: 'm1', from: user1, to: user2, text: 'Hello' }]
    });
    const msgBefore = await db.firestore.collection('messages').doc(pairKey).get();
    assert.strictEqual(msgBefore.exists, true);

    // Execute account deletion for user1
    const delRes = await makeRequest(
      'DELETE',
      '/api/user/account',
      null,
      { Authorization: `Bearer ${user1Token}` }
    );
    assert.strictEqual(delRes.statusCode, 200);
    assert.strictEqual(delRes.data.success, true);

    // Verify user1 documents are deleted from Firestore
    const [u1PubAfter, u1PrivAfter, u1BackupAfter] = await Promise.all([
      db.firestore.collection('users').doc(user1.toLowerCase()).get(),
      db.firestore.collection('_private').doc(user1.toLowerCase()).get(),
      db.firestore.collection('backups').doc(user1.toLowerCase()).get()
    ]);
    assert.strictEqual(u1PubAfter.exists, false, 'User 1 public doc must be deleted');
    assert.strictEqual(u1PrivAfter.exists, false, 'User 1 private doc must be deleted');
    assert.strictEqual(u1BackupAfter.exists, false, 'User 1 backup doc must be deleted');

    // Verify user2's _private doc had user1 removed from friends
    const u2PrivAfter = await db.firestore.collection('_private').doc(user2.toLowerCase()).get();
    assert.strictEqual((u2PrivAfter.data().friends || []).includes(user1.toLowerCase()), false, 'User 1 must be removed from User 2 friends in Firestore _private');

    // Verify messages thread was deleted
    const msgAfter = await db.firestore.collection('messages').doc(pairKey).get();
    assert.strictEqual(msgAfter.exists, false, 'Message thread must be deleted');

    // Verify subsequent request with deleted token fails with 401
    const subRes = await makeRequest(
      'GET',
      '/api/user/profile',
      null,
      { Authorization: `Bearer ${user1Token}` }
    );
    assert.strictEqual(subRes.statusCode, 401);
  });
});
