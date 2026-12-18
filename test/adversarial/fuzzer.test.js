'use strict';

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startTestApp } = require('./helpers');

// Deterministic PRNG for reproducible fuzz runs
function makeRng(seed = 0x5EED1337) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

describe('Part C - Zero-Dependency Mutating API Fuzzer (240+ Randomized Requests)', () => {
  let env;
  let actors;

  before(async () => {
    env = await startTestApp();
    actors = await env.setupActors('fuzz');
  });

  after(async () => {
    await env.close();
  });

  test('240 randomized fuzz payloads produce 0 5xx errors, 0 stack/secret leaks, and 0 prototype pollution', async () => {
    const rng = makeRng(20261218);
    const pick = (arr) => arr[Math.floor(rng() * arr.length)];

    const weirdValues = [
      null, undefined, true, false, 0, -1, 999999999999, NaN, Infinity,
      '', '   ', 'a'.repeat(500), '\x00\x07\u202e', '😀🔥💀',
      "<script>alert('fuzz')</script>", "'; DROP TABLE users;--",
      { $ne: null }, { $gt: '' }, ['arr1', 'arr2'],
      { nested: { deep: { level: 3 } } },
      '../../../etc/passwd', '%2e%2e%2f.env', 'http://169.254.169.254/latest/meta-data/'
    ];

    const endpoints = [
      { method: 'POST', path: '/api/auth/login', auth: 'none', keys: ['username', 'password'] },
      { method: 'POST', path: '/api/auth/register', auth: 'none', keys: ['username', 'fullName', 'className', 'password'] },
      { method: 'PUT', path: '/api/user/profile', auth: 'alice', keys: ['fullName', 'className', 'email', 'bloodGroup', 'photo', 'username'] },
      { method: 'POST', path: '/api/sync', auth: 'alice', keys: ['basic_habit_names', 'habits', 'activity'] },
      { method: 'POST', path: '/api/backup', auth: 'alice', keys: ['habits', 'completions', 'dailyTasks', 'activity'] },
      { method: 'GET', path: '/api/users/search', auth: 'alice', queryOnly: true },
      { method: 'POST', path: '/api/friends/add', auth: 'alice', keys: ['friendUsername'] },
      { method: 'POST', path: '/api/friends/nudge', auth: 'alice', keys: ['friendUsername', 'emoji'] },
      { method: 'POST', path: '/api/messages', auth: 'alice', keys: ['friendUsername', 'text', 'replyToId'] },
      { method: 'POST', path: '/api/payments/create-order', auth: 'alice', keys: ['planId', 'challengeId', 'couponCode', 'priceCents'] },
      { method: 'POST', path: '/api/payments/redeem-coupon', auth: 'alice', keys: ['code', 'planId'] },
      { method: 'POST', path: '/api/ai/coach', auth: 'alice', keys: ['prompt', 'habits'] },
      { method: 'GET', path: '/api/admin/stats', auth: 'mallory', queryOnly: true },
      { method: 'POST', path: '/api/csp-report', auth: 'none', keys: ['csp-report', 'arbitrary'] }
    ];

    let totalRequests = 0;
    const failures = [];

    for (let i = 0; i < 240; i++) {
      const ep = pick(endpoints);
      const token = ep.auth === 'alice' ? actors.alice.token : (ep.auth === 'mallory' ? actors.mallory.token : undefined);

      let urlPath = ep.path;
      let body;
      let rawBody;

      if (ep.queryOnly) {
        const qVal = encodeURIComponent(String(pick(weirdValues)));
        const extra = rng() > 0.7 ? '&__proto__[polluted]=1' : (rng() > 0.5 ? '&q[$ne]=1' : '');
        urlPath = `${ep.path}?q=${qVal}${extra}`;
      } else if (rng() < 0.08) {
        // Malformed JSON / prototype-pollution raw JSON string
        rawBody = pick([
          '{"__proto__":{"polluted":true}}',
          '{"constructor":{"prototype":{"polluted":true}}}',
          '{"a":'.repeat(14) + '1' + '}'.repeat(14),
          '{bad json'
        ]);
      } else {
        body = {};
        const keyCount = 1 + Math.floor(rng() * ep.keys.length);
        for (let k = 0; k < keyCount; k++) {
          const key = pick(ep.keys);
          body[key] = pick(weirdValues);
        }
        if (rng() < 0.15) body.role = 'admin';
        if (rng() < 0.15) body.plan = 'pro';
      }

      const res = await env.req(ep.method, urlPath, {
        token,
        body,
        rawBody,
        headers: rawBody ? { 'Content-Type': 'application/json' } : {}
      });
      totalRequests += 1;

      if (res.status >= 500) {
        failures.push(`${ep.method} ${urlPath} -> ${res.status}: ${res.text}`);
      }
      if (/SyntaxError:|TypeError:|ReferenceError:|at Object\.|SESSION_SECRET|ADMIN_PASSWORD/i.test(res.text)) {
        failures.push(`Leak in ${ep.method} ${urlPath}: ${res.text.slice(0, 120)}`);
      }
      assert.equal(({}).polluted, undefined, 'Object.prototype must never be polluted');
    }

    assert.ok(totalRequests >= 240);
    assert.deepEqual(failures, [], `Fuzzer detected 5xx/leaks:\n${failures.join('\n')}`);
  });
});
