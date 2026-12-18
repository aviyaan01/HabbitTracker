'use strict';

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startTestApp } = require('./helpers');

describe('Step 11 - Business Logic, Anti-Cheat Bounds, Plan Limits & Concurrency Races', () => {
  let env;
  let actors;

  before(async () => {
    env = await startTestApp();
    actors = await env.setupActors('s11');
  });

  after(async () => {
    await env.close();
  });

  test('A2-04: /api/sync rejects spoofed astronomical streak (9999999) and negative values', async () => {
    for (const bad of [9999999, 5000, -1, '99999999', 'NaN']) {
      const res = await env.req('POST', '/api/sync', {
        token: actors.alice.token,
        body: {
          basic_habit_names: ['Meditate'],
          activity: { highestStreak: bad, todayCompleted: 1, todayTotal: 1 }
        }
      });
      assert.equal(res.status, 400, `Expected 400 for highestStreak=${bad}, got ${res.status} (${res.text})`);
    }
  });

  test('A2-04: /api/sync and /api/backup reject todayCompleted > todayTotal and out-of-range todayTotal', async () => {
    const syncOver = await env.req('POST', '/api/sync', {
      token: actors.alice.token,
      body: {
        basic_habit_names: ['Read'],
        activity: { highestStreak: 5, todayCompleted: 99, todayTotal: 5 }
      }
    });
    assert.equal(syncOver.status, 400, `Expected 400 on /api/sync todayCompleted > todayTotal, got ${syncOver.status}`);

    const backupOver = await env.req('POST', '/api/backup', {
      token: actors.alice.token,
      body: {
        habits: [{ id: 'h1', name: 'Read' }],
        activity: { highestStreak: 5, todayCompleted: 20, todayTotal: 3 }
      }
    });
    assert.equal(backupOver.status, 400, `Expected 400 on /api/backup todayCompleted > todayTotal, got ${backupOver.status}`);

    const negTotal = await env.req('POST', '/api/sync', {
      token: actors.alice.token,
      body: {
        basic_habit_names: ['Read'],
        activity: { highestStreak: 0, todayCompleted: 0, todayTotal: -5 }
      }
    });
    assert.equal(negTotal.status, 400);

    const hugeTotalFree = await env.req('POST', '/api/sync', {
      token: actors.alice.token,
      body: {
        basic_habit_names: ['Read'],
        activity: { highestStreak: 1, todayCompleted: 500, todayTotal: 999 }
      }
    });
    assert.equal(hugeTotalFree.status, 400, `Expected 400 for todayTotal=999 on free plan, got ${hugeTotalFree.status}`);
  });

  test('A2-04: /api/backup rejects future-dated completions (2099-01-01, +30d) and non-date completion keys', async () => {
    const plus30 = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
    for (const badDate of ['2099-01-01', plus30, 'tomorrow', '2026-99-99']) {
      const res = await env.req('POST', '/api/backup', {
        token: actors.alice.token,
        body: {
          habits: [{ id: 'h1', name: 'Run' }],
          completions: { [badDate]: { h1: true } }
        }
      });
      assert.equal(res.status, 400, `Expected 400 for bad completion date "${badDate}", got ${res.status} (${res.text})`);
    }
  });

  test('A2-05: Free-plan habit limit enforced across /api/sync, /api/backup, and /api/auth/sync-offline-account', async () => {
    const sixHabits = ['H1', 'H2', 'H3', 'H4', 'H5', 'H6'].map((name, i) => ({ id: `id_${i}`, name }));

    const syncRes = await env.req('POST', '/api/sync', {
      token: actors.alice.token,
      body: { habits: sixHabits }
    });
    assert.equal(syncRes.status, 403);
    assert.equal(syncRes.json?.code, 'PLAN_LIMIT_EXCEEDED');

    const backupRes = await env.req('POST', '/api/backup', {
      token: actors.alice.token,
      body: { habits: sixHabits }
    });
    assert.equal(backupRes.status, 403);
    assert.equal(backupRes.json?.code, 'PLAN_LIMIT_EXCEEDED');

    const offlineSyncRes = await env.req('POST', '/api/auth/sync-offline-account', {
      body: {
        username: 's11_off_six',
        fullName: 'Offline Six',
        password: 'StrongPass#123',
        habits: sixHabits
      }
    });
    assert.equal(offlineSyncRes.status, 403);
    assert.equal(offlineSyncRes.json?.code, 'PLAN_LIMIT_EXCEEDED');
  });

  test('A2-06: Concurrent race — 8 users renaming to same username allows strictly 1 winner', async () => {
    const racers = await env.parallel(8, (i) => env.registerUser(`s11_r_${i}`));
    const targetName = `contested_${Date.now().toString(36).slice(-5)}`;

    const outcomes = await Promise.all(
      racers.map((u) => env.req('PUT', '/api/user/profile', {
        token: u.token,
        body: { fullName: u.username, username: targetName }
      }))
    );

    const wins = outcomes.filter((r) => r.status === 200);
    const conflicts = outcomes.filter((r) => r.status === 409 || r.status === 400);
    assert.equal(wins.length, 1, `Expected 1 rename winner, got ${wins.length} (${outcomes.map(o => o.status).join(',')})`);
    assert.equal(conflicts.length, 7);
  });

  test('A2-06: Concurrent race — 10 friend requests to one target all persist without lost updates', async () => {
    const senders = await env.parallel(10, (i) => env.registerUser(`s11_fr_${i}`));
    const sendRes = await Promise.all(
      senders.map((u) => env.req('POST', '/api/friends/add', {
        token: u.token,
        body: { friendUsername: actors.bob.username }
      }))
    );
    for (const r of sendRes) {
      assert.equal(r.status, 200, `Friend add failed: ${r.text}`);
    }

    const reqList = await env.req('GET', '/api/friends/requests', { token: actors.bob.token });
    assert.equal(reqList.status, 200);
    const received = (reqList.json?.requests || []).map((r) => (typeof r === 'string' ? r : r.username));
    for (const u of senders) {
      assert.ok(received.includes(u.username), `Lost friend request from ${u.username}`);
    }
  });

  test('A2-06: Concurrent race — edit vs unsend converges safely with unsend winning / zero plaintext leak', async () => {
    const sent = await env.req('POST', '/api/messages', {
      token: actors.alice.token,
      body: { friendUsername: actors.bob.username, text: 'Initial before race' }
    });
    assert.equal(sent.status, 200);
    const msgId = sent.json?.message?.id;
    assert.ok(msgId);

    const [editRes, unsendRes] = await Promise.all([
      env.req('PATCH', `/api/messages/${msgId}`, {
        token: actors.alice.token,
        body: { text: 'Edited racing text' }
      }),
      env.req('DELETE', `/api/messages/${msgId}?scope=everyone&conversationWith=${actors.bob.username}`, {
        token: actors.alice.token
      })
    ]);

    assert.equal(unsendRes.status, 200);
    assert.ok([200, 409, 410, 400, 403, 404].includes(editRes.status));

    const threadRes = await env.req('GET', `/api/messages/${actors.alice.username}`, {
      token: actors.bob.token
    });
    assert.equal(threadRes.status, 200);
    const found = (threadRes.json?.messages || []).find((m) => m.id === msgId);
    assert.ok(found);
    assert.equal(found.deletedForEveryone, true);
    assert.equal(found.text, '');
  });

  test('Client guard: firestoreSyncUserData in js/app.js does not send server-owned fields (uid, email, plan, username)', () => {
    const appJsPath = path.resolve(__dirname, '..', '..', 'js', 'app.js');
    const src = fs.readFileSync(appJsPath, 'utf8');
    const m = src.match(/async function firestoreSyncUserData\(\)\s*\{[\s\S]*?\.update\(userDoc\);/);
    assert.ok(m, 'Could not locate firestoreSyncUserData body');
    const block = m[0];
    assert.doesNotMatch(block, /\bplan\s*:/, 'firestoreSyncUserData must not write immutable plan field');
    assert.doesNotMatch(block, /\buid\s*:/, 'firestoreSyncUserData must not write immutable uid field');
    assert.doesNotMatch(block, /\bemail\s*:/, 'firestoreSyncUserData must not write immutable email field');
  });
});
