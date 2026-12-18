'use strict';

const { test, describe, after } = require('node:test');
const assert = require('node:assert');
const { startTestApp } = require('./helpers');
const payloads = require('./payloads');

describe('Step 0 - Adversarial Harness Baseline & Actor Setup', () => {
  let ctx;

  test('Boots server on ephemeral port and initializes isolated actors (alice, bob, mallory, blocked, admin)', async () => {
    ctx = await startTestApp();
    const actors = await ctx.setupActors('base');

    assert.ok(actors.alice.token && actors.bob.token && actors.mallory.token && actors.blocked.token);
    assert.ok(actors.adminToken);

    const health = await ctx.req('GET', '/api/health');
    assert.strictEqual(health.status, 200);
    assert.strictEqual(health.json.status, 'ok');

    // Verify payload corpus is populated
    assert.ok(payloads.XSS_PAYLOADS.length >= 8);
    assert.ok(payloads.PATH_TRAVERSAL_PAYLOADS.length >= 20);
  });

  after(async () => {
    if (ctx) await ctx.close();
  });
});
