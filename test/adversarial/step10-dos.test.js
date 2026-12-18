'use strict';

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { URL } = require('node:url');
const { startTestApp } = require('./helpers');

function openSse(baseUrl, token, extraHeaders = {}) {
  return new Promise((resolve, reject) => {
    const parsed = new URL('/api/messages/events', baseUrl);
    const req = http.request({
      hostname: parsed.hostname,
      port: parsed.port,
      path: parsed.pathname,
      method: 'GET',
      agent: false,
      headers: {
        Authorization: `Bearer ${token}`,
        Connection: 'keep-alive',
        ...extraHeaders
      }
    }, (res) => {
      let body = '';
      if (res.statusCode !== 200) {
        res.on('data', (c) => { body += c.toString(); });
        res.on('end', () => {
          let json = null;
          try { json = JSON.parse(body); } catch (_) {}
          resolve({ status: res.statusCode, headers: res.headers, body, json, req, res });
        });
        return;
      }
      const onData = (chunk) => {
        body += chunk.toString();
        if (body.includes('event: connected')) {
          res.removeListener('data', onData);
          resolve({ status: res.statusCode, headers: res.headers, body, req, res });
        }
      };
      res.on('data', onData);
      res.on('error', reject);
    });
    req.on('error', reject);
    req.end();
  });
}

function closeSse(conn) {
  return new Promise((resolve) => {
    if (!conn || !conn.req) return resolve();
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    if (conn.res && !conn.res.destroyed) {
      conn.res.once('close', done);
      conn.res.destroy();
    }
    if (!conn.req.destroyed) {
      conn.req.once('close', done);
      conn.req.destroy();
    }
    setTimeout(done, 15);
  });
}

