'use strict';

const { test, describe, after } = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const { startTestApp } = require('./helpers');

// RFC 6238 TOTP generator for testing optional ADMIN_TOTP_SECRET 2FA
function base32Decode(str) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const clean = String(str).toUpperCase().replace(/=+$/g, '').replace(/\s+/g, '');
  let bits = 0;
  let value = 0;
  const out = [];
  for (const ch of clean) {
    const idx = alphabet.indexOf(ch);
    if (idx < 0) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out.push((value >>> bits) & 0xff);
    }
  }
  return Buffer.from(out);
}

function generateTotp(base32Secret, timeMs = Date.now()) {
  const key = base32Decode(base32Secret);
  const counter = Math.floor(timeMs / 1000 / 30);
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const hmac = crypto.createHmac('sha1', key).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code = ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(code % 1000000).padStart(6, '0');
}

describe('Step 2 - Broken Access Control, IDOR & Admin Authz (V1, V2, A2-01, A2-02, A2-17)', () => {
  let ctx;

  test('Setup actors for Step 2', async () => {
    ctx = await startTestApp();
    await ctx.setupActors('s2');
  });

  test('V1 & A2-02: /admin.html sends noindex/no-store headers and /api/admin/* rejects normal users & spoofed headers', async () => {
    const adminHtmlRes = await ctx.req('GET', '/admin.html');
    assert.strictEqual(adminHtmlRes.status, 200);
    assert.match(adminHtmlRes.headers.get('x-robots-tag') || '', /noindex/i, '/admin.html must send X-Robots-Tag: noindex, nofollow');
    assert.match(adminHtmlRes.headers.get('cache-control') || '', /no-store/i, '/admin.html must send Cache-Control: no-store');

    const { alice } = await ctx.setupActors('s2v1');
    const spoofHeaders = {
      'X-Admin': 'true',
      'X-Role': 'admin',
      'X-Original-URL': '/api/admin/stats',
      'X-Rewrite-URL': '/api/admin/stats',
      'X-Forwarded-User': 'admin',
      'X-HTTP-Method-Override': 'GET'
    };

    for (const ep of ['/api/admin/stats', '/api/admin/messages/nonexistent/evidence']) {
      // Unauthenticated with spoofed headers
      const r1 = await ctx.req('GET', `${ep}?isAdmin=true&role=admin`, { headers: spoofHeaders });
      assert.strictEqual(r1.status, 401, `Unauth ${ep} with spoofed headers returned ${r1.status}`);
      // Authenticated normal user + spoofed headers
      const r2 = await ctx.req('GET', `${ep}?isAdmin=true&role=admin`, { token: alice.token, headers: spoofHeaders });
      assert.strictEqual(r2.status, 401, `Alice on ${ep} with spoofed headers returned ${r2.status}`);
    }
  });

  test('V2: Comprehensive IDOR matrix + existence oracle indistinguishability on /api/friends/:username', async () => {
    const actors = await ctx.setupActors('s2v2');
    const { alice, bob, mallory, blocked } = actors;

    // Seed private data & message between Alice and Bob
    await ctx.req('POST', '/api/sync', {
      token: alice.token,
      body: { habits: [{ name: 'AliceSecretHabit', completed: true }] }
    });
    const sendRes = await ctx.req('POST', '/api/messages', {
      token: alice.token,
      body: { friendUsername: bob.username, text: 'Secret friend note from Alice' }
    });
    assert.strictEqual(sendRes.status, 200);
    const aliceMsgId = sendRes.json.message.id;

    // 1. Existence oracle: stranger vs completely nonexistent user on /api/friends/:username
    const strangerProfile = await ctx.req('GET', `/api/friends/${mallory.username}`, { token: alice.token });
    const ghostProfile = await ctx.req('GET', '/api/friends/nonexistent_ghost_user_99887', { token: alice.token });
    assert.strictEqual(strangerProfile.status, 403);
    assert.strictEqual(ghostProfile.status, strangerProfile.status,
      `Existence oracle: existing stranger got ${strangerProfile.status} vs nonexistent user got ${ghostProfile.status}`);

    // 2. Mallory & Blocked cannot read, send, edit, delete, react, or report Alice<->Bob messages
    for (const attacker of [mallory, blocked]) {
      const readRes = await ctx.req('GET', `/api/messages/${alice.username}`, { token: attacker.token });
      assert.ok(readRes.status === 403 || readRes.status === 404, `Attacker read messages status=${readRes.status}`);

      const readOtherRes = await ctx.req('GET', `/api/messages/${bob.username}`, { token: attacker.token });
      assert.ok(readOtherRes.status === 403 || readOtherRes.status === 404);

      const editRes = await ctx.req('PATCH', `/api/messages/${aliceMsgId}`, {
        token: attacker.token,
        body: { conversationWith: alice.username, text: 'tampered', expectedEditCount: 0 }
      });
      assert.ok(editRes.status === 403 || editRes.status === 404, `Attacker PATCH returned ${editRes.status}`);

      const delRes = await ctx.req('DELETE', `/api/messages/${aliceMsgId}?scope=everyone&conversationWith=${alice.username}`, {
        token: attacker.token
      });
      assert.ok(delRes.status === 403 || delRes.status === 404, `Attacker DELETE everyone returned ${delRes.status}`);

      const delMeRes = await ctx.req('DELETE', `/api/messages/${aliceMsgId}?scope=me&conversationWith=${alice.username}`, {
        token: attacker.token
      });
      assert.ok(delMeRes.status === 403 || delMeRes.status === 404, `Attacker DELETE me returned ${delMeRes.status}`);

      const reactRes = await ctx.req('POST', `/api/messages/${aliceMsgId}/react`, {
        token: attacker.token,
        body: { conversationWith: alice.username, emoji: '👍' }
      });
      assert.ok(reactRes.status === 403 || reactRes.status === 404);

      const reportRes = await ctx.req('POST', `/api/messages/${aliceMsgId}/report`, {
        token: attacker.token,
        body: { conversationWith: alice.username, reason: 'abuse' }
      });
      assert.ok(reportRes.status === 403 || reportRes.status === 404);
    }

    // 3. Even confirmed friend (Bob, recipient) CANNOT edit or unsend Alice's sent message
    const bobEditRes = await ctx.req('PATCH', `/api/messages/${aliceMsgId}`, {
      token: bob.token,
      body: { conversationWith: alice.username, text: 'forged by recipient', expectedEditCount: 0 }
    });
    assert.strictEqual(bobEditRes.status, 403, `Recipient edit must return 403, got ${bobEditRes.status}`);

    const bobUnsendRes = await ctx.req('DELETE', `/api/messages/${aliceMsgId}?scope=everyone&conversationWith=${alice.username}`, {
      token: bob.token
    });
    assert.strictEqual(bobUnsendRes.status, 403, `Recipient unsend must return 403, got ${bobUnsendRes.status}`);

    // 4. Spoofing username in query/body/headers on sync & backup must not touch Bob's account
    await ctx.req('POST', `/api/sync?username=${bob.username}`, {
      token: mallory.token,
      headers: { 'X-User': bob.username, 'X-Username': bob.username },
      body: { username: bob.username, habits: [{ name: 'MalloryOverwrite', completed: false }] }
    });
    const bobSync = await ctx.req('GET', '/api/sync', { token: bob.token });
    assert.ok(!JSON.stringify(bobSync.json).includes('MalloryOverwrite'), 'Query/header username spoof modified Bob state');
  });

  test('A2-01: Generated message and nudge IDs are CSPRNG UUIDv4 (no Date.now() or Math.random())', async () => {
    const { alice, bob } = await ctx.setupActors('s2ids');
    const uuidV4Re = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

    const msgRes = await ctx.req('POST', '/api/messages', {
      token: alice.token,
      body: { friendUsername: bob.username, text: 'ID randomness check' }
    });
    assert.strictEqual(msgRes.status, 200);
    const msgId = msgRes.json.message.id;
    assert.ok(msgId.startsWith('msg_'), `Unexpected msg prefix: ${msgId}`);
    assert.match(msgId.slice(4), uuidV4Re, `Message ID "${msgId}" must use CSPRNG UUIDv4 instead of Date.now()/short random`);

    // Queued offline nudge entry in local mode
    await ctx.req('POST', '/api/friends/nudge', {
      token: alice.token,
      body: { friendUsername: bob.username, emoji: '🔥' }
    });
    const bobUser = await ctx.app.locals?.dbAdapter?.getUser(bob.username) || await require('../../src/database').getUser(bob.username);
    const lastNudge = Array.isArray(bobUser?.pendingNudges) ? bobUser.pendingNudges[bobUser.pendingNudges.length - 1] : null;
    assert.ok(lastNudge && lastNudge.id.startsWith('nudge_'), 'Missing nudge entry');
    assert.match(lastNudge.id.slice(6), uuidV4Re, `Nudge ID "${lastNudge.id}" must use CSPRNG UUIDv4 instead of Date.now()/Math.random()`);
  });

  test('A2-17: Persistent admin lockout, admin audit logging & optional RFC 6238 TOTP 2FA', async () => {
    const origTotp = process.env.ADMIN_TOTP_SECRET;
    try {
      // 1. Trigger repeated failed admin logins -> must lock out persistently (even when auth rate limit is disabled for tests)
      let locked = false;
      for (let i = 0; i < 7; i++) {
        const res = await ctx.req('POST', '/api/admin/login', {
          body: { password: `WrongAdminPass_${i}_${Date.now()}` }
        });
        if (res.status === 429) {
          locked = true;
          break;
        }
      }
      assert.strictEqual(locked, true, 'Admin login must enforce persistent brute-force lockout after consecutive failures');

      // Reset throttles via test helper so subsequent checks can verify TOTP & audit log
      ctx.app._resetAllRateLimits();

      // 2. Enable optional ADMIN_TOTP_SECRET (RFC 6238)
      const testTotpSecret = 'JBSWY3DPEHPK3PXP'; // standard RFC test Base32 secret
      process.env.ADMIN_TOTP_SECRET = testTotpSecret;

      // Without TOTP code -> must fail 401
      const noTotp = await ctx.req('POST', '/api/admin/login', {
        body: { password: process.env.ADMIN_PASSWORD }
      });
      assert.strictEqual(noTotp.status, 401, 'Admin login with ADMIN_TOTP_SECRET configured must require totpCode');

      // With wrong TOTP code -> must fail 401
      const badTotp = await ctx.req('POST', '/api/admin/login', {
        body: { password: process.env.ADMIN_PASSWORD, totpCode: '000000' }
      });
      assert.strictEqual(badTotp.status, 401, 'Invalid totpCode must return 401');

      // With valid RFC 6238 TOTP code -> succeeds!
      const validCode = generateTotp(testTotpSecret);
      const okTotp = await ctx.req('POST', '/api/admin/login', {
        body: { password: process.env.ADMIN_PASSWORD, totpCode: validCode }
      });
      assert.strictEqual(okTotp.status, 200, `Valid TOTP login failed: ${okTotp.text}`);
      assert.ok(okTotp.json?.token, 'Expected admin token after valid TOTP');

      // Access stats & logout so audit events are emitted
      await ctx.req('GET', '/api/admin/stats', { token: okTotp.json.token });
      await ctx.req('POST', '/api/admin/logout', { token: okTotp.json.token });

      // 3. Verify admin audit log recorded events without leaking admin password or token
      const dbAdapter = require('../../src/database');
      assert.strictEqual(typeof dbAdapter.getAdminAuditEvents, 'function', 'dbAdapter.getAdminAuditEvents must exist');
      const events = await dbAdapter.getAdminAuditEvents(50);
      const actions = new Set(events.map(e => e.action));
      assert.ok(actions.has('admin.login.failed'), 'Audit log must record admin.login.failed');
      assert.ok(actions.has('admin.login.success'), 'Audit log must record admin.login.success');
      assert.ok(actions.has('admin.stats.read'), 'Audit log must record admin.stats.read');
      assert.ok(actions.has('admin.logout'), 'Audit log must record admin.logout');
      const dumped = JSON.stringify(events);
      assert.ok(!dumped.includes(process.env.ADMIN_PASSWORD), 'Audit log must NEVER contain admin password');
      assert.ok(!dumped.includes(okTotp.json.token), 'Audit log must NEVER contain admin session token');
    } finally {
      ctx.app._resetAllRateLimits();
      if (origTotp !== undefined) process.env.ADMIN_TOTP_SECRET = origTotp;
      else delete process.env.ADMIN_TOTP_SECRET;
    }
  });

  test('Bypass variations: case/whitespace existence oracle, friend accept forgery, admin extra fields, invalid TOTP shapes, huge stats limit', async () => {
    const origTotp = process.env.ADMIN_TOTP_SECRET;
    try {
      const { alice, mallory } = await ctx.setupActors('s2var');

      // Variation 1: Case/whitespace variants on /api/friends/:username return identical 403
      const rUpper = await ctx.req('GET', `/api/friends/${mallory.username.toUpperCase()}`, { token: alice.token });
      const rGhostUpper = await ctx.req('GET', '/api/friends/NONEXISTENT_GHOST_XYZ', { token: alice.token });
      assert.strictEqual(rUpper.status, 403);
      assert.strictEqual(rGhostUpper.status, 403);
      assert.deepStrictEqual(rUpper.json, rGhostUpper.json);

      // Variation 2: Mallory cannot accept a non-existent friend request from Alice
      const fakeAccept = await ctx.req('POST', '/api/friends/accept', {
        token: mallory.token,
        body: { friendUsername: alice.username }
      });
      assert.ok(fakeAccept.status >= 400, `Forged accept unexpectedly succeeded: ${fakeAccept.status}`);

      // Variation 3: Extra unexpected fields on /api/admin/login rejected by strict schema
      const massAdmin = await ctx.req('POST', '/api/admin/login', {
        body: { password: process.env.ADMIN_PASSWORD, isAdmin: true, bypass: 1 }
      });
      assert.strictEqual(massAdmin.status, 400);

      // Variation 4: Malformed/array/wrong-length TOTP payloads rejected when TOTP enabled
      process.env.ADMIN_TOTP_SECRET = 'JBSWY3DPEHPK3PXP';
      for (const badCode of ['abcdef', '12345', '1234567', ['123456'], { code: '123456' }]) {
        ctx.app._resetAllRateLimits();
        const r = await ctx.req('POST', '/api/admin/login', {
          body: { password: process.env.ADMIN_PASSWORD, totpCode: badCode }
        });
        assert.ok(r.status === 400 || r.status === 401, `Malformed TOTP ${JSON.stringify(badCode)} got ${r.status}`);
      }

      // Variation 5: Huge/negative limit on /api/admin/stats is bounded safely & bearer prefix/token tampering fails 401
      delete process.env.ADMIN_TOTP_SECRET;
      ctx.app._resetAllRateLimits();
      const adm = await ctx.req('POST', '/api/admin/login', { body: { password: process.env.ADMIN_PASSWORD } });
      assert.strictEqual(adm.status, 200);
      const tampered = await ctx.req('GET', '/api/admin/stats', { token: adm.json.token.slice(0, -1) + (adm.json.token.endsWith('0') ? '1' : '0') });
      assert.strictEqual(tampered.status, 401);
      const bounded = await ctx.req('GET', '/api/admin/stats?limit=999999999', { token: adm.json.token });
      assert.strictEqual(bounded.status, 200);
      assert.ok(bounded.json.users.length <= 200, 'Stats limit must be capped at 200');
    } finally {
      ctx.app._resetAllRateLimits();
      if (origTotp !== undefined) process.env.ADMIN_TOTP_SECRET = origTotp;
      else delete process.env.ADMIN_TOTP_SECRET;
    }
  });

  after(async () => {
    if (ctx) await ctx.close();
  });
});
