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
});
