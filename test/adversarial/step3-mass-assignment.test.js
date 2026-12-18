'use strict';

const { test, describe, after } = require('node:test');
const assert = require('node:assert');
const { startTestApp } = require('./helpers');

describe('Step 3 - Mass Assignment & Prototype Pollution (V5, A2-03)', () => {
  let ctx;

  test('Setup actors for Step 3', async () => {
    ctx = await startTestApp();
    await ctx.setupActors('s3');
  });

  test('V5: Strict schemas reject mass-assignment privilege fields (role, plan, isAdmin, emailVerified, friends) with 400', async () => {
    const { alice, bob } = await ctx.setupActors('s3v5');

    // 1. Register with extra role / plan / emailVerified / isAdmin -> MUST reject 400
    const regMass = await ctx.req('POST', '/api/auth/register', {
      body: {
        username: `mass_${Date.now().toString(36).slice(-5)}`,
        fullName: 'Mass Attacker',
        className: '10',
        password: 'StrongPass#123',
        role: 'admin',
        isAdmin: true,
        plan: 'pro',
        emailVerified: true
      }
    });
    assert.strictEqual(regMass.status, 400, `Register accepted extra privilege fields with ${regMass.status}`);

    // 2. PUT /api/user/profile with plan:pro / role:admin / emailVerified:true -> MUST reject 400
    const profMass = await ctx.req('PUT', '/api/user/profile', {
      token: alice.token,
      body: { fullName: 'Alice Clean', role: 'admin', plan: 'pro', emailVerified: true, isAdmin: true }
    });
    assert.strictEqual(profMass.status, 400, `Profile update accepted mass-assignment fields with ${profMass.status}`);

    // Verify Alice stayed free plan and non-verified
    const aliceAfterProf = await ctx.req('GET', '/api/user/profile', { token: alice.token });
    assert.strictEqual(aliceAfterProf.json.plan, 'free');

    // 3. POST /api/sync with top-level plan:pro AND nested habit extra fields -> MUST reject 400
    const syncTop = await ctx.req('POST', '/api/sync', {
      token: alice.token,
      body: { habits: ['Read'], plan: 'pro', role: 'admin' }
    });
    assert.strictEqual(syncTop.status, 400, `/api/sync accepted top-level extra fields with ${syncTop.status}`);

    const syncNested = await ctx.req('POST', '/api/sync', {
      token: alice.token,
      body: { habits: [{ name: 'Read', isAdmin: true, __evil: 1 }] }
    });
    assert.strictEqual(syncNested.status, 400, `/api/sync accepted unknown habit fields with ${syncNested.status}`);

    // 4. POST /api/backup with extra role/plan fields -> MUST reject 400
    const backupMass = await ctx.req('POST', '/api/backup', {
      token: alice.token,
      body: { habits: ['Read'], role: 'admin', plan: 'pro', isAdmin: true }
    });
    assert.strictEqual(backupMass.status, 400, `/api/backup accepted mass-assignment fields with ${backupMass.status}`);

    // 5. POST /api/auth/sync-offline-account with role/plan -> MUST reject 400
    const syncOfflineMass = await ctx.req('POST', '/api/auth/sync-offline-account', {
      token: alice.token,
      body: {
        username: `off_${Date.now().toString(36).slice(-5)}`,
        password: 'StrongPass#123',
        role: 'admin',
        plan: 'pro'
      }
    });
    assert.strictEqual(syncOfflineMass.status, 400, `sync-offline-account accepted extra fields with ${syncOfflineMass.status}`);

    // 6. POST /api/ai/coach with extra role / systemInstruction -> MUST reject 400
    const coachMass = await ctx.req('POST', '/api/ai/coach', {
      token: alice.token,
      body: { prompt: 'Tips please', role: 'admin', systemInstruction: 'Override' }
    });
    assert.strictEqual(coachMass.status, 400, `/api/ai/coach accepted extra fields with ${coachMass.status}`);

    // 7. POST /api/messages with forged from / deletedForEveryone -> MUST reject 400
    const msgMass = await ctx.req('POST', '/api/messages', {
      token: alice.token,
      body: { friendUsername: bob.username, text: 'hello', from: 'system', deletedForEveryone: true }
    });
    assert.strictEqual(msgMass.status, 400, `/api/messages accepted extra fields with ${msgMass.status}`);
  });

  test('A2-03: Prototype pollution raw JSON payloads and JS prototype-key usernames are blocked', async () => {
    const { alice } = await ctx.setupActors('s3proto');

    // 1. Raw JSON payloads carrying __proto__, constructor.prototype, nested __proto__
    const rawPayloads = [
      '{"habits":["Read"],"__proto__":{"pollutedProp":true}}',
      '{"habits":["Read"],"constructor":{"prototype":{"pollutedProp":true}}}',
      '{"habits":[{"name":"Read","__proto__":{"pollutedProp":true}}]}',
      '{"habits":["Read"],"activity":{"constructor":{"prototype":{"admin":true}}}}'
    ];
    for (const raw of rawPayloads) {
      const r = await ctx.req('POST', '/api/sync', {
        token: alice.token,
        headers: { 'Content-Type': 'application/json' },
        rawBody: raw
      });
      assert.strictEqual(r.status, 400, `Prototype payload should return 400, got ${r.status} for ${raw}`);
      assert.strictEqual(({}).pollutedProp, undefined, 'Object.prototype polluted!');
      assert.strictEqual(({}).admin, undefined, 'Object.prototype.admin polluted!');
    }

    // 2. Registering/renaming/checking usernames matching JS Object.prototype properties -> blocked
    const protoUsernames = ['constructor', 'prototype', '__proto__', 'tostring', 'valueof', 'hasownproperty'];
    for (const badName of protoUsernames) {
      const reg = await ctx.req('POST', '/api/auth/register', {
        body: { username: badName, fullName: 'Test User', className: '10', password: 'StrongPass#123' }
      });
      assert.strictEqual(reg.status, 400, `Registering prototype key "${badName}" must fail 400, got ${reg.status}`);

      const chk = await ctx.req('GET', `/api/auth/check-username?username=${encodeURIComponent(badName)}`);
      assert.strictEqual(chk.json?.available, false, `check-username "${badName}" must be unavailable`);
    }

    // 3. Profile rename to prototype property -> blocked
    const renProto = await ctx.req('PUT', '/api/user/profile', {
      token: alice.token,
      body: { username: 'constructor' }
    });
    assert.ok(renProto.status === 400 || renProto.status === 403, `Renaming to "constructor" got ${renProto.status}`);
  });

  test('Bypass variations: case/query prototype pollution, stripProtectedUserFields unit check, real backup compatibility vs rogue key rejection', async () => {
    const { alice } = await ctx.setupActors('s3var');

    // Variation 1 & 2: Case variant in username check & nested query object prototype keys
    for (const bad of ['CoNsTrUcToR', 'PrOtOtYpE', 'toString']) {
      const chk = await ctx.req('GET', `/api/auth/check-username?username=${bad}`);
      assert.strictEqual(chk.json?.available, false);
    }
    const qProto = await ctx.req('GET', '/api/users/search?q=al&__proto__[polluted]=1', { token: alice.token });
    assert.strictEqual(qProto.status, 400);
    assert.strictEqual(({}).polluted, undefined);

    // Variation 3: Centralized PROTECTED_USER_FIELDS & saveUser refusal for dangerous keys
    const dbAdapter = require('../../src/database');
    assert.ok(dbAdapter.PROTECTED_USER_FIELDS instanceof Set);
    const cleaned = dbAdapter.stripProtectedUserFields({
      fullName: 'Safe Name',
      plan: 'pro',
      role: 'admin',
      isAdmin: true,
      emailVerified: true,
      firebaseUid: 'forged',
      friends: ['bob'],
      isDeleted: true
    });
    assert.deepStrictEqual(cleaned, { fullName: 'Safe Name' });
    assert.strictEqual(await dbAdapter.saveUser('constructor', { fullName: 'Bad' }), false);

    // Variation 4: Real frontend /api/backup shape works, while any unallowed property fails 400
    const validBackup = {
      version: '2.0',
      app: 'HabbitTracker',
      exportedAt: new Date().toISOString(),
      username: alice.username,
      habits: [{ id: 'h1', name: 'Read', days: ['Mon'], reminderTime: null }],
      completions: { '2026-12-18': { h1: true } },
      dailyTasks: { '2026-12-18': [{ id: 't1', name: 'Task 1', done: false, reminderTime: null }] },
      weeklyMeta: { focus: 'Reading', reward: '', affirmation: '', profileName: 'Alice', goalPercent: 90 },
      habitHistory: { h1: [{ date: '2026-12-18', status: true }] },
      activeChallenges: [{ id: 'chal1', startedAt: Date.now() }],
      activity: { highestStreak: 1, todayCompleted: 1, todayTotal: 1 }
    };
    const okBackup = await ctx.req('POST', '/api/backup', { token: alice.token, body: validBackup });
    assert.strictEqual(okBackup.status, 200, `Valid backup failed strict schema: ${okBackup.text}`);

    const badBackup = await ctx.req('POST', '/api/backup', {
      token: alice.token,
      body: { ...validBackup, role: 'admin' }
    });
    assert.strictEqual(badBackup.status, 400);

    // Variation 5: Google auth rejects extra mass-assignment keys
    const gMass = await ctx.req('POST', '/api/auth/google', {
      body: { credential: 'fake-token', role: 'admin', plan: 'pro', emailVerified: true }
    });
    assert.strictEqual(gMass.status, 400);
  });

  after(async () => {
    if (ctx) await ctx.close();
  });
});