describe('Step 10 - Denial of Service, SSE Caps, Slowloris Timeouts & Rate-Limit Hardening', () => {
  let env;
  let actors;
  let extraUsers = [];

  before(async () => {
    env = await startTestApp();
    actors = await env.setupActors('s10');
    extraUsers = [
      await env.registerUser('s10_u1'),
      await env.registerUser('s10_u2'),
      await env.registerUser('s10_u3'),
      await env.registerUser('s10_u4')
    ];
  });

  after(async () => {
    delete process.env.TEST_AUTH_RATE_LIMIT;
    delete process.env.REGISTRATION_ENABLED;
    delete process.env.MAX_CONCURRENT_BCRYPT;
    delete process.env.MAX_QUEUED_BCRYPT;
    await env.close();
  });

  test('SSE headers include X-Accel-Buffering: no and per-user cap (max 5) rejects 6th connection with 429', async () => {
    const conns = [];
    try {
      for (let i = 0; i < 5; i++) {
        const c = await openSse(env.baseUrl, actors.alice.token, { 'X-Forwarded-For': `10.10.1.${i + 1}` });
        assert.equal(c.status, 200, `Connection ${i + 1} should succeed`);
        assert.match(String(c.headers['content-type'] || ''), /text\/event-stream/);
        assert.equal(String(c.headers['x-accel-buffering'] || '').toLowerCase(), 'no');
        conns.push(c);
      }

      const sixth = await openSse(env.baseUrl, actors.alice.token, { 'X-Forwarded-For': '10.10.1.99' });
      assert.equal(sixth.status, 429);
      assert.equal(sixth.json?.code, 'SSE_LIMIT_EXCEEDED');

      // Releasing 1 slot frees capacity cleanly
      await closeSse(conns.pop());
      await new Promise((r) => setTimeout(r, 30));
      const replacement = await openSse(env.baseUrl, actors.alice.token, { 'X-Forwarded-For': '10.10.1.100' });
      assert.equal(replacement.status, 200);
      conns.push(replacement);
    } finally {
      await Promise.all(conns.map(closeSse));
      await new Promise((r) => setTimeout(r, 40));
    }
  });

  test('Per-IP SSE cap (max 15) blocks multi-account socket exhaustion from a single IP', async () => {
    const conns = [];
    const sharedIp = '198.51.100.44';
    try {
      // 3 accounts x 5 SSE streams = 15 streams from identical client IP
      for (let u = 0; u < 3; u++) {
        for (let k = 0; k < 5; k++) {
          const c = await openSse(env.baseUrl, extraUsers[u].token, { 'X-Forwarded-For': sharedIp });
          assert.equal(c.status, 200, `User ${u} conn ${k + 1} under IP cap should succeed`);
          conns.push(c);
        }
      }
      // 4th distinct account from same IP must still hit per-IP cap (16th total)
      const overflow = await openSse(env.baseUrl, extraUsers[3].token, { 'X-Forwarded-For': sharedIp });
      assert.equal(overflow.status, 429);
      assert.equal(overflow.json?.code, 'SSE_LIMIT_EXCEEDED');
    } finally {
      await Promise.all(conns.map(closeSse));
      await new Promise((r) => setTimeout(r, 40));
    }
  });

  test('1,000 SSE open/close cycles clean up sockets, timers, and memory without leaking slots', async () => {
    assert.equal(typeof env.app._getSseStats, 'function', 'app._getSseStats helper must be exposed');
    const heapBefore = process.memoryUsage().heapUsed;

    for (let batch = 0; batch < 250; batch++) {
      const conns = await Promise.all([
        openSse(env.baseUrl, extraUsers[0].token, { 'X-Forwarded-For': '192.0.2.10' }),
        openSse(env.baseUrl, extraUsers[1].token, { 'X-Forwarded-For': '192.0.2.11' }),
        openSse(env.baseUrl, extraUsers[2].token, { 'X-Forwarded-For': '192.0.2.12' }),
        openSse(env.baseUrl, extraUsers[3].token, { 'X-Forwarded-For': '192.0.2.13' })
      ]);
      for (const c of conns) {
        assert.equal(c.status, 200);
      }
      await Promise.all(conns.map(closeSse));
    }

    await new Promise((r) => setTimeout(r, 60));
    const stats = env.app._getSseStats();
    assert.equal(stats.totalConnections, 0);
    assert.equal(stats.activeUsers, 0);
    assert.equal(stats.activeIps, 0);

    const heapDeltaMb = (process.memoryUsage().heapUsed - heapBefore) / (1024 * 1024);
    assert.ok(heapDeltaMb < 48, `Expected bounded heap delta (<48MB), got ${heapDeltaMb.toFixed(2)}MB`);
  });

  test('HTTP server timeout hardening configures Slowloris headersTimeout & requestTimeout bounds', () => {
    assert.equal(typeof env.app._configureServerTimeouts, 'function', 'app._configureServerTimeouts must exist');
    const dummyServer = http.createServer();
    env.app._configureServerTimeouts(dummyServer);
    assert.ok(dummyServer.requestTimeout > 0 && dummyServer.requestTimeout <= 30000);
    assert.ok(dummyServer.headersTimeout > 0 && dummyServer.headersTimeout <= 15000);
    assert.ok(dummyServer.keepAliveTimeout >= 60000);
    dummyServer.close();
  });

  test('Bcrypt semaphore bounds active concurrency and sheds overload fast with 503', async () => {
    assert.equal(typeof env.app._getBcryptQueueStats, 'function', 'app._getBcryptQueueStats must exist');
    env.app._resetBcryptQueueStats?.();
    process.env.MAX_CONCURRENT_BCRYPT = '2';
    process.env.MAX_QUEUED_BCRYPT = '3';

    const results = await env.parallel(14, (idx) =>
      env.req('POST', '/api/auth/login', {
        headers: { 'X-Forwarded-For': `203.0.113.${idx + 10}` },
        body: { username: `storm_u_${idx}`, password: 'WrongPassword#123' }
      })
    );

    const stats = env.app._getBcryptQueueStats();
    assert.ok(stats.maxObservedActive <= 2, `Active bcrypt jobs exceeded semaphore cap: ${stats.maxObservedActive}`);
    assert.ok(results.some((r) => r.status === 503 && r.json?.code === 'AUTH_BUSY'),
      `Expected overload shedding 503 AUTH_BUSY, got statuses: ${results.map((r) => r.status).join(',')}`);
    assert.ok(results.every((r) => r.status === 401 || r.status === 429 || r.status === 503));
  });

  test('Variation: X-Forwarded-For spoofing (multiple hops, whitespace, proxy IP reuse) cannot bypass authRateLimiter', async () => {
    process.env.MAX_CONCURRENT_BCRYPT = '8';
    process.env.MAX_QUEUED_BCRYPT = '64';
    process.env.TEST_AUTH_RATE_LIMIT = 'true';

    // Simulate Render's 1-hop trusted proxy appending real client IP on the right
    // Attacker rotates the leftmost spoofed entries on every request
    const realClientIp = '198.51.100.77';
    for (let i = 0; i < 5; i++) {
      const r = await env.req('POST', '/api/auth/login', {
        headers: { 'X-Forwarded-For': `1.2.3.${i},  10.0.0.${i} , ${realClientIp}` },
        body: { username: `xff_nobody_${i}`, password: 'WrongPassword#123' }
      });
      assert.equal(r.status, 401);
    }

    const blocked = await env.req('POST', '/api/auth/login', {
      headers: { 'X-Forwarded-For': `9.9.9.9, ${realClientIp}` },
      body: { username: 'xff_nobody_6', password: 'WrongPassword#123' }
    });
    assert.equal(blocked.status, 429);
    delete process.env.TEST_AUTH_RATE_LIMIT;
  });

  test('Variation: REGISTRATION_ENABLED=false disables new signups with 503 while existing logins keep working', async () => {
    process.env.REGISTRATION_ENABLED = 'false';
    const regBlocked = await env.req('POST', '/api/auth/register', {
      body: {
        username: 'spam_bot_acct',
        fullName: 'Spam Bot',
        className: 'Grade 10',
        password: 'StrongPass#123'
      }
    });
    assert.equal(regBlocked.status, 503);
    assert.equal(regBlocked.json?.code, 'REGISTRATION_DISABLED');

    const existingLogin = await env.req('POST', '/api/auth/login', {
      body: { username: actors.alice.username, password: actors.alice.password }
    });
    assert.equal(existingLogin.status, 200);
    delete process.env.REGISTRATION_ENABLED;
  });
});
