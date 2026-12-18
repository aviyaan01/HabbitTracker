'use strict';

const { test, describe, after } = require('node:test');
const assert = require('node:assert');
const { startTestApp } = require('./helpers');

describe('Step 5 - Auth Brute Force, Password Policy, Enumeration & Session Hardening (V6, A2-14, A2-15, A2-16)', () => {
  let ctx;

  test('Setup actors for Step 5', async () => {
    ctx = await startTestApp();
    await ctx.setupActors('s5');
  });

  test('V6 & A2-15: /api/user/restore and /api/auth/sync-offline-account enforce persistent lockout & anti-enumeration timing parity', async () => {
    const origThresh = process.env.LOGIN_LOCKOUT_THRESHOLD;
    const origBase = process.env.LOGIN_LOCKOUT_BASE_MS;
    process.env.LOGIN_LOCKOUT_THRESHOLD = '4';
    process.env.LOGIN_LOCKOUT_BASE_MS = '500';
    ctx.app._resetAllRateLimits();

    try {
      const targetUser = await ctx.registerUser(`del_${Date.now().toString(36).slice(-5)}`, { password: 'UniqueRestorePass!9' });
      const activeUser = await ctx.registerUser(`act_${Date.now().toString(36).slice(-5)}`, { password: 'UniqueActivePass!9' });
      // Soft-delete targetUser
      const delRes = await ctx.req('DELETE', '/api/user/account', { token: targetUser.token });
      assert.strictEqual(delRes.status, 200);

      // 1. Enumeration check on /api/user/restore: nonexistent, active non-deleted, and soft-deleted with wrong pass MUST return identical 401
      const dummyBefore = ctx.app._getDummyBcryptCount();
      const rGhost = await ctx.req('POST', '/api/user/restore', { body: { username: 'ghost_nonexistent_99', password: 'WrongRestorePass!1' } });
      const rActive = await ctx.req('POST', '/api/user/restore', { body: { username: activeUser.username, password: 'WrongRestorePass!1' } });
      const rDelBad = await ctx.req('POST', '/api/user/restore', { body: { username: targetUser.username, password: 'WrongRestorePass!1' } });
      const dummyAfter = ctx.app._getDummyBcryptCount();

      assert.strictEqual(rGhost.status, 401, `Restore nonexistent user got ${rGhost.status}: ${rGhost.text}`);
      assert.strictEqual(rActive.status, 401, `Restore active user got ${rActive.status}: ${rActive.text}`);
      assert.strictEqual(rDelBad.status, 401);
      assert.deepStrictEqual(rGhost.json, rDelBad.json, 'Deleted vs nonexistent user restore errors must be indistinguishable');
      assert.deepStrictEqual(rActive.json, rDelBad.json, 'Deleted vs active user restore errors must be indistinguishable');
      assert.ok(dummyAfter >= dummyBefore + 2, 'Restore must execute dummy bcrypt compare for nonexistent/active users');

      // 2. Repeated wrong passwords on /api/user/restore must lock out persistently (429)
      let restoreLocked = false;
      for (let i = 0; i < 6; i++) {
        const res = await ctx.req('POST', '/api/user/restore', {
          body: { username: targetUser.username, password: `BadRestore_${i}!` }
        });
        if (res.status === 429) {
          restoreLocked = true;
          break;
        }
      }
      assert.strictEqual(restoreLocked, true, '/api/user/restore must enforce per-account lockout');

      // 3. Repeated wrong passwords on /api/auth/sync-offline-account must lock out persistently (429)
      ctx.app._resetAllRateLimits();
      let syncLocked = false;
      for (let i = 0; i < 6; i++) {
        const res = await ctx.req('POST', '/api/auth/sync-offline-account', {
          body: { username: activeUser.username, password: `BadSync_${i}!` }
        });
        if (res.status === 429) {
          syncLocked = true;
          break;
        }
      }
      assert.strictEqual(syncLocked, true, '/api/auth/sync-offline-account password branch must enforce per-account lockout');
    } finally {
      ctx.app._resetAllRateLimits();
      if (origThresh !== undefined) process.env.LOGIN_LOCKOUT_THRESHOLD = origThresh; else delete process.env.LOGIN_LOCKOUT_THRESHOLD;
      if (origBase !== undefined) process.env.LOGIN_LOCKOUT_BASE_MS = origBase; else delete process.env.LOGIN_LOCKOUT_BASE_MS;
    }
  });

  test('A2-14: Common/breached password deny-list, username-as-password rejection & 72-byte bcrypt limit', async () => {
    const { alice } = await ctx.setupActors('s5pw');

    // 1. Common passwords rejected at register & profile update
    for (const weak of ['123456', 'password', 'qwerty', '12345678', 'qwerty123', 'letmein', 'admin123']) {
      const reg = await ctx.req('POST', '/api/auth/register', {
        body: {
          username: `wk_${Date.now().toString(36).slice(-4)}_${weak.slice(0, 3)}`,
          fullName: 'Weak Test',
          className: '10',
          password: weak
        }
      });
      assert.strictEqual(reg.status, 400, `Common password "${weak}" was allowed at registration!`);

      const chg = await ctx.req('PUT', '/api/user/profile', {
        token: alice.token,
        body: { currentPassword: alice.password, newPassword: weak }
      });
      assert.strictEqual(chg.status, 400, `Common password "${weak}" was allowed at profile password change!`);
    }

    // 2. Password equal to username rejected
    const sameUserName = `same_${Date.now().toString(36).slice(-4)}`;
    const regSame = await ctx.req('POST', '/api/auth/register', {
      body: { username: sameUserName, fullName: 'Same Name', className: '10', password: sameUserName }
    });
    assert.strictEqual(regSame.status, 400, 'Username identical to password must be rejected');

    // 3. >72 UTF-8 byte password rejected to eliminate silent bcrypt truncation collisions
    const over72 = 'X'.repeat(73);
    const regLong = await ctx.req('POST', '/api/auth/register', {
      body: {
        username: `lg_${Date.now().toString(36).slice(-5)}`,
        fullName: 'Long Pass',
        className: '10',
        password: over72
      }
    });
    assert.strictEqual(regLong.status, 400, 'Password > 72 UTF-8 bytes must be rejected to prevent bcrypt silent truncation');

    // 4. Current minimum length (6 chars non-common) remains accepted cleanly (pending user approval to raise 6->8)
    const min6Ok = await ctx.req('POST', '/api/auth/register', {
      body: {
        username: `m6_${Date.now().toString(36).slice(-5)}`,
        fullName: 'Min 6 OK',
        className: '10',
        password: 'K#9pL!'
      }
    });
    assert.strictEqual(min6Ok.status, 200, `6-char non-common password failed: ${min6Ok.text}`);
  });

  test('A2-16: POST /api/auth/logout-all revokes all active user sessions across devices & session rotation', async () => {
    const user = await ctx.registerUser(`s5sess_${Date.now().toString(36).slice(-5)}`);
    const login2 = await ctx.req('POST', '/api/auth/login', {
      body: { username: user.username, password: user.password }
    });
    const login3 = await ctx.req('POST', '/api/auth/login', {
      body: { username: user.username, password: user.password }
    });
    assert.strictEqual(login2.status, 200);
    assert.strictEqual(login3.status, 200);
    const tok1 = user.token;
    const tok2 = login2.json.token;
    const tok3 = login3.json.token;
    assert.notStrictEqual(tok1, tok2);
    assert.notStrictEqual(tok2, tok3);

    // Unauthenticated logout-all -> 401
    assert.strictEqual((await ctx.req('POST', '/api/auth/logout-all')).status, 401);

    // Authenticated logout-all on tok1 revokes tok1, tok2, AND tok3
    const outAll = await ctx.req('POST', '/api/auth/logout-all', { token: tok1 });
    assert.strictEqual(outAll.status, 200, `logout-all returned ${outAll.status}: ${outAll.text}`);

    for (const deadTok of [tok1, tok2, tok3]) {
      const p = await ctx.req('GET', '/api/user/profile', { token: deadTok });
      assert.strictEqual(p.status, 401, 'Session survived /api/auth/logout-all!');
    }
  });

  test('Bypass variations: padded/cased common passwords, multibyte >72 UTF-8 bytes, sync-offline weak password & delete-account session purge', async () => {
    const { alice } = await ctx.setupActors('s5var');

    // Variation 1 & 2: Padded/mixed-case common password and username-as-password variants
    for (const badPw of ['  PASSWORD  ', 'QwErTy123', '  123456  ', 'aaaaaa', '987654']) {
      const r = await ctx.req('POST', '/api/auth/register', {
        body: {
          username: `s5p_${Date.now().toString(36).slice(-5)}`,
          fullName: 'Variant Pw',
          className: '10',
          password: badPw
        }
      });
      assert.strictEqual(r.status, 400, `Expected 400 for weak password "${badPw}", got ${r.status}`);
    }

    const uname = `cs_${Date.now().toString(36).slice(-5)}`;
    const rSame = await ctx.req('PUT', '/api/user/profile', {
      token: alice.token,
      body: { currentPassword: alice.password, newPassword: alice.username.toUpperCase() }
    });
    assert.strictEqual(rSame.status, 400);

    // Variation 3: Multi-byte Unicode > 72 UTF-8 bytes rejected cleanly
    const emoji76Bytes = '🔥'.repeat(19); // 19 characters, 76 UTF-8 bytes
    const rEmoji = await ctx.req('POST', '/api/auth/register', {
      body: { username: uname, fullName: 'Emoji Bytes', className: '10', password: emoji76Bytes }
    });
    assert.strictEqual(rEmoji.status, 400, 'Multi-byte password exceeding 72 UTF-8 bytes must be rejected');

    // Variation 4: sync-offline-account new account rejects common password 'password'
    const sOff = await ctx.req('POST', '/api/auth/sync-offline-account', {
      body: { username: `so_${Date.now().toString(36).slice(-5)}`, password: 'password' }
    });
    assert.strictEqual(sOff.status, 401);

    // Variation 5: Deleting account revokes session tokens immediately; single logout revokes token cleanly
    const victim = await ctx.registerUser(`dv_${Date.now().toString(36).slice(-5)}`);
    assert.strictEqual((await ctx.req('DELETE', '/api/user/account', { token: victim.token })).status, 200);
    assert.strictEqual((await ctx.req('GET', '/api/user/profile', { token: victim.token })).status, 401);
  });

  after(async () => {
    if (ctx) await ctx.close();
  });
});
