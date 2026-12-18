'use strict';

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startTestApp } = require('./helpers');

describe('Step 15 - Operational Telemetry, CSP Reporting, Kill Switches & Restore Integrity (A2-28)', () => {
  let env;
  let actors;

  before(async () => {
    env = await startTestApp();
    actors = await env.setupActors('s15');
  });

  after(async () => {
    delete process.env.MESSAGING_ENABLED;
    delete process.env.PAYMENTS_ENABLED;
    delete process.env.READ_ONLY_MODE;
    await env.close();
  });

  test('A2-28: POST /api/csp-report accepts valid application/csp-report payloads, rejects oversized/invalid payloads, and rate-limits spam', async () => {
    const validReport = {
      'csp-report': {
        'document-uri': 'https://habbittracker-2.onrender.com/index.html',
        'referrer': '',
        'violated-directive': 'script-src-elem',
        'effective-directive': 'script-src-elem',
        'original-policy': "default-src 'self'",
        'blocked-uri': 'https://evil.example/payload.js',
        'status-code': 200
      }
    };

    const okRes = await env.req('POST', '/api/csp-report', {
      headers: {
        'Content-Type': 'application/csp-report',
        'X-Forwarded-For': '198.51.100.201'
      },
      rawBody: JSON.stringify(validReport)
    });
    assert.equal(okRes.status, 204, `Expected 204 for valid CSP report, got ${okRes.status} (${okRes.text})`);

    // Oversized CSP report (>16KB) must be rejected cleanly
    const hugeReport = JSON.stringify({
      'csp-report': {
        'document-uri': 'https://habbittracker-2.onrender.com/',
        'blocked-uri': 'x'.repeat(20000)
      }
    });
    const bigRes = await env.req('POST', '/api/csp-report', {
      headers: {
        'Content-Type': 'application/csp-report',
        'X-Forwarded-For': '198.51.100.202'
      },
      rawBody: hugeReport
    });
    assert.ok([400, 413].includes(bigRes.status), `Expected 400/413 for oversized CSP report, got ${bigRes.status}`);

    // Malformed / unexpected top-level structure rejected
    const badRes = await env.req('POST', '/api/csp-report', {
      headers: { 'X-Forwarded-For': '198.51.100.203' },
      body: { arbitrary: 'payload', extra: 123 }
    });
    assert.equal(badRes.status, 400);

    // Variation: CSP rate-limit burst (>30/min per IP) returns 429
    const burstIp = '198.51.100.209';
    let hit429 = false;
    for (let i = 0; i < 32; i++) {
      const r = await env.req('POST', '/api/csp-report', {
        headers: { 'Content-Type': 'application/csp-report', 'X-Forwarded-For': burstIp },
        rawBody: JSON.stringify(validReport)
      });
      if (r.status === 429) {
        hit429 = true;
        break;
      }
      assert.equal(r.status, 204);
    }
    assert.equal(hit429, true, 'Expected 429 after CSP report rate limit');
  });

  test('A2-28: GET /api/admin/security-events requires admin auth and returns audit + CSP telemetry without secrets', async () => {
    const unauth = await env.req('GET', '/api/admin/security-events');
    assert.equal(unauth.status, 401);

    const userAttempt = await env.req('GET', '/api/admin/security-events', {
      token: actors.mallory.token
    });
    assert.equal(userAttempt.status, 401);

    const adminRes = await env.req('GET', '/api/admin/security-events', {
      token: actors.adminToken
    });
    assert.equal(adminRes.status, 200);
    assert.equal(adminRes.json?.success, true);
    assert.ok(Array.isArray(adminRes.json?.auditEvents), 'Expected auditEvents array');
    assert.ok(Array.isArray(adminRes.json?.cspReports), 'Expected cspReports array');
    assert.ok(adminRes.json?.killSwitches && typeof adminRes.json.killSwitches === 'object');
    assert.doesNotMatch(adminRes.text, /SESSION_SECRET|ADMIN_PASSWORD|PAYMENT_WEBHOOK_SECRET|MESSAGE_EVIDENCE_KEY/);
  });

  test('A2-28: MESSAGING_ENABLED=false pauses message mutations with 503 MESSAGING_DISABLED', async () => {
    process.env.MESSAGING_ENABLED = 'false';
    const sendRes = await env.req('POST', '/api/messages', {
      token: actors.alice.token,
      body: { friendUsername: actors.bob.username, text: 'Hello while disabled' }
    });
    assert.equal(sendRes.status, 503);
    assert.equal(sendRes.json?.code, 'MESSAGING_DISABLED');

    // Health and reads remain operational
    const readRes = await env.req('GET', `/api/messages/${actors.bob.username}`, {
      token: actors.alice.token
    });
    assert.equal(readRes.status, 200);
    delete process.env.MESSAGING_ENABLED;
  });

  test('A2-28: PAYMENTS_ENABLED=false pauses checkout/coupon/upgrade mutations with 503 PAYMENTS_DISABLED', async () => {
    process.env.PAYMENTS_ENABLED = 'false';
    const orderRes = await env.req('POST', '/api/payments/create-order', {
      token: actors.alice.token,
      body: { planId: 'pro_monthly' }
    });
    assert.equal(orderRes.status, 503);
    assert.equal(orderRes.json?.code, 'PAYMENTS_DISABLED');

    const couponRes = await env.req('POST', '/api/payments/redeem-coupon', {
      token: actors.alice.token,
      body: { code: 'PROTEST10', planId: 'pro_monthly' }
    });
    assert.equal(couponRes.status, 503);
    assert.equal(couponRes.json?.code, 'PAYMENTS_DISABLED');
    delete process.env.PAYMENTS_ENABLED;
  });

  test('A2-28: READ_ONLY_MODE=true blocks user mutations with 503 READ_ONLY_MODE while allowing reads & admin', async () => {
    process.env.READ_ONLY_MODE = 'true';
    const syncBlocked = await env.req('POST', '/api/sync', {
      token: actors.alice.token,
      body: { basic_habit_names: ['Read'] }
    });
    assert.equal(syncBlocked.status, 503);
    assert.equal(syncBlocked.json?.code, 'READ_ONLY_MODE');

    const getOk = await env.req('GET', '/api/user/profile', { token: actors.alice.token });
    assert.equal(getOk.status, 200);

    const adminOk = await env.req('GET', '/api/admin/security-events', { token: actors.adminToken });
    assert.equal(adminOk.status, 200);
    delete process.env.READ_ONLY_MODE;
  });

  test('A2-28: Cloud backup & restore roundtrip preserves exact habit/completion/challenge state', async () => {
    const todayStr = new Date().toISOString().slice(0, 10);
    const payload = {
      habits: [
        { id: 'h_r1', name: 'Morning Walk' },
        { id: 'h_r2', name: 'Read 15 Pages' }
      ],
      completions: {
        [todayStr]: { h_r1: true, h_r2: false }
      },
      dailyTasks: {
        [todayStr]: [{ id: 'dt_1', name: 'Drink 2L water', done: true }]
      },
      weeklyMeta: { focus: 'Consistency', reward: 'Coffee' },
      activity: { highestStreak: 4, todayCompleted: 1, todayTotal: 2 }
    };

    const saveRes = await env.req('POST', '/api/backup', {
      token: actors.alice.token,
      body: payload
    });
    assert.equal(saveRes.status, 200);

    const getRes = await env.req('GET', '/api/backup', {
      token: actors.alice.token
    });
    assert.equal(getRes.status, 200);
    assert.equal(getRes.json?.backup?.habits?.length, 2);
    assert.equal(getRes.json?.backup?.completions?.[todayStr]?.h_r1, true);
    assert.equal(getRes.json?.backup?.weeklyMeta?.focus, 'Consistency');
  });
});
