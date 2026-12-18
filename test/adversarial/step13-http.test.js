'use strict';

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startTestApp } = require('./helpers');

describe('Step 13 - HTTP Security Headers, Tightened CORS, Health Error Masking & Robots/Security.txt', () => {
  let env;
  let actors;

  before(async () => {
    env = await startTestApp();
    actors = await env.setupActors('s13');
  });

  after(async () => {
    process.env.NODE_ENV = 'test';
    await env.close();
  });

  test('A2-29: CORS rejects Origin: null, file://, and lookalike domains while permitting appassets & primary origins', async () => {
    for (const badOrigin of [
      'null',
      'file://',
      'file:///android_asset/index.html',
      'https://habbittracker-2.onrender.com.evil.com',
      'https://evil.com',
      'http://habbittracker-2.onrender.com'
    ]) {
      const r = await env.req('GET', '/api/health', {
        headers: { Origin: badOrigin }
      });
      assert.equal(r.status, 403, `Expected 403 CORS rejection for Origin=${badOrigin}, got ${r.status}`);
      assert.equal(r.headers.get('access-control-allow-origin'), null, `ACAOrigin leaked for ${badOrigin}`);
    }

    for (const goodOrigin of [
      'https://appassets.androidplatform.net',
      'https://habbittracker-2.onrender.com',
      'https://habbittracker-2.onrender.com/',
      'http://localhost:3000'
    ]) {
      const r = await env.req('GET', '/api/health', {
        headers: { Origin: goodOrigin }
      });
      assert.equal(r.status, 200, `Expected 200 for allowed Origin=${goodOrigin}, got ${r.status}`);
      assert.equal(r.headers.get('access-control-allow-origin'), goodOrigin);
    }

    // Variation: OPTIONS preflight with Origin: null & localhost in production mode are rejected
    const preflightBad = await env.req('OPTIONS', '/api/auth/login', {
      headers: { Origin: 'null', 'Access-Control-Request-Method': 'POST' }
    });
    assert.equal(preflightBad.status, 403);
    assert.equal(preflightBad.headers.get('access-control-allow-origin'), null);

    const origEnv = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = 'production';
      const localInProd = await env.req('GET', '/api/health', {
        headers: { Origin: 'http://localhost:3000' }
      });
      assert.equal(localInProd.status, 403, 'localhost CORS must be blocked in production mode');
    } finally {
      process.env.NODE_ENV = origEnv;
    }
  });

  test('A2-29: Responses enforce HSTS, Referrer-Policy, Permissions-Policy, X-Content-Type-Options, and /api/* no-store', async () => {
    const htmlRes = await env.req('GET', '/login.html');
    assert.equal(htmlRes.status, 200);
    assert.match(htmlRes.headers.get('strict-transport-security') || '', /max-age=\d+.*includeSubDomains/i);
    assert.equal(htmlRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(htmlRes.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
    assert.match(htmlRes.headers.get('permissions-policy') || '', /camera=\(\)/i);

    const apiRes = await env.req('GET', '/api/user/profile', { token: actors.alice.token });
    assert.equal(apiRes.status, 200);
    assert.match(apiRes.headers.get('cache-control') || '', /no-store/i);
    assert.match(apiRes.headers.get('x-robots-tag') || '', /noindex/i);
  });

  test('A2-29: /api/health masks internal DB error strings when NODE_ENV=production', async () => {
    const dbAdapter = require('../../src/database');
    const origCheckHealth = dbAdapter.checkHealth.bind(dbAdapter);
    const origEnv = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = 'production';
      dbAdapter.checkHealth = async () => ({
        healthy: false,
        error: 'INTERNAL_FIREBASE_SECRET_PATH /opt/render/key.json ENOTFOUND 10.0.0.4:443'
      });
      const prodUnhealthy = await env.req('GET', '/api/health');
      assert.equal(prodUnhealthy.status, 503);
      assert.doesNotMatch(prodUnhealthy.text, /INTERNAL_FIREBASE_SECRET_PATH|\/opt\/render|10\.0\.0\.4/i);
      assert.match(prodUnhealthy.json?.database?.error || '', /connectivity probe failed/i);

      dbAdapter.checkHealth = async () => {
        throw new Error('RAW_STACK_SECRET_DB_URI postgres://user:pass@10.0.0.5');
      };
      const prodThrown = await env.req('GET', '/api/health');
      assert.equal(prodThrown.status, 503);
      assert.doesNotMatch(prodThrown.text, /RAW_STACK_SECRET_DB_URI|postgres:\/\//i);
    } finally {
      dbAdapter.checkHealth = origCheckHealth;
      process.env.NODE_ENV = origEnv;
    }
  });

  test('A2-29: /robots.txt disallows /admin and /api/ and /.well-known/security.txt returns RFC 9116 policy', async () => {
    const robots = await env.req('GET', '/robots.txt');
    assert.equal(robots.status, 200);
    assert.match(robots.headers.get('content-type') || '', /text\/plain/i);
    assert.match(robots.text, /Disallow:\s*\/admin/i);
    assert.match(robots.text, /Disallow:\s*\/api\//i);

    const secTxt = await env.req('GET', '/.well-known/security.txt');
    assert.equal(secTxt.status, 200);
    assert.match(secTxt.headers.get('content-type') || '', /text\/plain/i);
    assert.match(secTxt.text, /Contact:/i);
    assert.match(secTxt.text, /Expires:/i);
  });
});
