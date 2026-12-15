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
process.env.NODE_ENV = 'test';
process.env.DISABLE_AUTH_RATE_LIMIT = 'true';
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

describe('Cloud Firestore Production Store Integration Tests', { timeout: 60000 }, () => {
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

    // Warm-up ping to ensure emulator gRPC channel is ready to accept writes
    let connected = false;
    for (let i = 0; i < 10; i++) {
      try {
        await db.firestore.collection('_healthcheck').doc('emulator_ping').set({
          status: 'ready',
          timestamp: Date.now()
        });
        connected = true;
        break;
      } catch (err) {
        await new Promise(r => setTimeout(r, 500));
      }
    }
    assert.strictEqual(connected, true, 'Failed to connect to Firestore emulator during setup');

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
      fullName: 'Firestore User One',
      className: 'Class 10A'
    });
    assert.ok([200, 201].includes(res1.statusCode), `Register failed: ${JSON.stringify(res1.data)}`);
    assert.ok(res1.data.token, 'Must return token');
    user1Token = res1.data.token;

    // Register User 2
    const res2 = await makeRequest('POST', '/api/auth/register', {
      username: user2,
      password: user2Pass,
      fullName: 'Firestore User Two',
      className: 'Class 9B'
    });
    assert.ok([200, 201].includes(res2.statusCode), `Register failed: ${JSON.stringify(res2.data)}`);
    assert.ok(res2.data.token, 'Must return token');
    user2Token = res2.data.token;

    // Verify User 1 document physically exists in Firestore collection 'users'
    const userDocSnap = await db.firestore.collection('users').doc(user1.toLowerCase()).get();
    assert.strictEqual(userDocSnap.exists, true, 'User document must physically exist in Firestore users collection');
    assert.strictEqual(userDocSnap.data().username, user1.toLowerCase());
    assert.strictEqual(userDocSnap.data().className, 'Class 10A');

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

    // Verify updating profile with valid photo complies with Zod schema and persists to Firestore
    const validPhoto = 'https://images.unsplash.com/photo-1534528741775-53994a69daeb.jpg';
    const profileRes = await makeRequest(
      'PUT',
      '/api/user/profile',
      { fullName: 'Firestore User One Updated', photo: validPhoto },
      { Authorization: `Bearer ${user1Token}` }
    );
    assert.strictEqual(profileRes.statusCode, 200, `Profile update failed: ${JSON.stringify(profileRes.data)}`);
    assert.strictEqual(profileRes.data.user.photo, validPhoto);

    // Verify photo is physically written to Firestore document
    const userDocWithPhoto = await db.firestore.collection('users').doc(user1.toLowerCase()).get();
    assert.strictEqual(userDocWithPhoto.data().photo, validPhoto);

    // Verify malicious/invalid photo is rejected with 400 VALIDATION_ERROR
    const badPhotoRes = await makeRequest(
      'PUT',
      '/api/user/profile',
      { photo: 'javascript:alert(1)' },
      { Authorization: `Bearer ${user1Token}` }
    );
    assert.strictEqual(badPhotoRes.statusCode, 400);
    assert.strictEqual(badPhotoRes.data.code, 'VALIDATION_ERROR');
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
      password: 'SecurePassWord3!',
      fullName: 'Firestore User Three',
      className: 'Class 8'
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

    // User 3 links Firebase UID via verified idToken and flushes pending nudges
    const { getApps } = require('firebase-admin/app');
    const { getAuth } = require('firebase-admin/auth');
    const fbAuth = getApps().length > 0 ? getAuth(getApps()[0]) : null;
    assert.ok(fbAuth, 'Firebase Admin Auth must be available');
    const origVerifyIdToken = fbAuth.verifyIdToken;

    const u3Email = `${user3}@example.com`;
    await db.firestore.collection('users').doc(user3.toLowerCase()).update({
      email: u3Email,
      emailVerified: true
    });

    const targetUid = 'fs_target_firebase_uid_' + testId;
    fbAuth.verifyIdToken = async (tok) => {
      if (tok === 'fs_valid_u3_token') return { uid: targetUid, email: u3Email, email_verified: true };
      throw new Error('Invalid token');
    };

    try {
      const deliverRes = await makeRequest(
        'POST',
        '/api/nudges/deliver-pending',
        { idToken: 'fs_valid_u3_token' },
        { Authorization: `Bearer ${user3Token}` }
      );
      assert.strictEqual(deliverRes.statusCode, 200);
      assert.strictEqual(deliverRes.data.success, true);
      assert.strictEqual(deliverRes.data.deliveredCount, 1);
    } finally {
      fbAuth.verifyIdToken = origVerifyIdToken;
    }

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

  // 7. ACCOUNT SOFT DELETION, 30-DAY RECOVERY WINDOW, AND RESTORATION
  test('7. Firestore: Account Soft Deletion, 30-Day Recovery Window, Restoration, and Scheduled Purge', async () => {
    // Verify user1 initially exists in user2's _private friends list
    const u2PrivBefore = await db.firestore.collection('_private').doc(user2.toLowerCase()).get();
    assert.strictEqual(u2PrivBefore.exists, true);
    assert.ok((u2PrivBefore.data().friends || []).includes(user1.toLowerCase()), 'User 1 must initially be in User 2 friends on Firestore');

    // Send direct message with valid habitSnapshot date (YYYY-MM-DD) complying with strict Zod validation
    const validMsgRes = await makeRequest(
      'POST',
      '/api/messages',
      {
        friendUsername: user2,
        text: 'Hello from Firestore store test with habit snapshot!',
        habitSnapshot: {
          completed: 2,
          total: 3,
          streak: 7,
          date: '2026-10-02'
        }
      },
      { Authorization: `Bearer ${user1Token}` }
    );
    assert.strictEqual(validMsgRes.statusCode, 200, `Send message failed: ${JSON.stringify(validMsgRes.data)}`);
    assert.ok(validMsgRes.data.message);
    assert.strictEqual(validMsgRes.data.message.habitSnapshot.date, '2026-10-02');

    // Verify sending direct message with invalid habitSnapshot date format is rejected with 400 VALIDATION_ERROR
    const invalidDateMsgRes = await makeRequest(
      'POST',
      '/api/messages',
      {
        friendUsername: user2,
        text: 'Malicious snapshot test',
        habitSnapshot: {
          completed: 1,
          total: 2,
          streak: 3,
          date: 'not-a-valid-date<script>'
        }
      },
      { Authorization: `Bearer ${user1Token}` }
    );
    assert.strictEqual(invalidDateMsgRes.statusCode, 400);
    assert.strictEqual(invalidDateMsgRes.data.code, 'VALIDATION_ERROR');

    // Verify message thread physically exists in Firestore messages collection
    const pairKey = [user1.toLowerCase(), user2.toLowerCase()].sort().join(':');
    const msgBefore = await db.firestore.collection('messages').doc(pairKey).get();
    assert.strictEqual(msgBefore.exists, true);
    assert.ok(msgBefore.data().thread.length >= 1);
    assert.strictEqual(msgBefore.data().thread[0].habitSnapshot.date, '2026-10-02');

    // Execute account deletion for user1
    const delRes = await makeRequest(
      'DELETE',
      '/api/user/account',
      null,
      { Authorization: `Bearer ${user1Token}` }
    );
    assert.strictEqual(delRes.statusCode, 200);
    assert.strictEqual(delRes.data.success, true);
    assert.strictEqual(delRes.data.recoveryWindowDays, 30);
    assert.ok(delRes.data.deleted_at);

    // Verify user1 documents in Firestore: soft-deleted with 30-day recovery window, data kept intact
    const [u1PubAfter, u1PrivAfter, u1BackupAfter] = await Promise.all([
      db.firestore.collection('users').doc(user1.toLowerCase()).get(),
      db.firestore.collection('_private').doc(user1.toLowerCase()).get(),
      db.firestore.collection('backups').doc(user1.toLowerCase()).get()
    ]);
    assert.strictEqual(u1PubAfter.exists, true, 'User 1 public doc exists in soft-deleted state');
    assert.strictEqual(u1PubAfter.data().isDeleted, true);
    assert.strictEqual(u1PubAfter.data().status, 'deactivated');
    assert.strictEqual(u1PubAfter.data().recoveryWindowDays, 30);
    assert.deepStrictEqual(u1PubAfter.data().basic_habit_names, ['Workout 45m', 'Clean Code'], 'Habits must be preserved during 30 days');

    assert.strictEqual(u1PrivAfter.exists, true, 'User 1 private doc exists in soft-deleted state');
    assert.strictEqual(u1PrivAfter.data().isDeleted, true);
    assert.ok((u1PrivAfter.data().friends || []).includes(user2.toLowerCase()), 'Friend link preserved in user1 private doc');

    assert.strictEqual(u1BackupAfter.exists, true, 'User 1 backup doc must be preserved during 30-day recovery window');

    // db.getUser excludes soft-deleted user by default
    const deletedUserQuery = await db.getUser(user1);
    assert.strictEqual(deletedUserQuery, null, 'getUser default excludes soft-deleted users');

    const rawUserWithDeleted = await db.getUser(user1, { includeDeleted: true });
    assert.strictEqual(rawUserWithDeleted.isDeleted, true);
    assert.strictEqual(rawUserWithDeleted.recoveryWindowDays, 30);

    // Mutual friend's friend list hides soft-deleted user
    const u2Friends = await db.getFriends(user2);
    assert.strictEqual(u2Friends.some(f => f.username.toLowerCase() === user1.toLowerCase()), false, 'Friend list must hide soft-deleted friend');

    // Messages thread is preserved during 30-day window
    const msgAfter = await db.firestore.collection('messages').doc(pairKey).get();
    assert.strictEqual(msgAfter.exists, true, 'Message thread must be preserved during 30-day window');

    // Verify subsequent request with deleted session token fails with 401
    const subRes = await makeRequest(
      'GET',
      '/api/user/profile',
      null,
      { Authorization: `Bearer ${user1Token}` }
    );
    assert.strictEqual(subRes.statusCode, 401);

    // Verify account can be restored within 30-day window
    const restoreSuccess = await db.restoreUser(user1);
    assert.strictEqual(restoreSuccess, true, 'restoreUser must succeed within 30 days');
    const restoredUser = await db.getUser(user1);
    assert.ok(restoredUser, 'Restored user should be returned by getUser');
    assert.strictEqual(restoredUser.isDeleted, false);
    assert.deepStrictEqual(restoredUser.basic_habit_names, ['Workout 45m', 'Clean Code']);

    // Verify friend list shows restored user again
    const u2FriendsAfterRestore = await db.getFriends(user2);
    assert.ok(u2FriendsAfterRestore.some(f => f.username.toLowerCase() === user1.toLowerCase()), 'Friend must reappear in friend list after restore');

    // Test Purge Job: mark user for permanent purge in the past and assert permanent deletion
    const pastPurgeDate = new Date(Date.now() - 1000).toISOString();
    await db.firestore.collection('users').doc(user1.toLowerCase()).update({
      isDeleted: true,
      deletionScheduledAt: pastPurgeDate
    });

    const purgeResult = await db.purgeExpiredDeletedUsers({ dryRun: false });
    assert.ok(purgeResult.purgedUsers.includes(user1.toLowerCase()));

    const [u1Purged, backupPurged, msgPurged] = await Promise.all([
      db.firestore.collection('users').doc(user1.toLowerCase()).get(),
      db.firestore.collection('backups').doc(user1.toLowerCase()).get(),
      db.firestore.collection('messages').doc(pairKey).get()
    ]);
    assert.strictEqual(u1Purged.exists, false, 'User doc must be permanently erased after purge');
    assert.strictEqual(backupPurged.exists, false, 'Backup doc must be permanently erased after purge');
    assert.strictEqual(msgPurged.exists, false, 'Message thread must be permanently erased after purge');
  });

  // 8. FIRESTORE PURGE EXPIRED VS NON-EXPIRED DELETED ACCOUNTS
  test('8. Firestore: purgeExpiredDeletedUsers permanently purges expired accounts (users, _private, backups, userData, sessions, messages) while untouched non-expired accounts remain', async () => {
    const expiredUser = 'fs_expired_' + Date.now().toString(36);
    const nonExpiredUser = 'fs_nonexpired_' + Date.now().toString(36);
    const activeFriend = 'fs_friend_' + Date.now().toString(36);

    const expiredPairKey = [expiredUser, activeFriend].sort().join(':');
    const nonExpiredPairKey = [nonExpiredUser, activeFriend].sort().join(':');

    const pastDeletionDate = new Date(Date.now() - 31 * 86400000).toISOString();
    const pastPurgeDate = new Date(Date.now() - 24 * 3600000).toISOString(); // 1 day in the PAST
    const futurePurgeDate = new Date(Date.now() + 25 * 86400000).toISOString(); // 25 days in FUTURE

    // 1. Seed active friend
    await db.firestore.collection('users').doc(activeFriend).set({
      username: activeFriend,
      fullName: 'Active Friend',
      email: `${activeFriend}@example.com`,
      createdAt: new Date().toISOString()
    });
    await db.firestore.collection('_private').doc(activeFriend).set({
      friends: [expiredUser, nonExpiredUser],
      friendRequests: []
    });

    // 2. Seed expired user across all collections
    await db.firestore.collection('users').doc(expiredUser).set({
      username: expiredUser,
      fullName: 'Expired Account',
      email: `${expiredUser}@example.com`,
      isDeleted: true,
      deleted_at: pastDeletionDate,
      deletionScheduledAt: pastPurgeDate,
      status: 'deactivated',
      recoveryWindowDays: 30
    });
    await db.firestore.collection('_private').doc(expiredUser).set({
      password: '$2b$12$expireduserhash',
      friends: [activeFriend],
      friendRequests: []
    });
    await db.firestore.collection('backups').doc(expiredUser).set({
      version: '2.0',
      habits: [{ name: 'Expired Habit', frequency: 'daily' }],
      updatedAt: pastDeletionDate
    });
    await db.firestore.collection('userData').doc(expiredUser).set({
      theme: 'dark',
      notes: 'Expired private notes'
    });
    const expiredSessionDoc = db.firestore.collection('sessions').doc('sess_expired_' + expiredUser);
    await expiredSessionDoc.set({
      username: expiredUser,
      createdAt: pastDeletionDate,
      expiresAt: new Date(Date.now() + 86400000).toISOString()
    });
    await db.firestore.collection('messages').doc(expiredPairKey).set({
      thread: [{ from: expiredUser, to: activeFriend, text: 'Old chat history', timestamp: pastDeletionDate }]
    });

    // 3. Seed non-expired user across all collections
    await db.firestore.collection('users').doc(nonExpiredUser).set({
      username: nonExpiredUser,
      fullName: 'Non-Expired Account',
      email: `${nonExpiredUser}@example.com`,
      isDeleted: true,
      deleted_at: new Date().toISOString(),
      deletionScheduledAt: futurePurgeDate,
      status: 'deactivated',
      recoveryWindowDays: 30
    });
    await db.firestore.collection('_private').doc(nonExpiredUser).set({
      password: '$2b$12$nonexpireduserhash',
      friends: [activeFriend],
      friendRequests: []
    });
    await db.firestore.collection('backups').doc(nonExpiredUser).set({
      version: '2.0',
      habits: [{ name: 'Preserved Habit', frequency: 'daily' }],
      updatedAt: new Date().toISOString()
    });
    await db.firestore.collection('userData').doc(nonExpiredUser).set({
      theme: 'light',
      notes: 'Preserved user settings'
    });
    const nonExpiredSessionDoc = db.firestore.collection('sessions').doc('sess_nonexp_' + nonExpiredUser);
    await nonExpiredSessionDoc.set({
      username: nonExpiredUser,
      createdAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 86400000).toISOString()
    });
    await db.firestore.collection('messages').doc(nonExpiredPairKey).set({
      thread: [{ from: nonExpiredUser, to: activeFriend, text: 'Active chat history', timestamp: new Date().toISOString() }]
    });

    // 4. Verify initial document existence in Firestore
    const [expUserInit, expPrivInit, expBkpInit, expDataInit, expSessInit, expMsgInit] = await Promise.all([
      db.firestore.collection('users').doc(expiredUser).get(),
      db.firestore.collection('_private').doc(expiredUser).get(),
      db.firestore.collection('backups').doc(expiredUser).get(),
      db.firestore.collection('userData').doc(expiredUser).get(),
      expiredSessionDoc.get(),
      db.firestore.collection('messages').doc(expiredPairKey).get()
    ]);
    assert.strictEqual(expUserInit.exists, true);
    assert.strictEqual(expPrivInit.exists, true);
    assert.strictEqual(expBkpInit.exists, true);
    assert.strictEqual(expDataInit.exists, true);
    assert.strictEqual(expSessInit.exists, true);
    assert.strictEqual(expMsgInit.exists, true);

    // 5. Run purge job on Firestore
    const purgeResult = await db.purgeExpiredDeletedUsers({ dryRun: false });
    assert.ok(purgeResult.purgedUsers.includes(expiredUser), 'Expired user must be purged');
    assert.strictEqual(purgeResult.purgedUsers.includes(nonExpiredUser), false, 'Non-expired user must NOT be purged');

    // 6. Confirm expired user documents are PERMANENTLY GONE
    const [expUserAfter, expPrivAfter, expBkpAfter, expDataAfter, expSessAfter, expMsgAfter] = await Promise.all([
      db.firestore.collection('users').doc(expiredUser).get(),
      db.firestore.collection('_private').doc(expiredUser).get(),
      db.firestore.collection('backups').doc(expiredUser).get(),
      db.firestore.collection('userData').doc(expiredUser).get(),
      expiredSessionDoc.get(),
      db.firestore.collection('messages').doc(expiredPairKey).get()
    ]);
    assert.strictEqual(expUserAfter.exists, false, 'users doc of expired account must be permanently deleted');
    assert.strictEqual(expPrivAfter.exists, false, '_private doc of expired account must be permanently deleted');
    assert.strictEqual(expBkpAfter.exists, false, 'backups doc of expired account must be permanently deleted');
    assert.strictEqual(expDataAfter.exists, false, 'userData doc of expired account must be permanently deleted');
    assert.strictEqual(expSessAfter.exists, false, 'sessions doc of expired account must be permanently deleted');
    assert.strictEqual(expMsgAfter.exists, false, 'message thread of expired account must be permanently deleted');

    // 7. Confirm mutual friend list was scrubbed of the expired user
    const friendPrivAfter = await db.firestore.collection('_private').doc(activeFriend).get();
    assert.strictEqual(friendPrivAfter.exists, true);
    assert.strictEqual(
      (friendPrivAfter.data().friends || []).includes(expiredUser),
      false,
      'Mutual friend _private.friends must have expired user reference scrubbed'
    );

    // 8. Confirm non-expired deleted account remains COMPLETELY UNTOUCHED
    const [nonExpUserAfter, nonExpPrivAfter, nonExpBkpAfter, nonExpDataAfter, nonExpSessAfter, nonExpMsgAfter] = await Promise.all([
      db.firestore.collection('users').doc(nonExpiredUser).get(),
      db.firestore.collection('_private').doc(nonExpiredUser).get(),
      db.firestore.collection('backups').doc(nonExpiredUser).get(),
      db.firestore.collection('userData').doc(nonExpiredUser).get(),
      nonExpiredSessionDoc.get(),
      db.firestore.collection('messages').doc(nonExpiredPairKey).get()
    ]);
    assert.strictEqual(nonExpUserAfter.exists, true, 'users doc of non-expired account must be preserved');
    assert.strictEqual(nonExpUserAfter.data().isDeleted, true);
    assert.strictEqual(nonExpPrivAfter.exists, true, '_private doc of non-expired account must be preserved');
    assert.strictEqual(nonExpBkpAfter.exists, true, 'backups doc of non-expired account must be preserved');
    assert.strictEqual(nonExpDataAfter.exists, true, 'userData doc of non-expired account must be preserved');
    assert.strictEqual(nonExpSessAfter.exists, true, 'sessions doc of non-expired account must be preserved');
    assert.strictEqual(nonExpMsgAfter.exists, true, 'message thread of non-expired account must be preserved');

    // Confirm mutual friend still retains non-expired friend link
    assert.ok(
      (friendPrivAfter.data().friends || []).includes(nonExpiredUser),
      'Mutual friend must retain link to non-expired account'
    );
  });

  // 9. FRIEND FIND SEARCH PARITY & LIMIT BUFFERING
  test('9. Firestore: Friend search supports prefix matching, excludes soft-deleted/self/system, and buffers queryLimit', async () => {
    const pfx = `ff_${Date.now().toString(36)}_`;
    const aliceUname = `${pfx}alice_smith`;
    const bobUname = `${pfx}bob_underscore`;
    const carolUname = `${pfx}carol_upper`;
    const delUname = `${pfx}deleted_user`;
    const epUname = `${pfx}ep_user`;
    const searcherUname = `${pfx}searcher`;

    // Seed users in Firestore
    await db.firestore.collection('users').doc(aliceUname).set({
      username: aliceUname,
      fullName: 'Alice Smith',
      fullNameLower: 'alice smith',
      email: `${aliceUname}@example.com`,
      createdAt: new Date().toISOString()
    });
    await db.firestore.collection('users').doc(bobUname).set({
      username: bobUname,
      fullName: 'Bob Underscore',
      fullNameLower: 'bob underscore',
      email: `${bobUname}@example.com`,
      createdAt: new Date().toISOString()
    });
    await db.firestore.collection('users').doc(carolUname).set({
      username: carolUname,
      fullName: 'CAROL Jones',
      fullNameLower: 'carol jones',
      email: `${carolUname}@example.com`,
      createdAt: new Date().toISOString()
    });
    await db.firestore.collection('users').doc(delUname).set({
      username: delUname,
      fullName: 'Deleted User',
      fullNameLower: 'deleted user',
      email: `${delUname}@example.com`,
      isDeleted: true,
      deleted_at: new Date().toISOString(),
      createdAt: new Date().toISOString()
    });
    await db.firestore.collection('users').doc(epUname).set({
      username: epUname,
      fullName: 'Person Alpha',
      email: 'example.person@mail.test',
      emailVerified: true,
      createdAt: new Date().toISOString()
    });
    await db.firestore.collection('users').doc(searcherUname).set({
      username: searcherUname,
      fullName: 'Searcher User',
      fullNameLower: 'searcher user',
      email: `${searcherUname}@example.com`,
      createdAt: new Date().toISOString()
    });

    const searcherToken = await db.createSession(searcherUname, 24);

    // 1. Prefix matches alice_smith
    const q1 = await makeRequest('GET', `/api/users/search?q=${pfx}alice`, null, { Authorization: `Bearer ${searcherToken}` });
    assert.strictEqual(q1.statusCode, 200);
    assert.ok(q1.data.users.some(u => u.username === aliceUname), 'Must find alice by prefix');

    // 2. Non-prefix word does not match
    const q2 = await makeRequest('GET', `/api/users/search?q=smith`, null, { Authorization: `Bearer ${searcherToken}` });
    assert.strictEqual(q2.statusCode, 200);
    assert.strictEqual(q2.data.users.some(u => u.username === aliceUname), false, 'Non-prefix word smith must not match');

    // 3. Non-prefix word does not match
    const q3 = await makeRequest('GET', `/api/users/search?q=underscore`, null, { Authorization: `Bearer ${searcherToken}` });
    assert.strictEqual(q3.statusCode, 200);
    assert.strictEqual(q3.data.users.some(u => u.username === bobUname), false, 'Non-prefix word underscore must not match');

    // 4. Uppercase input query is normalized and matches prefix
    const q4 = await makeRequest('GET', `/api/users/search?q=${pfx.toUpperCase()}ALICE`, null, { Authorization: `Bearer ${searcherToken}` });
    assert.strictEqual(q4.statusCode, 200);
    assert.ok(q4.data.users.some(u => u.username === aliceUname), 'Uppercase prefix query must match');

    // 5. Full name with space "Alice smith" matches "Alice Smith" case-insensitively
    const q5 = await makeRequest('GET', `/api/users/search?q=Alice+smith`, null, { Authorization: `Bearer ${searcherToken}` });
    assert.strictEqual(q5.statusCode, 200);
    assert.ok(q5.data.users.some(u => u.username === aliceUname), 'Full name prefix with space must match');

    // 6. Lowercase and mixed-case queries match uppercase fullName "CAROL Jones"
    const q6Lower = await makeRequest('GET', `/api/users/search?q=carol`, null, { Authorization: `Bearer ${searcherToken}` });
    assert.strictEqual(q6Lower.statusCode, 200);
    assert.ok(q6Lower.data.users.some(u => u.username === carolUname), 'Lowercase query carol must match CAROL Jones');

    const q6Mixed = await makeRequest('GET', `/api/users/search?q=CaRoL`, null, { Authorization: `Bearer ${searcherToken}` });
    assert.strictEqual(q6Mixed.statusCode, 200);
    assert.ok(q6Mixed.data.users.some(u => u.username === carolUname), 'Mixed-case query CaRoL must match CAROL Jones');

    // 7. Query with leading/trailing spaces is trimmed and matches
    const q7Trim = await makeRequest('GET', `/api/users/search?q=%20%20carol%20%20`, null, { Authorization: `Bearer ${searcherToken}` });
    assert.strictEqual(q7Trim.statusCode, 200);
    assert.ok(q7Trim.data.users.some(u => u.username === carolUname), 'Trimmed query must match');

    // 8. Soft-deleted user is excluded
    const q8 = await makeRequest('GET', `/api/users/search?q=${pfx}deleted`, null, { Authorization: `Bearer ${searcherToken}` });
    assert.strictEqual(q8.statusCode, 200);
    assert.strictEqual(q8.data.users.some(u => u.username === delUname), false, 'Soft-deleted user must be excluded');

    // 9. Self is excluded
    const q9 = await makeRequest('GET', `/api/users/search?q=${searcherUname}`, null, { Authorization: `Bearer ${searcherToken}` });
    assert.strictEqual(q9.statusCode, 200);
    assert.strictEqual(q9.data.users.some(u => u.username === searcherUname), false, 'Self must be excluded from search results');

    // 10. System account is excluded
    const q10 = await makeRequest('GET', `/api/users/search?q=habbittracker_team`, null, { Authorization: `Bearer ${searcherToken}` });
    assert.strictEqual(q10.statusCode, 200);
    assert.strictEqual(q10.data.users.some(u => u.username === 'habbittracker_team'), false, 'System account must be excluded');

    // 11. Profile update updates fullName and fullNameLower in Firestore, immediately searchable case-insensitively
    const aliceToken = await db.createSession(aliceUname, 24);
    const updateRes = await makeRequest('PUT', '/api/user/profile', { fullName: 'ALICIA Wonder' }, { Authorization: `Bearer ${aliceToken}` });
    assert.strictEqual(updateRes.statusCode, 200);

    const q11 = await makeRequest('GET', `/api/users/search?q=alicia`, null, { Authorization: `Bearer ${searcherToken}` });
    assert.strictEqual(q11.statusCode, 200);
    const found = q11.data.users.find(u => u.username === aliceUname);
    assert.ok(found, 'Search for alicia must find updated user');
    assert.strictEqual(found.fullName, 'ALICIA Wonder');
    assert.strictEqual(found.fullNameLower, undefined, 'fullNameLower must not be exposed in search results');

    // 12. Partial email queries do not match email branch
    const q12a = await makeRequest('GET', `/api/users/search?q=exam`, null, { Authorization: `Bearer ${searcherToken}` });
    assert.strictEqual(q12a.statusCode, 200);
    assert.strictEqual(q12a.data.users.some(u => u.username === epUname), false, 'Partial query "exam" must not match email branch');

    const q12b = await makeRequest('GET', `/api/users/search?q=example.person@mail`, null, { Authorization: `Bearer ${searcherToken}` });
    assert.strictEqual(q12b.statusCode, 200);
    assert.strictEqual(q12b.data.users.some(u => u.username === epUname), false, 'Partial query "example.person@mail" must not match email branch');

    // 13. Full exact email queries match case-insensitively and trimmed, but never expose email field
    const q13Exact = await makeRequest('GET', `/api/users/search?q=example.person@mail.test`, null, { Authorization: `Bearer ${searcherToken}` });
    assert.strictEqual(q13Exact.statusCode, 200);
    const foundExact = q13Exact.data.users.find(u => u.username === epUname);
    assert.ok(foundExact, 'Exact lowercase email must match');
    assert.strictEqual(foundExact.email, undefined, 'Email field must never be exposed in search response');

    const q13Upper = await makeRequest('GET', `/api/users/search?q=EXAMPLE.PERSON@MAIL.TEST`, null, { Authorization: `Bearer ${searcherToken}` });
    assert.strictEqual(q13Upper.statusCode, 200);
    assert.ok(q13Upper.data.users.some(u => u.username === epUname), 'Uppercase email must match');

    const q13Trim = await makeRequest('GET', `/api/users/search?q=%20%20example.person@mail.test%20%20`, null, { Authorization: `Bearer ${searcherToken}` });
    assert.strictEqual(q13Trim.statusCode, 200);
    assert.ok(q13Trim.data.users.some(u => u.username === epUname), 'Trimmed email query must match');

    // 14. Offline sync heals missing fullNameLower for client/phone-created user in Firestore
    const bcrypt = require('bcryptjs');
    const pfxShort = Date.now().toString(36).slice(-4);
    const phoneUname = `ph_${pfxShort}_usr`;
    const phonePass = 'testPhonePassword123';
    const phoneHash = bcrypt.hashSync(phonePass, 10);

    // Write user doc directly without fullNameLower
    await db.firestore.collection('users').doc(phoneUname).set({
      username: phoneUname,
      fullName: 'Phone Person Firestore',
      createdAt: new Date().toISOString()
    });
    await db.firestore.collection('_private').doc(phoneUname).set({
      password: phoneHash
    });

    const syncRes1 = await makeRequest('POST', '/api/auth/sync-offline-account', {
      username: phoneUname,
      fullName: 'Phone Person Firestore',
      password: phonePass
    });
    assert.strictEqual(syncRes1.statusCode, 200);
    assert.ok(syncRes1.data.token);

    // Verify fullNameLower in Firestore document
    const phoneDoc1 = await db.firestore.collection('users').doc(phoneUname).get();
    assert.strictEqual(phoneDoc1.data().fullNameLower, 'phone person firestore');

    // Search finds user via lowercase and mixed case
    const q14Lower = await makeRequest('GET', `/api/users/search?q=phone+person+firestore`, null, { Authorization: `Bearer ${searcherToken}` });
    assert.strictEqual(q14Lower.statusCode, 200);
    assert.ok(q14Lower.data.users.some(u => u.username === phoneUname), 'Must find synced phone user');

    const q14Mixed = await makeRequest('GET', `/api/users/search?q=PhOnE+pErSoN`, null, { Authorization: `Bearer ${searcherToken}` });
    assert.strictEqual(q14Mixed.statusCode, 200);
    assert.ok(q14Mixed.data.users.some(u => u.username === phoneUname), 'Must find synced phone user by mixed-case prefix');

    // 15. Offline sync heals mismatched fullNameLower when fullName changed directly in Firestore
    await db.firestore.collection('users').doc(phoneUname).update({
      fullName: 'Direct Changed FS',
      fullNameLower: 'stale name'
    });

    const syncRes2 = await makeRequest('POST', '/api/auth/sync-offline-account', {
      username: phoneUname,
      password: phonePass
    });
    assert.strictEqual(syncRes2.statusCode, 200);

    const phoneDoc2 = await db.firestore.collection('users').doc(phoneUname).get();
    assert.strictEqual(phoneDoc2.data().fullNameLower, 'direct changed fs');

    // 16. Unauthenticated or wrongly proven sync does not modify user in Firestore
    const unauthUname = `un_${pfxShort}_usr`;
    await db.firestore.collection('users').doc(unauthUname).set({
      username: unauthUname,
      fullName: 'Secret Guy',
      createdAt: new Date().toISOString()
    });

    const badSyncRes = await makeRequest('POST', '/api/auth/sync-offline-account', {
      username: unauthUname,
      password: 'wrongPassword123'
    });
    assert.strictEqual(badSyncRes.statusCode, 401);

    const noProofSyncRes = await makeRequest('POST', '/api/auth/sync-offline-account', {
      username: phoneUname
    });
    assert.strictEqual(noProofSyncRes.statusCode, 401, 'Sync without proof must return 401');

    const delSyncUname = `del_${pfxShort}_u`;
    await db.firestore.collection('users').doc(delSyncUname).set({
      username: delSyncUname,
      fullName: 'Deleted Guy',
      fullNameLower: 'deleted guy',
      isDeleted: true,
      deleted_at: new Date().toISOString(),
      createdAt: new Date().toISOString()
    });

    const delSyncRes = await makeRequest('POST', '/api/auth/sync-offline-account', {
      username: delSyncUname,
      password: 'somePassword123'
    });
    assert.strictEqual(delSyncRes.statusCode, 409, 'Soft-deleted account sync must return 409');

    const unauthDoc = await db.firestore.collection('users').doc(unauthUname).get();
    assert.strictEqual(unauthDoc.data().fullNameLower, undefined);
  });

  // =========================================================================
  // TEST 10: Firestore Atomic Username Rename, Immortal Session Guard & Race
  // =========================================================================
  test('10. Firestore: Atomic username rename migrates friends/messages/sessions, blocks restore, rejects missing expiresAt, and handles concurrent race', async () => {
    app._resetAllRateLimits();
    const sfx = Date.now().toString(36).slice(-5);
    const aliceOld = `fsa1_${sfx}`;
    const aliceNew = `fsa2_${sfx}`;
    const bob = `fsbob_${sfx}`;
    const pass = 'FsRenamePass123!';

    const regA = await makeRequest('POST', '/api/auth/register', {
      username: aliceOld, fullName: 'FS Alice', className: 'FS', password: pass
    });
    assert.strictEqual(regA.statusCode, 200);
    const aliceToken = regA.data.token;
    const origSess = await db.getSession(aliceToken);
    assert.ok(origSess && origSess.expiresAt);

    const regB = await makeRequest('POST', '/api/auth/register', {
      username: bob, fullName: 'FS Bob', className: 'FS', password: pass
    });
    assert.strictEqual(regB.statusCode, 200);
    const bobToken = regB.data.token;

    // Mutual friends + message
    await makeRequest('POST', '/api/friends/add', { friendUsername: bob }, { Authorization: `Bearer ${aliceToken}` });
    await makeRequest('POST', '/api/friends/accept', { friendUsername: aliceOld }, { Authorization: `Bearer ${bobToken}` });
    const msgRes = await makeRequest('POST', '/api/messages', {
      friendUsername: bob, text: 'Firestore message before rename'
    }, { Authorization: `Bearer ${aliceToken}` });
    assert.strictEqual(msgRes.statusCode, 200);

    // Rename aliceOld -> aliceNew
    const renameRes = await makeRequest('PUT', '/api/user/profile', {
      username: aliceNew
    }, { Authorization: `Bearer ${aliceToken}` });
    assert.strictEqual(renameRes.statusCode, 200);

    // Caller stays logged in and session retains original expiresAt
    const profRes = await makeRequest('GET', '/api/user/profile', null, { Authorization: `Bearer ${aliceToken}` });
    assert.strictEqual(profRes.statusCode, 200);
    assert.strictEqual(profRes.data.username, aliceNew);
    const newSess = await db.getSession(aliceToken);
    assert.strictEqual(newSess.expiresAt, origSess.expiresAt, 'Firestore session expiresAt must be preserved');

    // Old user doc is HARD deleted (does not exist at all)
    const oldDocSnap = await db.firestore.collection('users').doc(aliceOld).get();
    assert.strictEqual(oldDocSnap.exists, false, 'Old Firestore user doc must be hard-deleted');

    // Old username cannot log in or restore
    const oldLogin = await makeRequest('POST', '/api/auth/login', { username: aliceOld, password: pass });
    assert.strictEqual(oldLogin.statusCode, 401);
    const oldRestore = await makeRequest('POST', '/api/user/restore', { username: aliceOld, password: pass });
    assert.notStrictEqual(oldRestore.statusCode, 200);

    // Bob sees aliceNew in friends and can still read migrated messages
    const bobFriends = await makeRequest('GET', '/api/friends', null, { Authorization: `Bearer ${bobToken}` });
    assert.ok(bobFriends.data.friends.some(f => f.username === aliceNew));
    assert.strictEqual(bobFriends.data.friends.some(f => f.username === aliceOld), false);

    const bobMsgs = await makeRequest('GET', `/api/messages/${aliceNew}`, null, { Authorization: `Bearer ${bobToken}` });
    assert.strictEqual(bobMsgs.statusCode, 200);
    assert.ok(bobMsgs.data.messages.some(m => m.text === 'Firestore message before rename' && m.from === aliceNew));

    // Malformed Firestore session doc without expiresAt is rejected with 401 SESSION_EXPIRED
    const badTok = `fs_immortal_${sfx}`;
    const badHash = db._hashToken(badTok);
    await db.firestore.collection('sessions').doc(badHash).set({ username: aliceNew });
    const badSessRes = await makeRequest('GET', '/api/user/profile', null, { Authorization: `Bearer ${badTok}` });
    assert.strictEqual(badSessRes.statusCode, 401);
    assert.strictEqual(badSessRes.data.code, 'SESSION_EXPIRED');

    // Concurrent Firestore renames to the same target username: only ONE wins
    const rc1 = `fsrc1_${sfx}`;
    const rc2 = `fsrc2_${sfx}`;
    const rcTarget = `fsrt_${sfx}`;
    const r1 = await makeRequest('POST', '/api/auth/register', { username: rc1, fullName: 'FS Racer 1', className: 'R', password: pass });
    const r2 = await makeRequest('POST', '/api/auth/register', { username: rc2, fullName: 'FS Racer 2', className: 'R', password: pass });
    const [rr1, rr2] = await Promise.all([
      makeRequest('PUT', '/api/user/profile', { username: rcTarget }, { Authorization: `Bearer ${r1.data.token}` }),
      makeRequest('PUT', '/api/user/profile', { username: rcTarget }, { Authorization: `Bearer ${r2.data.token}` })
    ]);
    const statuses = [rr1.statusCode, rr2.statusCode].sort();
    assert.strictEqual(statuses[0], 200, 'One concurrent Firestore rename must win');
    assert.ok(statuses[1] === 400 || statuses[1] === 409, `Second concurrent Firestore rename must fail with 400/409, got ${statuses[1]}`);
  });

  // =========================================================================
  // TEST 11: Server-Side Nudge Creation via POST /api/friends/nudge
  // =========================================================================
  test('11. Firestore: POST /api/friends/nudge writes nudge doc server-side with whitelisted emoji and friendship check', async () => {
    app._resetAllRateLimits();
    const sfx = Date.now().toString(36).slice(-5);
    const sender = `nsnd_${sfx}`;
    const recip = `nrcp_${sfx}`;
    const stranger = `nstr_${sfx}`;
    const pass = 'NudgeStorePass123!';

    const rS = await makeRequest('POST', '/api/auth/register', { username: sender, fullName: 'Nudge Sender', className: 'N', password: pass });
    const rR = await makeRequest('POST', '/api/auth/register', { username: recip, fullName: 'Nudge Recip', className: 'N', password: pass });
    const rX = await makeRequest('POST', '/api/auth/register', { username: stranger, fullName: 'Stranger', className: 'N', password: pass });

    // Assign Firebase UID to recipient
    const recipUid = `uid_${recip}`;
    await db.firestore.collection('users').doc(recip).update({ uid: recipUid, firebaseUid: recipUid });

    // Non-friend nudge must be rejected with 403
    const deniedRes = await makeRequest('POST', '/api/friends/nudge', {
      friendUsername: recip, emoji: '⚡'
    }, { Authorization: `Bearer ${rX.data.token}` });
    assert.strictEqual(deniedRes.statusCode, 403);

    // Establish friendship between sender and recip
    await makeRequest('POST', '/api/friends/add', { friendUsername: recip }, { Authorization: `Bearer ${rS.data.token}` });
    await makeRequest('POST', '/api/friends/accept', { friendUsername: sender }, { Authorization: `Bearer ${rR.data.token}` });

    // Send nudge with disallowed emoji -> sanitized to default 🔥 and written to Firestore /nudges
    const okRes = await makeRequest('POST', '/api/friends/nudge', {
      friendUsername: recip, emoji: 'BAD_EMOJI'
    }, { Authorization: `Bearer ${rS.data.token}` });
    assert.strictEqual(okRes.statusCode, 200);
    assert.strictEqual(okRes.data.queued, false);
    assert.strictEqual(okRes.data.toUid, recipUid);
    assert.strictEqual(okRes.data.emoji, '🔥');
    assert.ok(okRes.data.nudgeId, 'Server must return created Firestore nudgeId');

    const nudgeSnap = await db.firestore.collection('nudges').doc(okRes.data.nudgeId).get();
    assert.strictEqual(nudgeSnap.exists, true, 'Nudge document must exist in Firestore');
    assert.strictEqual(nudgeSnap.data().toUid, recipUid);
    assert.strictEqual(nudgeSnap.data().to, recip);
    assert.strictEqual(nudgeSnap.data().from, sender);
    assert.strictEqual(nudgeSnap.data().emoji, '🔥');
  });

  // =========================================================================
  // TEST 12: Persistent AI Quotas (_usage), Webhook Events (_webhook_events), & Login Lockout (_login_attempts)
  // =========================================================================
  test('12. Firestore: AI usage counters (_usage), webhook idempotency (_webhook_events), and login throttling (_login_attempts) persist across fresh adapter instances', async () => {
    const sfx = Date.now().toString(36).slice(-5);
    const usageKey = `user:daily:fs_quota_${sfx}:2026-12-15`;
    const eventId = `fs_evt_${sfx}`;
    const lockUser = `fs_lock_${sfx}`;

    // 1. Atomic FieldValue.increment on _usage
    const c1 = await db.incrementUsageCount(usageKey, 1, { scope: 'user_daily' });
    const c2 = await db.incrementUsageCount(usageKey, 1, { scope: 'user_daily' });
    assert.strictEqual(c1, 1);
    assert.strictEqual(c2, 2);

    // 2. Webhook event idempotency in _webhook_events with expiresAt
    assert.strictEqual(await db.hasProcessedWebhookEvent(eventId), false);
    const whRec = await db.markWebhookEventProcessed(eventId, 30);
    assert.ok(whRec.expiresAt, 'Webhook record must include expiresAt TTL field');

    // 3. Per-account login failure tracking in _login_attempts
    await db.recordLoginFailure(lockUser, { threshold: 2, baseLockMs: 60000 });
    const locked = await db.recordLoginFailure(lockUser, { threshold: 2, baseLockMs: 60000 });
    assert.strictEqual(locked.failures, 2);
    assert.ok(locked.lockedUntil > Date.now(), 'Second failure at threshold=2 must set lockedUntil');

    // 4. Instantiate a fresh DatabaseAdapter connected to the same Firestore Emulator
    const freshDb = new db.DatabaseAdapter();
    await freshDb.init();
    assert.strictEqual(freshDb.mode, 'firestore');
    assert.strictEqual(await freshDb.getUsageCount(usageKey), 2, 'Firestore _usage count must persist across restart');
    assert.strictEqual(await freshDb.hasProcessedWebhookEvent(eventId), true, 'Firestore _webhook_events must persist across restart');
    const persistedLock = await freshDb.getLoginThrottle(lockUser);
    assert.ok(persistedLock && persistedLock.failures === 2 && persistedLock.lockedUntil > Date.now(), 'Firestore _login_attempts must persist across restart');

    await freshDb.clearLoginFailures(lockUser);
    assert.strictEqual(await freshDb.getLoginThrottle(lockUser), null, 'clearLoginFailures must remove _login_attempts doc');
  });

  // =========================================================================
  // TEST 13: Atomic Array Updates Under Concurrency & Password-Change Race
  // =========================================================================
  test('13. Firestore: 20 parallel friend requests all persist and password change racing with friend request keeps new hash', async () => {
    app._resetAllRateLimits();
    const sfx = Date.now().toString(36).slice(-5);
    const target = `fstar_${sfx}`;
    const oldPass = 'OldRacePass123!';
    const newPass = 'NewRacePass456!';

    const regTarget = await makeRequest('POST', '/api/auth/register', {
      username: target, fullName: 'Race Target', className: 'R1', password: oldPass
    });
    assert.strictEqual(regTarget.statusCode, 200);
    const targetToken = regTarget.data.token;

    // Create 20 senders directly in Firestore
    const senders = [];
    for (let i = 0; i < 20; i++) {
      const s = `fsnd${i}_${sfx}`;
      senders.push(s);
      await db.saveUser(s, {
        username: s, fullName: `Sender ${i}`, plan: 'free', createdAt: new Date().toISOString()
      });
    }

    // Fire all 20 friend requests in parallel against the same target user
    await Promise.all(senders.map(s => db.sendFriendRequest(s, target)));

    const afterReqs = await db.getUser(target);
    assert.strictEqual(
      Array.isArray(afterReqs.friendRequests) ? afterReqs.friendRequests.length : 0,
      20,
      'All 20 parallel friend requests must persist with zero lost updates'
    );

    // Race a password change on target concurrently with another friend request
    const racer = `fsracer_${sfx}`;
    await db.saveUser(racer, { username: racer, fullName: 'Racer', plan: 'free', createdAt: new Date().toISOString() });

    const [pwRes] = await Promise.all([
      makeRequest('PUT', '/api/user/profile', {
        currentPassword: oldPass,
        newPassword: newPass
      }, { Authorization: `Bearer ${targetToken}` }),
      db.sendFriendRequest(racer, target)
    ]);
    assert.strictEqual(pwRes.statusCode, 200, 'Password change must succeed');

    // Verify BOTH the new password hash AND the racer's friend request survived the concurrent race
    const finalTarget = await db.getUser(target);
    assert.ok(finalTarget.friendRequests.includes(racer), 'Concurrent friend request must persist alongside password change');

    const loginNew = await makeRequest('POST', '/api/auth/login', { username: target, password: newPass });
    assert.strictEqual(loginNew.statusCode, 200, 'New password hash must NOT be overwritten by concurrent friend request');
    const loginOld = await makeRequest('POST', '/api/auth/login', { username: target, password: oldPass });
    assert.strictEqual(loginOld.statusCode, 401, 'Old password hash must NOT be restored');
  });

  // =========================================================================
  // TEST 14: Paginated getAllUsersForAdmin & Batched getUsersPrivateBatch
  // =========================================================================
  test('14. Firestore: getAllUsersForAdmin paginates with limit/startAfter and getUsersPrivateBatch batches reads', async () => {
    const page1 = await db.getAllUsersForAdmin({ limit: 3 });
    assert.strictEqual(page1.users.length, 3);
    assert.strictEqual(page1.hasMore, true);
    assert.ok(page1.nextCursor, 'Page 1 must return nextCursor');
    assert.ok(page1.totalUsers > 3, 'totalUsers must reflect full collection count');

    const page2 = await db.getAllUsersForAdmin({ limit: 3, startAfter: page1.nextCursor });
    assert.strictEqual(page2.users.length, 3);
    const p1Names = new Set(page1.users.map(u => u.username));
    for (const u of page2.users) {
      assert.strictEqual(p1Names.has(u.username), false, 'Page 2 must not duplicate Page 1 users');
    }

    const batchMap = await db.getUsersPrivateBatch(page1.users.map(u => u.username));
    assert.ok(batchMap instanceof Map, 'getUsersPrivateBatch must return a Map');
  });
});
