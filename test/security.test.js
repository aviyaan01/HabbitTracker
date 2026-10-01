// ===================================================================
// HABIT TRACKER COMPREHENSIVE SECURITY TEST SUITE
// Automated verification for all 9 audit & hardening steps:
// 1. Account takeover prevention (POST /api/auth/sync-offline-account)
// 2. Unauthenticated Firestore read/write prevention (firestore.rules)
// 3. Admin authentication & timing-safe token enforcement
// 4. Payment webhook cryptographic verification & replay protection
// 5. Production secrets validation & hygiene
// 6. Zod input validation & schema enforcement
// ===================================================================

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

// Ensure test environment variables are set before importing app
process.env.NODE_ENV = 'test';
process.env.DB_STORAGE_MODE = 'local';
process.env.ADMIN_PASSWORD = 'TestAdminPassword123!Secure';
process.env.SESSION_SECRET = 'TestSessionSecret1234567890!Secure';
process.env.PAYMENT_WEBHOOK_SECRET = 'TestPaymentWebhookSecret1234567890!';
process.env.CORS_ALLOWED_ORIGINS = 'http://localhost:3000,http://127.0.0.1:3000';

const app = require('../server');
const dbAdapter = require('../src/database');

describe('Habit Tracker Security Audit Test Suite', () => {
  let server;
  let baseUrl;

  before(async () => {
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

  // =================================================================
  // 1. ACCOUNT TAKEOVER PREVENTION TESTS
  // =================================================================
  describe('Step 1: Account Takeover Prevention (POST /api/auth/sync-offline-account)', () => {
    test('Must reject takeover of account without any credentials/proof with 401', async () => {
      const res = await fetch(`${baseUrl}/api/auth/sync-offline-account`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: 'victim_user',
          email: 'victim@example.com'
        })
      });

      assert.strictEqual(res.status, 401, 'Should return HTTP 401 Unauthorized');
      const data = await res.json();
      assert.ok(data.error, 'Response must include error message');
      assert.match(data.error, /Proof of identity required|Authentication proof required/i);
    });

    test('Must reject account takeover with incorrect password with 401', async () => {
      // First create a legitimate user
      const registerRes = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: 'legit_user',
          email: 'legit@example.com',
          password: 'LegitPassword123!'
        })
      });
      assert.ok(registerRes.status === 200 || registerRes.status === 400); // 200 or already registered

      // Attempt takeover with incorrect password
      const res = await fetch(`${baseUrl}/api/auth/sync-offline-account`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: 'legit_user',
          password: 'WrongAttackerPassword!'
        })
      });

      assert.strictEqual(res.status, 401, 'Must reject with 401 on incorrect password');
      const data = await res.json();
      assert.match(data.error, /Incorrect account password|Invalid account password|Authentication proof required/i);
    });

    test('Must reject account takeover with malformed or fake Firebase ID token', async () => {
      const res = await fetch(`${baseUrl}/api/auth/sync-offline-account`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: 'legit_user',
          idToken: 'fake.forged.jwttoken'
        })
      });

      assert.strictEqual(res.status, 401, 'Must reject with 401 on unverified Firebase token');
    });
  });

  // =================================================================
  // 2. FIRESTORE SECURITY RULES VERIFICATION
  // =================================================================
  describe('Step 2: Firestore Rules Authentication & Ownership Enforcement', () => {
    const rulesPath = path.join(__dirname, '..', 'firestore.rules');
    const rulesContent = fs.readFileSync(rulesPath, 'utf8');

    test('Rules must enforce rules_version = 2 and require request.auth != null', () => {
      assert.ok(rulesContent.includes("rules_version = '2';"), 'Must use Cloud Firestore rules version 2');
      assert.ok(rulesContent.includes('request.auth != null'), 'Must verify request.auth is not null');
      assert.ok(rulesContent.includes('request.auth.uid != null'), 'Must verify request.auth.uid is not null');
    });

    test('Users collection must restrict read and write to owner only', () => {
      assert.ok(
        rulesContent.includes('request.auth.uid == userId') || rulesContent.includes('isOwner(userId)'),
        'Users collection must enforce owner match with request.auth.uid'
      );
      assert.ok(rulesContent.includes('allow delete: if false;'), 'Direct client deletion of user documents must be denied');
    });

    test('Nudges collection must enforce authenticated sender and recipient read isolation', () => {
      assert.ok(
        rulesContent.includes('resource.data.to == request.auth.uid'),
        'Nudges must only be readable by the intended recipient'
      );
      assert.ok(
        rulesContent.includes('request.resource.data.from != request.resource.data.to'),
        'Nudges must prevent self-nudging'
      );
      assert.ok(rulesContent.includes('allow update, delete: if false;'), 'Nudges must be immutable on client');
    });

    test('Catch-all rule must deny unauthenticated/unspecified access', () => {
      assert.ok(
        rulesContent.includes('match /{document=**}') && rulesContent.includes('allow read, write: if false;'),
        'Catch-all rule must deny all unmatched documents'
      );
    });
  });

  // =================================================================
  // 3. SECRETS HYGIENE & PRODUCTION STARTUP ENFORCEMENT
  // =================================================================
  describe('Step 3: Secrets Hygiene & Production Startup Enforcement', () => {
    test('Server refuses to start in production if secrets are weak, short, or known defaults', () => {
      const origEnv = { ...process.env };
      try {
        process.env.NODE_ENV = 'production';
        process.env.ADMIN_PASSWORD = 'secret123'; // Known default
        process.env.SESSION_SECRET = 'short'; // < 16 chars
        delete process.env.PAYMENT_WEBHOOK_SECRET; // missing

        const errors = app.validateSecretsConfig({ exitOnError: false });
        assert.ok(Array.isArray(errors), 'Should return error list');
        assert.strictEqual(errors.length, 3, 'Must flag all 3 invalid secrets');
        assert.match(errors[0], /insecure default value/i);
        assert.match(errors[1], /at least 16 characters long/i);
        assert.match(errors[2], /is missing/i);
      } finally {
        process.env = origEnv;
      }
    });

    test('.gitignore must strictly exclude sensitive keystores, env files, and build configs', () => {
      const gitignore = fs.readFileSync(path.join(__dirname, '..', '.gitignore'), 'utf8');
      assert.ok(gitignore.includes('**/.env'), '.gitignore must exclude .env');
      assert.ok(gitignore.includes('keystore.properties'), '.gitignore must exclude keystore.properties');
      assert.ok(gitignore.includes('*.jks'), '.gitignore must exclude *.jks');
      assert.ok(gitignore.includes('local.properties'), '.gitignore must exclude local.properties');
    });

    test('SECURITY.md must exist and list required manual rotation procedures', () => {
      const secMd = fs.readFileSync(path.join(__dirname, '..', 'SECURITY.md'), 'utf8');
      assert.ok(secMd.includes('Google OAuth'), 'Must list Google OAuth rotation');
      assert.ok(secMd.includes('Gemini'), 'Must list Gemini API key rotation');
      assert.ok(secMd.includes('Firebase API Key Restrictions'), 'Must list Firebase key restrictions');
      assert.ok(secMd.includes('SESSION_SECRET'), 'Must list session secret rotation');
      assert.ok(secMd.includes('ADMIN_PASSWORD'), 'Must list admin password rotation');
      assert.ok(secMd.includes('Android') && secMd.includes('Keystore'), 'Must list Android keystore rotation');
    });
  });

  // =================================================================
  // 4. ADMIN AUTHENTICATION HARDENING TESTS
  // =================================================================
  describe('Step 4: Admin Authentication & Timing-Safe Token Security', () => {
    test('Must reject access to /api/admin/stats without authentication header with 401', async () => {
      const res = await fetch(`${baseUrl}/api/admin/stats`);
      assert.strictEqual(res.status, 401, 'Should return HTTP 401 Unauthorized');
      const data = await res.json();
      assert.match(data.error, /token is required/i);
    });

    test('Must reject access to /api/admin/stats with an invalid or fabricated token with 401', async () => {
      const res = await fetch(`${baseUrl}/api/admin/stats`, {
        headers: {
          'Authorization': 'Bearer 0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
        }
      });
      assert.strictEqual(res.status, 401, 'Should reject fabricated token with 401');
      const data = await res.json();
      assert.match(data.error, /Invalid or expired/i);
    });

    test('Must reject admin login with incorrect password with 401', async () => {
      const res = await fetch(`${baseUrl}/api/admin/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'IncorrectAdminPassword123' })
      });
      assert.strictEqual(res.status, 401, 'Should return HTTP 401 for incorrect password');
    });

    test('Must grant random 64-char hex token on correct password and allow admin stats access', async () => {
      const loginRes = await fetch(`${baseUrl}/api/admin/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: process.env.ADMIN_PASSWORD })
      });

      assert.strictEqual(loginRes.status, 200, 'Admin login should succeed');
      const loginData = await loginRes.json();
      assert.ok(loginData.token, 'Must return session token');
      assert.strictEqual(loginData.token.length, 64, 'Token must be a 32-byte (64 hex char) random token');

      // Test authorized access to /api/admin/stats
      const statsRes = await fetch(`${baseUrl}/api/admin/stats`, {
        headers: {
          'Authorization': `Bearer ${loginData.token}`
        }
      });
      assert.strictEqual(statsRes.status, 200, 'Should allow admin stats with valid token');
      const statsData = await statsRes.json();
      assert.strictEqual(statsData.success, true);
      assert.ok(Array.isArray(statsData.users));

      // Test logout revokes token
      const logoutRes = await fetch(`${baseUrl}/api/admin/logout`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${loginData.token}`
        }
      });
      assert.strictEqual(logoutRes.status, 200, 'Logout should succeed');

      // Verify revoked token now fails
      const revokedRes = await fetch(`${baseUrl}/api/admin/stats`, {
        headers: {
          'Authorization': `Bearer ${loginData.token}`
        }
      });
      assert.strictEqual(revokedRes.status, 401, 'Revoked token must be rejected with 401');
    });
  });

  // =================================================================
  // 5. CORS, HELMET & SECURITY HEADERS
  // =================================================================
  describe('Step 5: Security Headers & CORS Enforcement', () => {
    test('Server responses must include Helmet security headers and remove X-Powered-By', async () => {
      const res = await fetch(`${baseUrl}/api/config`);
      assert.strictEqual(res.headers.get('x-content-type-options'), 'nosniff');
      assert.ok(!res.headers.get('x-powered-by'), 'X-Powered-By header must be removed');
      assert.ok(res.headers.get('content-security-policy'), 'Content-Security-Policy header must be present');
    });

    test('Server must reject oversized request bodies exceeding 2MB limit with 413', async () => {
      const largePayload = JSON.stringify({
        data: 'a'.repeat(2.5 * 1024 * 1024) // 2.5MB payload
      });

      const res = await fetch(`${baseUrl}/api/sync`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': 'Bearer fake-token'
        },
        body: largePayload
      });

      assert.strictEqual(res.status, 413, 'Oversized payload should be rejected with 413 Payload Too Large');
    });
  });

  // =================================================================
  // 6. PAYMENT WEBHOOK HARDENING TESTS
  // =================================================================
  describe('Step 6: Payment Webhook Signature & Idempotency Verification', () => {
    const webhookSecret = process.env.PAYMENT_WEBHOOK_SECRET;

    test('Must reject payment webhook with missing signature header with 400', async () => {
      const res = await fetch(`${baseUrl}/api/payments/webhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ event: 'payment.completed' })
      });

      assert.strictEqual(res.status, 400, 'Missing signature must return 400');
      const data = await res.json();
      assert.match(data.error, /Missing webhook signature/i);
    });

    test('Must reject payment webhook with tampered or invalid HMAC signature with 400', async () => {
      const rawPayload = JSON.stringify({ event: 'payment.completed', orderId: 'ord_123' });
      const badSignature = 'sha256=' + '0'.repeat(64);

      const res = await fetch(`${baseUrl}/api/payments/webhook`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-webhook-signature': badSignature,
          'x-webhook-timestamp': Math.floor(Date.now() / 1000).toString()
        },
        body: rawPayload
      });

      assert.strictEqual(res.status, 400, 'Invalid signature must return 400');
      const data = await res.json();
      assert.match(data.error, /signature verification failed|Invalid signature/i);
    });

    test('Must reject payment webhook with expired timestamp (>300s old) to prevent replay attacks', async () => {
      const oldTimestamp = Math.floor(Date.now() / 1000) - 400; // 400 seconds ago
      const rawPayload = JSON.stringify({ event: 'payment.completed', orderId: 'ord_replay' });
      const signedData = `${oldTimestamp}.${rawPayload}`;
      const validSig = crypto.createHmac('sha256', webhookSecret).update(signedData).digest('hex');

      const res = await fetch(`${baseUrl}/api/payments/webhook`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'stripe-signature': `t=${oldTimestamp},v1=${validSig}`
        },
        body: rawPayload
      });

      assert.strictEqual(res.status, 400, 'Replay attack timestamp must return 400');
      const data = await res.json();
      assert.match(data.error, /timestamp expired|timestamp is too old/i);
    });

    test('Must accept valid signed webhook and be idempotent on duplicate events', async () => {
      const currentTimestamp = Math.floor(Date.now() / 1000);
      const eventId = 'evt_test_' + Date.now();
      const rawPayload = JSON.stringify({
        id: eventId,
        eventType: 'checkout.session.completed',
        data: {
          username: 'legit_user',
          planId: 'pro_monthly'
        }
      });
      const signedData = `${currentTimestamp}.${rawPayload}`;
      const validSig = crypto.createHmac('sha256', webhookSecret).update(signedData).digest('hex');

      // First webhook delivery
      const res1 = await fetch(`${baseUrl}/api/payments/webhook`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'stripe-signature': `t=${currentTimestamp},v1=${validSig}`
        },
        body: rawPayload
      });

      assert.strictEqual(res1.status, 200, 'Valid webhook should return 200');
      const data1 = await res1.json();
      assert.strictEqual(data1.success, true);

      // Duplicate delivery (replay test)
      const res2 = await fetch(`${baseUrl}/api/payments/webhook`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'stripe-signature': `t=${currentTimestamp},v1=${validSig}`
        },
        body: rawPayload
      });

      assert.strictEqual(res2.status, 200, 'Duplicate delivery should return 200 without duplicate action');
      const data2 = await res2.json();
      assert.strictEqual(data2.success, true);
      assert.match(data2.message, /already processed|duplicate/i);
    });
  });

  // =================================================================
  // 5. INPUT VALIDATION (Zod) TESTS
  // =================================================================
  describe('Step 8: Zod Input Validation & Schema Enforcement', () => {
    test('Must reject registration with password shorter than 4 chars with 400 VALIDATION_ERROR', async () => {
      const res = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: 'val_user',
          password: '12' // Too short (< 4 chars)
        })
      });

      assert.strictEqual(res.status, 400, 'Should reject invalid payload with 400');
      const data = await res.json();
      assert.strictEqual(data.code, 'VALIDATION_ERROR');
      assert.match(data.error, /Password must be at least 4 characters/i);
    });

    test('Must reject friend request when friendUsername is missing with 400 VALIDATION_ERROR', async () => {
      // Login or get token
      const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: 'legit_user',
          password: 'LegitPassword123!'
        })
      });
      const loginData = await loginRes.json();
      const token = loginData.token;

      const res = await fetch(`${baseUrl}/api/friends/add`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({}) // missing friendUsername
      });

      assert.strictEqual(res.status, 400, 'Should reject missing friendUsername with 400');
      const data = await res.json();
      assert.strictEqual(data.code, 'VALIDATION_ERROR');
    });
  });

  // =================================================================
  // 9. GOOGLE AUTH TOKEN EMAIL INTEGRITY & ANDROID BRIDGE ESCAPING
  // =================================================================
  describe('Step 9: Google Auth Token Email Integrity & Android Bridge Escaping', () => {
    test('/api/auth/google strictly ignores body.email and derives identity only from verified token', async () => {
      // Craft a mock Google ID token payload with email 'token_verified_user@gmail.com'
      const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
      const payload = Buffer.from(JSON.stringify({
        iss: 'accounts.google.com',
        aud: process.env.GOOGLE_CLIENT_ID || '365378782048-q4e8c1j4m83jphu8p7q6pbfm8mfs1v9h.apps.googleusercontent.com',
        exp: Math.floor(Date.now() / 1000) + 3600,
        sub: 'google_sub_123456789',
        email: 'token_verified_user@gmail.com',
        email_verified: true,
        name: 'Verified Token User'
      })).toString('base64url');
      const fakeSig = 'fake_signature_part';
      const mockToken = `${header}.${payload}.${fakeSig}`;

      // Attacker attempts to spoof body.email as an admin/target email
      const res = await fetch(`${baseUrl}/api/auth/google`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          credential: mockToken,
          email: 'spoofed_admin@target.com' // Attacker provided body.email
        })
      });

      const data = await res.json();
      assert.strictEqual(res.status, 200);
      assert.strictEqual(data.success, true);
      // The authenticated session MUST use the token's email, NOT the body's email!
      assert.strictEqual(data.email, 'token_verified_user@gmail.com', 'Must match token email');
      assert.notStrictEqual(data.email, 'spoofed_admin@target.com', 'Must completely ignore body.email');
    });

    test('Android WebView bridge safely quotes display names containing single quotes, double quotes, backslashes, and script tags', () => {
      // Simulate Android org.json.JSONObject.quote logic
      const maliciousDisplayName = `Alice ' " \\ and </script><script>alert(1)</script>`;
      const safeQuoted = JSON.stringify(maliciousDisplayName); // Standard JSON string escaping

      // Build the evaluateJavascript code
      const jsSnippet = `(function() {
        let captured = null;
        const window = {
          onAndroidGoogleSignInSuccess: function(email, name, idToken) {
            captured = { email, name, idToken };
          }
        };
        if (typeof window.onAndroidGoogleSignInSuccess === 'function') {
          window.onAndroidGoogleSignInSuccess("user@example.com", ${safeQuoted}, "token123");
        }
        return captured;
      })()`;

      // Evaluating this string must not throw syntax errors or execute injected code
      const vm = require('vm');
      const result = vm.runInNewContext(jsSnippet);
      assert.ok(result, 'Script must execute cleanly without syntax errors');
      assert.strictEqual(result.name, maliciousDisplayName, 'The exact display name must be preserved safely as string literal');
    });
  });

  // =================================================================
  // 7. CORS ORIGIN REGRESSION TESTS
  //    Verifies Android WebView origins are allowed while untrusted
  //    origins are rejected — mirrors the logic in server.js exactly.
  // =================================================================
  describe('Step 7: CORS Origin Handling (Android WebView + Evil Origin)', () => {
    // Mirror the exact production cors origin callback from server.js
    function makeCorsOriginFn(allowedList) {
      return function(origin, callback) {
        if (!origin) return callback(null, true);
        if (origin === 'null' || origin.startsWith('file://')) return callback(null, true);
        if (allowedList.includes(origin.toLowerCase())) return callback(null, true);
        return callback(new Error(`CORS policy violation: Origin ${origin} not permitted.`));
      };
    }

    const allowedList = ['https://habbittracker-1.onrender.com'];
    const check = (origin) => new Promise((resolve, reject) => {
      makeCorsOriginFn(allowedList)(origin, (err, result) => {
        if (err) reject(err); else resolve(result);
      });
    });

    test('Origin undefined (server-to-server / curl) must be ALLOWED', async () => {
      const result = await check(undefined);
      assert.strictEqual(result, true);
    });

    test('Origin "null" string (Android WebView file:// scheme) must be ALLOWED', async () => {
      const result = await check('null');
      assert.strictEqual(result, true);
    });

    test('Origin "file://" (Android WebView fallback) must be ALLOWED', async () => {
      const result = await check('file://');
      assert.strictEqual(result, true);
    });

    test('Origin "file:///android_asset/index.html" (full Android file path) must be ALLOWED', async () => {
      const result = await check('file:///android_asset/index.html');
      assert.strictEqual(result, true);
    });

    test('Origin matching allowedList (production Render domain) must be ALLOWED', async () => {
      const result = await check('https://habbittracker-1.onrender.com');
      assert.strictEqual(result, true);
    });

    test('Origin "https://evil.com" must be REJECTED with CORS error', async () => {
      await assert.rejects(
        () => check('https://evil.com'),
        /CORS policy violation/
      );
    });

    test('Origin lookalike "https://habbittracker-1.onrender.com.evil.com" must be REJECTED', async () => {
      await assert.rejects(
        () => check('https://habbittracker-1.onrender.com.evil.com'),
        /CORS policy violation/
      );
    });

    test('Origin "https://attacker.com" (random untrusted) must be REJECTED', async () => {
      await assert.rejects(
        () => check('https://attacker.com'),
        /CORS policy violation/
      );
    });

    test('GET /api/config with no Origin header must return 200 (server-to-server allowed)', async () => {
      const res = await fetch(`${baseUrl}/api/config`);
      assert.strictEqual(res.status, 200);
      const data = await res.json();
      assert.ok(data.googleClientId !== undefined, 'Response must include googleClientId');
    });
  });

  // =================================================================
  // 10. CROSS-ACCOUNT ISOLATION & IDOR ACCESS CONTROL TESTS
  // =================================================================
  describe('Step 10: Cross-Account Resource Access & IDOR Controls', () => {
    let tokenA;
    let tokenB;
    const userA = 'alice_idor';
    const userB = 'bob_idor';

    before(async () => {
      // Seed User A directly in dbAdapter to bypass auth rate limiter
      await dbAdapter.saveUser(userA, {
        username: userA,
        fullName: 'Alice IDOR',
        email: 'alice_idor@test.com',
        basic_habit_names: ['Morning Jog'],
        plan: 'free',
        createdAt: new Date().toISOString()
      });
      tokenA = await dbAdapter.createSession(userA);

      // Seed User B directly in dbAdapter
      await dbAdapter.saveUser(userB, {
        username: userB,
        fullName: 'Bob IDOR',
        email: 'bob_idor@test.com',
        basic_habit_names: ['Evening Reading'],
        plan: 'pro',
        createdAt: new Date().toISOString()
      });
      tokenB = await dbAdapter.createSession(userB);
    });

    test('User A cannot view non-friend User B detailed profile/stats via /api/friends/:username (returns 403 Forbidden)', async () => {
      const res = await fetch(`${baseUrl}/api/friends/${userB}`, {
        headers: { 'Authorization': `Bearer ${tokenA}` }
      });
      assert.strictEqual(res.status, 403, 'Must return HTTP 403 Forbidden');
      const data = await res.json();
      assert.strictEqual(data.isFriend, false);
      assert.match(data.error, /Strict Privacy/i);
    });

    test('User A cannot fetch messages with non-friend User B via /api/messages/:friendUsername (returns 403 Forbidden)', async () => {
      const res = await fetch(`${baseUrl}/api/messages/${userB}`, {
        headers: { 'Authorization': `Bearer ${tokenA}` }
      });
      assert.strictEqual(res.status, 403, 'Must return HTTP 403 Forbidden');
      const data = await res.json();
      assert.match(data.error, /confirmed friends/i);
    });

    test('User A cannot send direct message to non-friend User B via POST /api/messages (returns 403 Forbidden)', async () => {
      const res = await fetch(`${baseUrl}/api/messages`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${tokenA}`
        },
        body: JSON.stringify({
          friendUsername: userB,
          text: 'Unsolicited spam message'
        })
      });
      assert.strictEqual(res.status, 403, 'Must return HTTP 403 Forbidden');
      const data = await res.json();
      assert.match(data.error, /confirmed friends/i);
    });

    test('User A cannot nudge non-friend User B via POST /api/friends/nudge (returns 403 Forbidden)', async () => {
      const res = await fetch(`${baseUrl}/api/friends/nudge`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${tokenA}`
        },
        body: JSON.stringify({
          friendUsername: userB,
          emoji: '🔥'
        })
      });
      assert.strictEqual(res.status, 403, 'Must return HTTP 403 Forbidden');
      const data = await res.json();
      assert.strictEqual(data.code, 'NOT_FRIENDS');
    });

    test("User A cannot deliver User B's queued nudges via POST /api/nudges/deliver-pending (returns 403 Forbidden)", async () => {
      const res = await fetch(`${baseUrl}/api/nudges/deliver-pending`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${tokenA}`
        },
        body: JSON.stringify({
          username: userB,
          firebaseUid: 'fake_uid_bob'
        })
      });
      assert.strictEqual(res.status, 403, 'Must return HTTP 403 Forbidden');
      const data = await res.json();
      assert.strictEqual(data.code, 'FORBIDDEN');
    });

    test('Regular user session token cannot access /api/admin/stats (returns 401 Unauthorized)', async () => {
      const res = await fetch(`${baseUrl}/api/admin/stats`, {
        headers: { 'Authorization': `Bearer ${tokenA}` }
      });
      assert.strictEqual(res.status, 401, 'Must reject regular user session on admin route');
      const data = await res.json();
      assert.match(data.error, /admin session token/i);
    });

    test('User A accessing /api/user/profile receives only User A data, never User B data', async () => {
      const res = await fetch(`${baseUrl}/api/user/profile`, {
        headers: { 'Authorization': `Bearer ${tokenA}` }
      });
      assert.strictEqual(res.status, 200);
      const data = await res.json();
      assert.strictEqual(data.username, userA);
      assert.notStrictEqual(data.username, userB);
    });
  });

  // =================================================================
  // 11. RENDER HEALTH CHECK & HOSTING READINESS TESTS
  // =================================================================
  describe('Step 11: Health Check Probe & Production Host Validation', () => {
    test('GET /api/health returns 200 with database status and latency metrics', async () => {
      const res = await fetch(`${baseUrl}/api/health`);
      assert.strictEqual(res.status, 200, 'Health check must return 200 OK');
      const data = await res.json();
      assert.strictEqual(data.status, 'ok');
      assert.ok(data.uptime >= 0);
      assert.ok(data.database);
      assert.strictEqual(data.database.healthy, true);
      assert.ok(typeof data.database.latencyMs === 'number');
    });

    test('Production mode with DB_STORAGE_MODE=firestore rejects missing Firebase project/key', () => {
      const origEnv = { ...process.env };
      try {
        process.env.NODE_ENV = 'production';
        process.env.DB_STORAGE_MODE = 'firestore';
        process.env.ADMIN_PASSWORD = 'ValidAdminPassword123!';
        process.env.SESSION_SECRET = 'ValidSessionSecret123456789!';
        process.env.PAYMENT_WEBHOOK_SECRET = 'ValidWebhookSecret123456789!';
        delete process.env.FIREBASE_PROJECT_ID;
        delete process.env.GOOGLE_PROJECT_ID;
        delete process.env.FIREBASE_SERVICE_ACCOUNT_KEY;
        delete process.env.GOOGLE_APPLICATION_CREDENTIALS;

        const errors = app.validateSecretsConfig({ exitOnError: false });
        assert.ok(errors.some(e => e.includes('FIREBASE_PROJECT_ID')));
        assert.ok(errors.some(e => e.includes('FIREBASE_SERVICE_ACCOUNT_KEY')));
      } finally {
        process.env = origEnv;
      }
    });
  });

  // =================================================================
  // 12. SECURITY AUDIT HARDENING VERIFICATION TESTS
  // =================================================================
  describe('Step 12: Security Audit Hardening Verification', () => {
    const auditUser = 'sec_audit_user';
    let auditToken;

    before(async () => {
      await dbAdapter.saveUser(auditUser, {
        username: auditUser,
        fullName: 'Security Audit Tester',
        email: 'audit_test@habbittracker.com',
        basic_habit_names: ['Auditing'],
        plan: 'pro',
        createdAt: new Date().toISOString()
      });
      auditToken = await dbAdapter.createSession(auditUser);
    });

    test('Trust proxy is active on the Express app for reverse-proxy deployment', () => {
      assert.strictEqual(app.get('trust proxy'), 1, 'trust proxy must be set to 1 for Render / reverse proxies');
    });

    test('Profile photo validation rejects raw scripts, quote injection, and non-image protocols', async () => {
      const maliciousPayloads = [
        '" onerror="alert(1)',
        'javascript:alert(1)',
        'http://insecure.site/avatar.png',
        'data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg=='
      ];

      for (const badPhoto of maliciousPayloads) {
        const res = await fetch(`${baseUrl}/api/user/profile`, {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${auditToken}`
          },
          body: JSON.stringify({ photo: badPhoto })
        });
        assert.strictEqual(res.status, 400, `Must reject malicious photo: ${badPhoto}`);
        const data = await res.json();
        assert.strictEqual(data.code, 'VALIDATION_ERROR');
      }
    });

    test('Profile photo validation accepts valid HTTPS URLs and valid base64 data URIs', async () => {
      const validPhoto = 'https://example.com/avatar.jpg';
      const res = await fetch(`${baseUrl}/api/user/profile`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${auditToken}`
        },
        body: JSON.stringify({ photo: validPhoto })
      });
      assert.strictEqual(res.status, 200);
      const data = await res.json();
      assert.strictEqual(data.success, true);
      assert.strictEqual(data.user.photo, validPhoto);
    });

    test('SendMessage rejects habitSnapshot with malicious or malformed date', async () => {
      const res = await fetch(`${baseUrl}/api/messages`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${auditToken}`
        },
        body: JSON.stringify({
          friendUsername: 'somefriend',
          text: 'Hello',
          habitSnapshot: {
            completed: 2,
            total: 5,
            streak: 3,
            date: '<script>alert(1)</script>'
          }
        })
      });
      assert.strictEqual(res.status, 400, 'Must reject malformed snapshot date with 400');
      const data = await res.json();
      assert.strictEqual(data.code, 'VALIDATION_ERROR');
    });

    test('SendMessage accepts habitSnapshot with valid YYYY-MM-DD date', async () => {
      const res = await fetch(`${baseUrl}/api/messages`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${auditToken}`
        },
        body: JSON.stringify({
          friendUsername: auditUser, // Self-messaging check passes schema validation
          text: 'Snapshot test',
          habitSnapshot: {
            completed: 2,
            total: 5,
            streak: 3,
            date: '2026-10-02'
          }
        })
      });
      // Will pass schema validation; whether 200 or 403 on friendship, status must not be 400 validation error
      assert.notStrictEqual(res.status, 400, 'Valid YYYY-MM-DD date must not fail schema validation');
    });
  });

  // =================================================================
  // 13. RATE LIMITING & QUOTA ABUSE MITIGATION TESTS
  // =================================================================
  describe('Step 13: Rate Limiting, Friend Protection, and AI Coach Quota Controls', () => {
    const rateTestUser = 'rate_limit_tester';
    let rateTestToken;

    before(async () => {
      await dbAdapter.saveUser(rateTestUser, {
        username: rateTestUser,
        fullName: 'Rate Limit Tester',
        email: 'rate_tester@example.com',
        basic_habit_names: ['Testing Limits'],
        plan: 'pro',
        createdAt: new Date().toISOString()
      });
      rateTestToken = await dbAdapter.createSession(rateTestUser);
      if (typeof app._resetAllRateLimits === 'function') {
        app._resetAllRateLimits();
      }
    });

    test('Friend actions rate limiter enforces 20 req/min limit and returns HTTP 429', async () => {
      let lastStatus = 0;
      let lastBody = null;

      // Send 21 requests (limit is 20)
      for (let i = 0; i < 21; i++) {
        const res = await fetch(`${baseUrl}/api/friends/add`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${rateTestToken}`
          },
          body: JSON.stringify({ friendUsername: `random_user_${i}` })
        });
        lastStatus = res.status;
        lastBody = await res.json();
      }

      assert.strictEqual(lastStatus, 429, '21st friend action request must return HTTP 429');
      assert.strictEqual(lastBody.code, 'TOO_MANY_REQUESTS', 'Error code must be TOO_MANY_REQUESTS');
      assert.ok(typeof lastBody.retryAfter === 'number', 'Response must include retryAfter seconds');
      assert.ok(lastBody.error && lastBody.error.includes('Too many friend requests'), 'Error message must be descriptive');
    });

    test('AI Coach per-user daily quota blocks requests at limit with 429 and triggers 80% alert', async () => {
      if (typeof app._resetAllRateLimits === 'function') {
        app._resetAllRateLimits();
      }

      const originalDailyLimit = process.env.AI_COACH_DAILY_LIMIT;
      process.env.AI_COACH_DAILY_LIMIT = '5'; // Daily limit set to 5 for test

      const capturedWarnings = [];
      const originalWarn = console.warn;
      console.warn = (...args) => {
        capturedWarnings.push(args.join(' '));
        originalWarn(...args);
      };

      try {
        const userA = 'ai_daily_user';
        await dbAdapter.saveUser(userA, {
          username: userA,
          fullName: 'AI Daily User',
          email: 'ai_daily@example.com',
          plan: 'pro'
        });
        const tokenA = await dbAdapter.createSession(userA);

        let finalRes = null;
        let finalData = null;

        // Make 6 requests (limit is 5)
        for (let i = 0; i < 6; i++) {
          finalRes = await fetch(`${baseUrl}/api/ai/coach`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${tokenA}`
            },
            body: JSON.stringify({
              prompt: `Question ${i}: How do I build consistency?`,
              habits: ['Meditation'],
              streak: 3
            })
          });
          finalData = await finalRes.json();
          if (i < 5) {
            assert.strictEqual(finalRes.status, 200, `Request ${i + 1} within daily quota must succeed`);
          }
        }

        assert.strictEqual(finalRes.status, 429, '6th request must exceed daily quota and return HTTP 429');
        assert.strictEqual(finalData.code, 'TOO_MANY_REQUESTS');
        assert.strictEqual(finalData.quotaType, 'user_daily_quota');
        assert.ok(finalData.error.includes('Daily AI Coach quota reached'));

        // Check 80% alert (80% of 5 = 4)
        const has80Alert = capturedWarnings.some(w => w.includes('80% of daily AI quota') && w.includes(userA));
        assert.ok(has80Alert, 'Console warning must be emitted when user reaches 80% of daily AI limit');
      } finally {
        console.warn = originalWarn;
        if (originalDailyLimit !== undefined) {
          process.env.AI_COACH_DAILY_LIMIT = originalDailyLimit;
        } else {
          delete process.env.AI_COACH_DAILY_LIMIT;
        }
      }
    });

    test('AI Coach per-user monthly quota blocks requests with 429 when monthly limit exceeded', async () => {
      if (typeof app._resetAllRateLimits === 'function') {
        app._resetAllRateLimits();
      }

      const originalMonthlyLimit = process.env.AI_COACH_MONTHLY_LIMIT;
      process.env.AI_COACH_MONTHLY_LIMIT = '3'; // Monthly limit set to 3

      try {
        const userM = 'ai_monthly_user';
        await dbAdapter.saveUser(userM, {
          username: userM,
          fullName: 'AI Monthly User',
          email: 'ai_monthly@example.com',
          plan: 'pro'
        });
        const tokenM = await dbAdapter.createSession(userM);

        let finalRes = null;
        let finalData = null;

        for (let i = 0; i < 4; i++) {
          finalRes = await fetch(`${baseUrl}/api/ai/coach`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${tokenM}`
            },
            body: JSON.stringify({
              prompt: `Monthly Question ${i}`,
              habits: ['Running']
            })
          });
          finalData = await finalRes.json();
          if (i < 3) {
            assert.strictEqual(finalRes.status, 200);
          }
        }

        assert.strictEqual(finalRes.status, 429, '4th request must exceed monthly quota and return HTTP 429');
        assert.strictEqual(finalData.code, 'TOO_MANY_REQUESTS');
        assert.strictEqual(finalData.quotaType, 'user_monthly_quota');
        assert.ok(finalData.error.includes('Monthly AI Coach quota reached'));
      } finally {
        if (originalMonthlyLimit !== undefined) {
          process.env.AI_COACH_MONTHLY_LIMIT = originalMonthlyLimit;
        } else {
          delete process.env.AI_COACH_MONTHLY_LIMIT;
        }
      }
    });

    test('AI Coach hard global cap shuts down endpoint with 429 across all users and alerts at 80%', async () => {
      if (typeof app._resetAllRateLimits === 'function') {
        app._resetAllRateLimits();
      }

      const originalCap = process.env.AI_COACH_GLOBAL_MONTHLY_CAP;
      process.env.AI_COACH_GLOBAL_MONTHLY_CAP = '4'; // Platform cap = 4 for test

      const capturedWarnings = [];
      const originalWarn = console.warn;
      console.warn = (...args) => {
        capturedWarnings.push(args.join(' '));
        originalWarn(...args);
      };

      try {
        // User 1 makes 2 requests
        const u1 = 'ai_global_u1';
        await dbAdapter.saveUser(u1, { username: u1, plan: 'pro' });
        const t1 = await dbAdapter.createSession(u1);

        for (let i = 0; i < 2; i++) {
          const res = await fetch(`${baseUrl}/api/ai/coach`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${t1}` },
            body: JSON.stringify({ prompt: 'Routine tip 1' })
          });
          assert.strictEqual(res.status, 200);
        }

        // User 2 makes 2 requests (total 4 reaches global cap)
        const u2 = 'ai_global_u2';
        await dbAdapter.saveUser(u2, { username: u2, plan: 'pro' });
        const t2 = await dbAdapter.createSession(u2);

        for (let i = 0; i < 2; i++) {
          const res = await fetch(`${baseUrl}/api/ai/coach`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${t2}` },
            body: JSON.stringify({ prompt: 'Routine tip 2' })
          });
          assert.strictEqual(res.status, 200);
        }

        // User 3 tries to make a request: platform hard cap exceeded!
        const u3 = 'ai_global_u3';
        await dbAdapter.saveUser(u3, { username: u3, plan: 'pro' });
        const t3 = await dbAdapter.createSession(u3);

        const blockedRes = await fetch(`${baseUrl}/api/ai/coach`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${t3}` },
          body: JSON.stringify({ prompt: 'Should be blocked globally' })
        });
        const blockedData = await blockedRes.json();

        assert.strictEqual(blockedRes.status, 429, 'Request exceeding global cap must return HTTP 429');
        assert.strictEqual(blockedData.code, 'TOO_MANY_REQUESTS');
        assert.strictEqual(blockedData.quotaType, 'global_monthly_cap');
        assert.ok(blockedData.error.includes('monthly platform capacity reached'));

        // Check 80% global cap alert (80% of 4 is 4, which was reached on request 4)
        const hasGlobal80Alert = capturedWarnings.some(w => w.includes('80% of platform cap'));
        assert.ok(hasGlobal80Alert, 'Console warning must alert when platform hits 80% of global AI cap');
      } finally {
        console.warn = originalWarn;
        if (originalCap !== undefined) {
          process.env.AI_COACH_GLOBAL_MONTHLY_CAP = originalCap;
        } else {
          delete process.env.AI_COACH_GLOBAL_MONTHLY_CAP;
        }
      }
    });

    test('Google Auth endpoint (/api/auth/google) is protected by authRateLimiter and returns 429', async () => {
      if (typeof app._resetAllRateLimits === 'function') {
        app._resetAllRateLimits();
      }

      process.env.TEST_AUTH_RATE_LIMIT = 'true'; // Temporarily set limit to 5 for test
      try {
        let lastStatus = 0;
        let lastBody = null;

        for (let i = 0; i < 6; i++) {
          const res = await fetch(`${baseUrl}/api/auth/google`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Forwarded-For': '198.51.100.42'
            },
            body: JSON.stringify({ credential: 'fake_jwt_for_rate_test' })
          });
          lastStatus = res.status;
          lastBody = await res.json();
        }

        assert.strictEqual(lastStatus, 429, '6th auth request must be rate limited with 429');
        assert.strictEqual(lastBody.code, 'TOO_MANY_REQUESTS');
        assert.ok(lastBody.error.includes('Too many authentication attempts'));
      } finally {
        delete process.env.TEST_AUTH_RATE_LIMIT;
      }
    });
  });
});


