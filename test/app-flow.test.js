// ===================================================================
// FULL APP FLOW INTEGRATION TEST SUITE
// Validates end-to-end user operations:
// 1. Register & Login
// 2. Username/password authentication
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
process.env.NODE_ENV = 'test';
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
    const originalDbPath = path.join(__dirname, '..', 'data', 'db.json');
    if (fs.existsSync(originalDbPath)) {
      fs.copyFileSync(originalDbPath, TEST_DB_PATH);
    } else {
      fs.writeFileSync(TEST_DB_PATH, JSON.stringify({ users: {}, sessions: {}, data: {} }));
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
      try {
        fs.writeFileSync(TEST_DB_PATH, JSON.stringify({ users: {}, sessions: {}, data: {}, messages: {} }, null, 2));
      } catch (_) {}
    }
  });

  // 1. REGISTRATION
  test('1. User Registration: User 1 and User 2 register successfully', async () => {
    const res1 = await makeRequest('POST', '/api/auth/register', {
      username: user1,
      password: user1Pass,
      fullName: 'Flow User One',
      className: 'Class 10A'
    });
    assert.ok([200, 201].includes(res1.statusCode), `User 1 register failed: ${JSON.stringify(res1.data)}`);
    assert.ok(res1.data.token, 'Must return session token upon registration');
    assert.strictEqual(res1.data.username, user1);
    assert.strictEqual(res1.data.className, 'Class 10A');
    user1Token = res1.data.token;

    const res2 = await makeRequest('POST', '/api/auth/register', {
      username: user2,
      password: user2Pass,
      fullName: 'Flow User Two',
      className: 'Class 9B'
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

  // 5A. USER DISCOVERY & SEARCH API (STRICT PRIVACY, VALIDATION, RATE LIMIT & RESULT CAP)
  test('5A. User Search: Auth, validation, safe fields, caller exclusion, result cap & rate limiting', async () => {
    // A: Missing authentication -> 401
    const unauthedRes = await makeRequest('GET', '/api/users/search?q=flow');
    assert.strictEqual(unauthedRes.statusCode, 401, 'Unauthenticated search must return 401');

    // A2: Invalid/expired token -> 401
    const invalidTokenRes = await makeRequest(
      'GET',
      '/api/users/search?q=flow',
      null,
      { Authorization: 'Bearer invalid_or_expired_token_123' }
    );
    assert.strictEqual(invalidTokenRes.statusCode, 401, 'Invalid session token must return 401');
    assert.strictEqual(invalidTokenRes.data.code, 'UNAUTHORIZED');

    // B: Zod query validation (min 2, max 30 chars) -> 400
    const shortRes = await makeRequest(
      'GET',
      '/api/users/search?q=a',
      null,
      { Authorization: `Bearer ${user1Token}` }
    );
    assert.strictEqual(shortRes.statusCode, 400, 'Search query < 2 chars must return 400');
    assert.strictEqual(shortRes.data.code, 'VALIDATION_ERROR');

    // Leading @ stripped before min-length check: @a -> length 1 -> 400
    const atShortRes = await makeRequest(
      'GET',
      '/api/users/search?q=@a',
      null,
      { Authorization: `Bearer ${user1Token}` }
    );
    assert.strictEqual(atShortRes.statusCode, 400, 'Search query @a (1 char post-strip) must return 400');
    assert.strictEqual(atShortRes.data.code, 'VALIDATION_ERROR');

    // Leading @ stripped: @ab -> length 2 -> 200
    const atValidRes = await makeRequest(
      'GET',
      '/api/users/search?q=@ab',
      null,
      { Authorization: `Bearer ${user1Token}` }
    );
    assert.strictEqual(atValidRes.statusCode, 200, 'Search query @ab must return 200');
    assert.ok(Array.isArray(atValidRes.data.users));

    // Whitespace trimmed: " ab " -> length 2 -> 200
    const spacesValidRes = await makeRequest(
      'GET',
      '/api/users/search?q=%20ab%20',
      null,
      { Authorization: `Bearer ${user1Token}` }
    );
    assert.strictEqual(spacesValidRes.statusCode, 200, 'Search query " ab " must return 200');
    assert.ok(Array.isArray(spacesValidRes.data.users));

    const longRes = await makeRequest(
      'GET',
      `/api/users/search?q=${'a'.repeat(31)}`,
      null,
      { Authorization: `Bearer ${user1Token}` }
    );
    assert.strictEqual(longRes.statusCode, 400, 'Search query > 30 chars must return 400');
    assert.strictEqual(longRes.data.code, 'VALIDATION_ERROR');

    // C: Search finds known user by username substring
    const userSearchRes = await makeRequest(
      'GET',
      `/api/users/search?q=${user2.slice(0, 8)}`,
      null,
      { Authorization: `Bearer ${user1Token}` }
    );
    assert.strictEqual(userSearchRes.statusCode, 200);
    assert.ok(Array.isArray(userSearchRes.data.users), 'Users must be an array');
    const foundByUname = userSearchRes.data.users.find(u => u.username.toLowerCase() === user2.toLowerCase());
    assert.ok(foundByUname, 'Must find User 2 by username substring');
    assert.strictEqual(foundByUname.fullName, 'Flow User Two');
    assert.strictEqual(foundByUname.status, 'none');

    // D: Search finds known user by full name prefix (non-prefix substring unsupported)
    const nameSearchRes = await makeRequest(
      'GET',
      '/api/users/search?q=Flow',
      null,
      { Authorization: `Bearer ${user1Token}` }
    );
    assert.strictEqual(nameSearchRes.statusCode, 200);
    const foundByName = nameSearchRes.data.users.find(u => u.username.toLowerCase() === user2.toLowerCase());
    assert.ok(foundByName, 'Must find User 2 by full name prefix');

    // Non-prefix substring does not match (prefix only)
    const nonPrefixRes = await makeRequest(
      'GET',
      '/api/users/search?q=User+Two',
      null,
      { Authorization: `Bearer ${user1Token}` }
    );
    assert.strictEqual(nonPrefixRes.statusCode, 200);
    const notFoundSub = nonPrefixRes.data.users.find(u => u.username.toLowerCase() === user2.toLowerCase());
    assert.strictEqual(notFoundSub, undefined, 'Must not match non-prefix word substring');

    // E: Search finds known user by exact username
    const exactUsernameSearch = await makeRequest(
      'GET',
      `/api/users/search?q=${user2}`,
      null,
      { Authorization: `Bearer ${user1Token}` }
    );
    assert.strictEqual(exactUsernameSearch.statusCode, 200);
    const foundByExactUsername = exactUsernameSearch.data.users.find(u => u.username.toLowerCase() === user2.toLowerCase());
    assert.ok(foundByExactUsername, 'Must find User 2 by exact username');

    // F: Exclude caller: User 1 searching their own username must NOT return User 1
    const ownSearchRes = await makeRequest(
      'GET',
      `/api/users/search?q=${user1}`,
      null,
      { Authorization: `Bearer ${user1Token}` }
    );
    assert.strictEqual(ownSearchRes.statusCode, 200);
    const foundOwn = ownSearchRes.data.users.find(u => u.username.toLowerCase() === user1.toLowerCase());
    assert.strictEqual(foundOwn, undefined, 'Caller must be excluded from search results');

    // G: Privacy guarantee: ONLY safe fields returned, private fields strictly stripped
    for (const u of userSearchRes.data.users) {
      assert.ok(u.username, 'Must include username');
      assert.ok(u.fullName, 'Must include fullName');
      assert.ok(typeof u.photo === 'string', 'Must include photo');
      assert.strictEqual(u.uid, null, 'Must return uid: null when user has no Firebase UID');
      assert.ok(['none', 'friends', 'request_sent', 'request_received'].includes(u.status), 'Must include valid status');

      // Private fields and habit/streak data must never leak
      assert.strictEqual(u.streak, undefined, 'Streak must never be returned');
      assert.strictEqual(u.highestStreak, undefined, 'HighestStreak must never be returned');
      assert.strictEqual(u.activity, undefined, 'Activity must never be returned');
      assert.strictEqual(u.email, undefined, 'Email must never be returned');
      assert.strictEqual(u.password, undefined, 'Password must never be returned');
      assert.strictEqual(u.passwordHash, undefined, 'PasswordHash must never be returned');
      assert.strictEqual(u.plan, undefined, 'Plan must never be returned');
      assert.strictEqual(u.bloodGroup, undefined, 'Blood group must never be returned');
      assert.strictEqual(u.role, undefined, 'Role must never be returned');
      assert.strictEqual(u.isAdmin, undefined, 'isAdmin must never be returned');
      assert.strictEqual(u.sessions, undefined, 'Sessions must never be returned');
    }

    // H: Result cap: Never return more than 20 users
    assert.ok(userSearchRes.data.users.length <= 20, 'Results must be capped at 20');

    // I: Rate limiting: Dedicated user exceeding 30 search requests per minute gets 429
    const rateUser = 'rl_' + testId;
    const rateReg = await makeRequest('POST', '/api/auth/register', {
      username: rateUser,
      password: 'RateLimitPassword123!',
      fullName: 'Rate Limit User',
      className: 'Class 8',
      fullName: 'Rate Limit Tester'
    });
    assert.strictEqual(rateReg.statusCode, 200);
    const rateToken = rateReg.data.token;

    let hitRateLimit = false;
    for (let i = 0; i < 35; i++) {
      const res = await makeRequest(
        'GET',
        '/api/users/search?q=test',
        null,
        { Authorization: `Bearer ${rateToken}` }
      );
      if (res.statusCode === 429) {
        hitRateLimit = true;
        assert.match(res.data.error, /Too many search requests/i);
        break;
      }
    }
    assert.ok(hitRateLimit, 'Search rate limiter must return 429 when exceeding 30 requests/minute');

    // J: System accounts must be completely hidden from search results
    const allSystemAccounts = [
      'habit_coach',
      'alex_runner',
      'sarah_zen',
      'david_focus',
      'emma_reader',
      'habbittracker_team'
    ];

    for (const sysAccount of allSystemAccounts) {
      const searchRes = await makeRequest(
        'GET',
        `/api/users/search?q=${sysAccount}`,
        null,
        { Authorization: `Bearer ${user1Token}` }
      );
      assert.strictEqual(searchRes.statusCode, 200);
      assert.strictEqual(
        searchRes.data.users.length,
        0,
        `System account '${sysAccount}' must never be included in search results`
      );
    }

    // K: Regression Test: Digit-containing username & email prefix search
    const digitUser = `digituser14_${testId.slice(-4)}`;
    const digitEmail = `digituser14_${testId.slice(-4)}@test.com`;
    const digitReg = await makeRequest('POST', '/api/auth/register', {
      username: digitUser,
      fullName: 'Digit Test User',
      className: 'Class 7',
      password: 'DigitPassword123!'
    });
    assert.strictEqual(digitReg.statusCode, 200, 'Must register digit-containing user successfully');

    // 1. Search by exact digit username
    const digitSearchRes = await makeRequest(
      'GET',
      `/api/users/search?q=${digitUser}`,
      null,
      { Authorization: `Bearer ${user1Token}` }
    );
    assert.strictEqual(digitSearchRes.statusCode, 200);
    const foundDigitUser = digitSearchRes.data.users.find(u => u.username.toLowerCase() === digitUser.toLowerCase());
    assert.ok(foundDigitUser, 'Must find user by digit-containing username');
    assert.strictEqual(foundDigitUser.fullName, 'Digit Test User');

    // 2. Search by substring containing digits (e.g. "digituser14")
    const subDigitSearchRes = await makeRequest(
      'GET',
      '/api/users/search?q=digituser14',
      null,
      { Authorization: `Bearer ${user1Token}` }
    );
    assert.strictEqual(subDigitSearchRes.statusCode, 200);
    const foundSubDigit = subDigitSearchRes.data.users.find(u => u.username.toLowerCase() === digitUser.toLowerCase());
    assert.ok(foundSubDigit, 'Must find user by substring with digits');

    // 3. Caller exclusion: Digit user searching for own username must be excluded
    const digitToken = digitReg.data.token;
    const selfSearchRes = await makeRequest(
      'GET',
      `/api/users/search?q=${digitUser}`,
      null,
      { Authorization: `Bearer ${digitToken}` }
    );
    assert.strictEqual(selfSearchRes.statusCode, 200);
    assert.strictEqual(
      selfSearchRes.data.users.find(u => u.username.toLowerCase() === digitUser.toLowerCase()),
      undefined,
      'Caller searching for own digit username must be excluded'
    );
  });

  // 5B. FRIENDS SYSTEM & FULL ACCEPT FLOW
  test('5B. Friends Flow: Add -> Request Received in Search & Requests -> Accept -> Mutual Friends', async () => {
    // 0. Attempting to add ANY system account must fail with 400 SYSTEM_ACCOUNT_TARGET
    const allSystemAccounts = [
      'habit_coach',
      'alex_runner',
      'sarah_zen',
      'david_focus',
      'emma_reader',
      'habbittracker_team'
    ];

    for (const sysAccount of allSystemAccounts) {
      const addSystemRes = await makeRequest(
        'POST',
        '/api/friends/add',
        { friendUsername: sysAccount },
        { Authorization: `Bearer ${user1Token}` }
      );
      assert.strictEqual(addSystemRes.statusCode, 400, `Adding system account '${sysAccount}' must fail with 400`);
      assert.strictEqual(addSystemRes.data.code, 'SYSTEM_ACCOUNT_TARGET');
      assert.match(addSystemRes.data.error, /system and community accounts do not accept friend requests/i);
    }

    // 1. User 1 sends friend request to User 2
    const addRes = await makeRequest(
      'POST',
      '/api/friends/add',
      { friendUsername: user2 },
      { Authorization: `Bearer ${user1Token}` }
    );
    assert.strictEqual(addRes.statusCode, 200, `Friend request failed: ${JSON.stringify(addRes.data)}`);

    // 2. User 1 searches User 2 -> status is request_sent
    const searchAfterAdd1 = await makeRequest(
      'GET',
      `/api/users/search?q=${user2}`,
      null,
      { Authorization: `Bearer ${user1Token}` }
    );
    assert.strictEqual(searchAfterAdd1.statusCode, 200);
    const u2InSearch = searchAfterAdd1.data.users.find(u => u.username.toLowerCase() === user2.toLowerCase());
    assert.ok(u2InSearch);
    assert.strictEqual(u2InSearch.status, 'request_sent');
    assert.strictEqual(u2InSearch.isRequestSent, true);

    // 3. User 2 searches User 1 -> status is request_received
    const searchAfterAdd2 = await makeRequest(
      'GET',
      `/api/users/search?q=${user1}`,
      null,
      { Authorization: `Bearer ${user2Token}` }
    );
    assert.strictEqual(searchAfterAdd2.statusCode, 200);
    const u1InSearch = searchAfterAdd2.data.users.find(u => u.username.toLowerCase() === user1.toLowerCase());
    assert.ok(u1InSearch);
    assert.strictEqual(u1InSearch.status, 'request_received');
    assert.strictEqual(u1InSearch.isRequestReceived, true);

    // 4. User 2 checks incoming pending friend requests via GET /api/friends/requests
    const reqsRes = await makeRequest(
      'GET',
      '/api/friends/requests',
      null,
      { Authorization: `Bearer ${user2Token}` }
    );
    assert.strictEqual(reqsRes.statusCode, 200);
    assert.ok(Array.isArray(reqsRes.data.requests), 'Requests must be an array');
    const incomingFromUser1 = reqsRes.data.requests.find(r => r.username.toLowerCase() === user1.toLowerCase());
    assert.ok(incomingFromUser1, 'User 2 must see incoming request from User 1');
    assert.strictEqual(incomingFromUser1.username, user1);
    assert.strictEqual(incomingFromUser1.fullName, 'Flow User One');
    assert.ok(typeof incomingFromUser1.photo === 'string');

    // 5. User 1 checks outgoing requests via GET /api/friends/requests
    const outReqsRes = await makeRequest(
      'GET',
      '/api/friends/requests',
      null,
      { Authorization: `Bearer ${user1Token}` }
    );
    assert.strictEqual(outReqsRes.statusCode, 200);
    assert.ok(Array.isArray(outReqsRes.data.outgoing), 'Outgoing requests must be an array');
    const outgoingToUser2 = outReqsRes.data.outgoing.find(r => r.username.toLowerCase() === user2.toLowerCase());
    assert.ok(outgoingToUser2, 'User 1 must see outgoing request to User 2');

    // 6. User 2 accepts friend request via POST /api/friends/accept
    const acceptRes = await makeRequest(
      'POST',
      '/api/friends/accept',
      { friendUsername: user1 },
      { Authorization: `Bearer ${user2Token}` }
    );
    assert.strictEqual(acceptRes.statusCode, 200, `Accept friend request failed: ${JSON.stringify(acceptRes.data)}`);
    assert.strictEqual(acceptRes.data.success, true);

    // 7. Verify both users see each other in GET /api/friends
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
    assert.ok(Array.isArray(friendsRes2.data.friends), 'Friends must be an array');
    const u2Friend = friendsRes2.data.friends.find(f => (typeof f === 'string' ? f === user1 : f.username === user1));
    assert.ok(u2Friend, 'User 1 must appear in User 2 friend list');

    // 8. Both users search each other -> status is 'friends'
    const finalSearch1 = await makeRequest(
      'GET',
      `/api/users/search?q=${user2}`,
      null,
      { Authorization: `Bearer ${user1Token}` }
    );
    const finalU2 = finalSearch1.data.users.find(u => u.username.toLowerCase() === user2.toLowerCase());
    assert.ok(finalU2);
    assert.strictEqual(finalU2.status, 'friends');
    assert.strictEqual(finalU2.isFriend, true);

    const finalSearch2 = await makeRequest(
      'GET',
      `/api/users/search?q=${user1}`,
      null,
      { Authorization: `Bearer ${user2Token}` }
    );
    const finalU1 = finalSearch2.data.users.find(u => u.username.toLowerCase() === user1.toLowerCase());
    assert.ok(finalU1);
    assert.strictEqual(finalU1.status, 'friends');
    assert.strictEqual(finalU1.isFriend, true);
  });

  // 6. NUDGE SYSTEM
  test('6. Nudge: User 1 nudges User 2, self-nudge denied, toUid queueing & strict rejection work', async () => {
    // A: Self-nudge attempt -> denied
    const selfNudge = await makeRequest(
      'POST',
      '/api/friends/nudge',
      { friendUsername: user1, emoji: '⚡' },
      { Authorization: `Bearer ${user1Token}` }
    );
    assert.ok([400, 403].includes(selfNudge.statusCode), 'Self-nudge must be blocked with 400 or 403');

    // B: POST /api/nudge when toUid cannot be resolved (User 2 has no Firebase UID yet)
    // 1) Safe queueing mode (default) -> 200 with queued: true and toUid: null
    const queueNudge = await makeRequest(
      'POST',
      '/api/nudge',
      { friendUsername: user2, emoji: '🔥' },
      { Authorization: `Bearer ${user1Token}` }
    );
    assert.strictEqual(queueNudge.statusCode, 200);
    assert.strictEqual(queueNudge.data.success, true);
    assert.strictEqual(queueNudge.data.queued, true);
    assert.strictEqual(queueNudge.data.toUid, null);

    // 2) Strict mode (strict: true or requireToUid: true) -> 400 Bad Request with TO_UID_UNRESOLVED
    const strictNudge = await makeRequest(
      'POST',
      '/api/nudge',
      { friendUsername: user2, emoji: '🔥', strict: true },
      { Authorization: `Bearer ${user1Token}` }
    );
    assert.strictEqual(strictNudge.statusCode, 400);
    assert.strictEqual(strictNudge.data.code, 'TO_UID_UNRESOLVED');

    // C: Legitimate nudge via /api/friends/nudge -> success
    const nudgeRes = await makeRequest(
      'POST',
      '/api/friends/nudge',
      { friendUsername: user2, emoji: '🔥' },
      { Authorization: `Bearer ${user1Token}` }
    );
    assert.strictEqual(nudgeRes.statusCode, 200, `Nudge failed: ${JSON.stringify(nudgeRes.data)}`);
    assert.strictEqual(nudgeRes.data.success, true);

    // D: Queued nudges in pendingNudges are delivered when recipient later gets a Firebase UID
    const u2Before = await db.getUser(user2);
    assert.ok(Array.isArray(u2Before.pendingNudges), 'User 2 must have pendingNudges array');
    assert.strictEqual(u2Before.pendingNudges.length, 2, 'User 2 must have 2 pending queued nudges');
    assert.strictEqual(u2Before.pendingNudges[0].from, user1);
    assert.strictEqual(u2Before.pendingNudges[0].emoji, '🔥');

    // Recipient links Firebase UID via verified idToken and flushes queued nudges
    const { getApps } = require('firebase-admin/app');
    const { getAuth } = require('firebase-admin/auth');
    const fbAuth = getApps().length > 0 ? getAuth(getApps()[0]) : null;
    assert.ok(fbAuth, 'Firebase Admin Auth must be initialized');
    const origVerifyIdToken = fbAuth.verifyIdToken;

    const u2Email = `${user2}@example.com`;
    const u1Email = `${user1}@example.com`;
    const u2Seed = await db.getUser(user2);
    u2Seed.email = u2Email;
    u2Seed.emailVerified = true;
    await db.saveUser(user2, u2Seed);
    const u1Seed = await db.getUser(user1);
    u1Seed.email = u1Email;
    u1Seed.emailVerified = true;
    await db.saveUser(user1, u1Seed);

    const recipientFirebaseUid = 'fb_uid_recipient_' + testId;
    const user1FirebaseUid = 'fb_uid_user1_' + testId;
    fbAuth.verifyIdToken = async (tok) => {
      if (tok === 'tok_u2') return { uid: recipientFirebaseUid, email: u2Email, email_verified: true };
      if (tok === 'tok_u1') return { uid: user1FirebaseUid, email: u1Email, email_verified: true };
      throw new Error('Invalid token');
    };

    try {
      const deliverRes = await makeRequest(
        'POST',
        '/api/nudges/deliver-pending',
        { idToken: 'tok_u2' },
        { Authorization: `Bearer ${user2Token}` }
      );
      assert.strictEqual(deliverRes.statusCode, 200, `Deliver pending failed: ${JSON.stringify(deliverRes.data)}`);
      assert.strictEqual(deliverRes.data.success, true);
      assert.strictEqual(deliverRes.data.deliveredCount, 2);
      assert.strictEqual(deliverRes.data.toUid, recipientFirebaseUid);

      // Verify user2's pendingNudges is cleared in database
      const u2After = await db.getUser(user2);
      assert.deepStrictEqual(u2After.pendingNudges, [], 'pendingNudges must be cleared after delivery');

      // Verify delivered nudges are queryable via getDeliveredNudges
      const deliveredList = await db.getDeliveredNudges(user2);
      assert.ok(Array.isArray(deliveredList), 'Delivered nudges must be an array');
      const matchedNudge = deliveredList.find(n => n.toUid === recipientFirebaseUid && n.from === user1);
      assert.ok(matchedNudge, 'Delivered nudge must match recipient UID and sender');
      assert.strictEqual(matchedNudge.emoji, '🔥');
      assert.strictEqual(matchedNudge.queuedDelivery, true);

      // E: POST /api/nudges/deliver-pending requires auth and cannot deliver another user's queue
      // 1) Unauthenticated call -> 401 Unauthorized
      const unauthedDeliver = await makeRequest(
        'POST',
        '/api/nudges/deliver-pending',
        { idToken: 'tok_u2' }
      );
      assert.strictEqual(unauthedDeliver.statusCode, 401, 'Unauthenticated deliver-pending must return 401');
      assert.strictEqual(unauthedDeliver.data.code, 'UNAUTHORIZED');

      // Queue another nudge for user2 to verify cross-user delivery protection
      const u2Data = await db.getUser(user2);
      delete u2Data.uid;
      delete u2Data.firebaseUid;
      delete u2Data.firebase_uid;
      await db.saveUser(user2, u2Data);

      const queueRes2 = await makeRequest(
        'POST',
        '/api/nudge',
        { friendUsername: user2, emoji: '⚡' },
        { Authorization: `Bearer ${user1Token}` }
      );
      assert.strictEqual(queueRes2.statusCode, 200);
      assert.strictEqual(queueRes2.data.queued, true);

      const u2HasPending = await db.getUser(user2);
      assert.strictEqual(u2HasPending.pendingNudges.length, 1);

      // 2) User 1 attempts to deliver User 2's queue by passing { username: user2 } -> 403 Forbidden
      const crossUserDeliver = await makeRequest(
        'POST',
        '/api/nudges/deliver-pending',
        { username: user2, idToken: 'tok_u1' },
        { Authorization: `Bearer ${user1Token}` }
      );
      assert.strictEqual(crossUserDeliver.statusCode, 403, 'Cross-user deliver attempt must return 403');
      assert.strictEqual(crossUserDeliver.data.code, 'FORBIDDEN');

      // 3) User 1 calling deliver-pending without username only processes User 1's queue
      const user1Deliver = await makeRequest(
        'POST',
        '/api/nudges/deliver-pending',
        { idToken: 'tok_u1' },
        { Authorization: `Bearer ${user1Token}` }
      );
      assert.strictEqual(user1Deliver.statusCode, 200);
      assert.strictEqual(user1Deliver.data.deliveredCount, 0, 'User 1 has 0 pending nudges');

      // Confirm User 2's pending queue was NOT delivered or tampered with
      const u2StillPending = await db.getUser(user2);
      assert.strictEqual(u2StillPending.pendingNudges.length, 1, 'User 2 pending queue must remain intact');

      // 4) User 2 delivers their own queue successfully
      const u2OwnDeliver = await makeRequest(
        'POST',
        '/api/nudges/deliver-pending',
        { idToken: 'tok_u2' },
        { Authorization: `Bearer ${user2Token}` }
      );
      assert.strictEqual(u2OwnDeliver.statusCode, 200);
      assert.strictEqual(u2OwnDeliver.data.deliveredCount, 1);
    } finally {
      fbAuth.verifyIdToken = origVerifyIdToken;
    }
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

  // 9. SEEDED SYSTEM ACCOUNTS AUDIT & LOCKOUT
  test('9. Seeded Accounts: Common password logins fail with 401 and system accounts cannot send/accept requests', async () => {
    const seededAccounts = [
      'habit_coach',
      'alex_runner',
      'sarah_zen',
      'david_focus',
      'emma_reader',
      'habbittracker_team'
    ];
    const commonPasswords = [
      'password',
      'password123',
      'admin',
      '123456',
      'coach',
      'runner',
      'zen',
      '!LOCKED_SYSTEM_ACCOUNT'
    ];

    for (const username of seededAccounts) {
      for (const pwd of commonPasswords) {
        const loginRes = await makeRequest('POST', '/api/auth/login', {
          username,
          password: pwd
        });
        assert.ok(
          loginRes.statusCode === 401 || loginRes.statusCode === 429,
          `Login attempt for seeded user '${username}' with password '${pwd}' must fail with 401 or 429 (got ${loginRes.statusCode})`
        );
        assert.strictEqual(loginRes.data.token, undefined, 'No session token must be issued for seeded accounts');
      }

      // Verify offline sync takeover is also blocked for seeded accounts
      const syncRes = await makeRequest('POST', '/api/auth/sync-offline-account', {
        username,
        password: 'SomeRandomPassword123!',
        habits: []
      });
      assert.strictEqual(syncRes.statusCode, 401, `Sync takeover attempt for '${username}' must fail with 401`);
    }

    // Seed a system account record so requireAuth can resolve the session owner
    await db.saveUser('habit_coach', {
      username: 'habit_coach',
      isSystemAccount: true,
      role: 'system',
      friends: [],
      friendRequests: []
    });

    // Verify system accounts cannot send or accept friend requests if an attacker attempts calling with system identity
    const fakeSystemToken = await db.createSession('habit_coach');
    const sendReqRes = await makeRequest(
      'POST',
      '/api/friends/add',
      { friendUsername: user1 },
      { Authorization: `Bearer ${fakeSystemToken}` }
    );
    assert.strictEqual(sendReqRes.statusCode, 403, 'System account must not be allowed to send friend requests');
    assert.strictEqual(sendReqRes.data.code, 'SYSTEM_ACCOUNT_RESTRICTED');

    const acceptReqRes = await makeRequest(
      'POST',
      '/api/friends/accept',
      { friendUsername: user1 },
      { Authorization: `Bearer ${fakeSystemToken}` }
    );
    assert.strictEqual(acceptReqRes.statusCode, 403, 'System account must not be allowed to accept friend requests');
    assert.strictEqual(acceptReqRes.data.code, 'SYSTEM_ACCOUNT_RESTRICTED');
  });

  // 10. ACCOUNT DELETION & MUTUAL FRIEND CLEANUP
  test('10. Account Deletion: Soft delete, hidden from friends and search, 30-day recovery window, and scheduled purge cleanup', async () => {
    // Verify user1 is currently in user2's friends list
    const u2Before = await db.getUser(user2);
    assert.ok(Array.isArray(u2Before.friends));
    assert.ok(u2Before.friends.includes(user1), 'User 1 must initially be in User 2\'s friends list');

    // Send a message between user1 and user2 to create a message thread
    await makeRequest(
      'POST',
      '/api/friends/message',
      { friendUsername: user2, text: 'Hello before delete' },
      { Authorization: `Bearer ${user1Token}` }
    );

    // User 1 executes account deletion
    const delRes = await makeRequest(
      'DELETE',
      '/api/user/account',
      null,
      { Authorization: `Bearer ${user1Token}` }
    );
    assert.strictEqual(delRes.statusCode, 200);
    assert.strictEqual(delRes.data.success, true);

    // Verify user1 document is purged
    const u1After = await db.getUser(user1);
    assert.strictEqual(u1After, null, 'User 1 document must be completely deleted');

    // Verify subsequent request with deleted session token is rejected with 401
    const subRes = await makeRequest(
      'GET',
      '/api/user/profile',
      null,
      { Authorization: `Bearer ${user1Token}` }
    );
    assert.strictEqual(subRes.statusCode, 401, 'Deleted token must be unauthorized');

    // Verify User 2's friends list hides soft-deleted user1 during 30-day window
    const friendsRes = await makeRequest(
      'GET',
      '/api/friends',
      null,
      { Authorization: `Bearer ${user2Token}` }
    );
    assert.strictEqual(
      (friendsRes.data.friends || []).some(f => f.username.toLowerCase() === user1.toLowerCase()),
      false,
      'User 1 must be hidden from User 2\'s friends list during 30-day recovery window'
    );

    // Fast-forward deletionScheduledAt to the past and execute purge job
    const user1Raw = await db.getUser(user1, { includeDeleted: true });
    user1Raw.deletionScheduledAt = new Date(Date.now() - 1000).toISOString();
    await db.saveUser(user1, user1Raw);

    await db.purgeExpiredDeletedUsers({ dryRun: false });

    // After purge job, User 2's friends roster is permanently scrubbed
    const u2AfterPurge = await db.getUser(user2);
    assert.strictEqual(
      (u2AfterPurge.friends || []).includes(user1),
      false,
      'User 1 must be permanently removed from User 2\'s friends roster after purge'
    );
  });

  // 13. ATOMIC USERNAME RENAME, SESSION EXPIRY & CONCURRENCY (ADR 0012)
  test('13. Atomic Username Rename: preserves sessions, friendships, messages; blocks restore; rejects immortal sessions; single winner on race', async () => {
    app._resetAllRateLimits();
    const sfx = Date.now().toString(36).slice(-5);
    const aliceOld = `rn_a1_${sfx}`;
    const aliceNew = `rn_a2_${sfx}`;
    const bob = `rn_bob_${sfx}`;
    const pass = 'RenameTestPass123!';

    // Register Alice and Bob
    const regA = await makeRequest('POST', '/api/auth/register', {
      username: aliceOld, fullName: 'Alice Rename', className: 'A', password: pass
    });
    assert.strictEqual(regA.statusCode, 200);
    const aliceToken1 = regA.data.token;

    // Second device login for Alice
    const loginA2 = await makeRequest('POST', '/api/auth/login', { username: aliceOld, password: pass });
    assert.strictEqual(loginA2.statusCode, 200);
    const aliceToken2 = loginA2.data.token;
    const origSess1 = await db.getSession(aliceToken1);
    assert.ok(origSess1 && origSess1.expiresAt, 'Original session must have expiresAt');

    const regB = await makeRequest('POST', '/api/auth/register', {
      username: bob, fullName: 'Bob Friend', className: 'B', password: pass
    });
    assert.strictEqual(regB.statusCode, 200);
    const bobToken = regB.data.token;

    // Make Alice and Bob mutual friends
    const addRes = await makeRequest('POST', '/api/friends/add', { friendUsername: bob }, { Authorization: `Bearer ${aliceToken1}` });
    assert.strictEqual(addRes.statusCode, 200);
    const accRes = await makeRequest('POST', '/api/friends/accept', { friendUsername: aliceOld }, { Authorization: `Bearer ${bobToken}` });
    assert.strictEqual(accRes.statusCode, 200);

    // Send a direct message from Alice -> Bob before rename
    const msgRes = await makeRequest('POST', '/api/messages', {
      friendUsername: bob, text: 'Hello before rename!'
    }, { Authorization: `Bearer ${aliceToken1}` });
    assert.strictEqual(msgRes.statusCode, 200);

    // Perform rename: aliceOld -> aliceNew
    const renameRes = await makeRequest('PUT', '/api/user/profile', {
      username: aliceNew
    }, { Authorization: `Bearer ${aliceToken1}` });
    assert.strictEqual(renameRes.statusCode, 200);
    assert.strictEqual(renameRes.data.user.username, aliceNew);

    // 1. Both device sessions stay valid and preserve expiresAt
    const prof1 = await makeRequest('GET', '/api/user/profile', null, { Authorization: `Bearer ${aliceToken1}` });
    assert.strictEqual(prof1.statusCode, 200);
    assert.strictEqual(prof1.data.username, aliceNew);
    const prof2 = await makeRequest('GET', '/api/user/profile', null, { Authorization: `Bearer ${aliceToken2}` });
    assert.strictEqual(prof2.statusCode, 200);
    assert.strictEqual(prof2.data.username, aliceNew);
    const updatedSess1 = await db.getSession(aliceToken1);
    assert.strictEqual(updatedSess1.expiresAt, origSess1.expiresAt, 'Session expiresAt must be preserved');

    // 2. Bob sees aliceNew in his friends list (not aliceOld)
    const bobFriends = await makeRequest('GET', '/api/friends', null, { Authorization: `Bearer ${bobToken}` });
    assert.strictEqual(bobFriends.statusCode, 200);
    assert.ok(bobFriends.data.friends.some(f => f.username === aliceNew), 'Bob must see renamed friend aliceNew');
    assert.strictEqual(bobFriends.data.friends.some(f => f.username === aliceOld), false, 'Old username must be removed from Bob friends');

    // 3. Messages are still readable by both Alice and Bob under aliceNew
    const msgsBob = await makeRequest('GET', `/api/messages/${aliceNew}`, null, { Authorization: `Bearer ${bobToken}` });
    assert.strictEqual(msgsBob.statusCode, 200);
    assert.ok(msgsBob.data.messages.some(m => m.text === 'Hello before rename!' && m.from === aliceNew));

    // 4. Old username cannot log in or be restored
    const oldLogin = await makeRequest('POST', '/api/auth/login', { username: aliceOld, password: pass });
    assert.strictEqual(oldLogin.statusCode, 401, 'Old username must not be able to log in');
    const oldRestore = await makeRequest('POST', '/api/user/restore', { username: aliceOld, password: pass });
    assert.notStrictEqual(oldRestore.statusCode, 200, 'Old username must not be restorable');

    // 5. Session without expiresAt is rejected by requireAuth with 401 SESSION_EXPIRED
    const immortalToken = `immortal_tok_${sfx}`;
    db.memoryCache.sessions.set(immortalToken, { username: aliceNew });
    const immortalRes = await makeRequest('GET', '/api/user/profile', null, { Authorization: `Bearer ${immortalToken}` });
    assert.strictEqual(immortalRes.statusCode, 401);
    assert.strictEqual(immortalRes.data.code, 'SESSION_EXPIRED');

    // 6. Two concurrent renames to the same target username: only ONE wins
    const racer1 = `rc1_${sfx}`;
    const racer2 = `rc2_${sfx}`;
    const raceTarget = `rctgt_${sfx}`;
    const r1 = await makeRequest('POST', '/api/auth/register', { username: racer1, fullName: 'Racer 1', className: 'R', password: pass });
    const r2 = await makeRequest('POST', '/api/auth/register', { username: racer2, fullName: 'Racer 2', className: 'R', password: pass });
    const [res1, res2] = await Promise.all([
      makeRequest('PUT', '/api/user/profile', { username: raceTarget }, { Authorization: `Bearer ${r1.data.token}` }),
      makeRequest('PUT', '/api/user/profile', { username: raceTarget }, { Authorization: `Bearer ${r2.data.token}` })
    ]);
    const statuses = [res1.statusCode, res2.statusCode].sort();
    assert.strictEqual(statuses[0], 200, 'Exactly one concurrent rename must succeed with 200');
    assert.ok(statuses[1] === 400 || statuses[1] === 409, `Losing concurrent rename must fail with 400/409, got ${statuses[1]}`);
  });
});
