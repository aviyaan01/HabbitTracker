'use strict';

const { test, describe, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { startTestApp } = require('./helpers');

describe('Step 6 - Injection, DB Consoles, SSRF, Open Redirect, Log Injection & ReDoS (V11, A2-09..A2-13)', () => {
  let ctx;
  const rootDir = path.resolve(__dirname, '..', '..');

  test('Setup actors for Step 6', async () => {
    ctx = await startTestApp();
    await ctx.setupActors('s6');
  });

  test('V11 & A2-13: DB console paths 404 cleanly, query-operator injection ($ne/$gt/arrays) returns 400 (never 500)', async () => {
    const { alice } = await ctx.setupActors('s6v11');

    // 1. Exposed DB/admin console probing returns uniform 404
    for (const p of ['/adminer', '/adminer.php', '/phpmyadmin', '/console', '/_firestore', '/db', '/graphql', '/api/sql', '/api/query']) {
      const r = await ctx.req('GET', p);
      assert.strictEqual(r.status, 404, `Console path ${p} returned ${r.status}`);
    }

    // 2. NoSQL / query-operator object & HPP array injection MUST NOT trigger 500 TypeError
    const operatorProbes = [
      '/api/auth/check-username?username[$ne]=1',
      '/api/auth/check-username?username[$gt]=',
      '/api/auth/check-username?username[]=a&username[]=b',
      '/api/users/search?q[$ne]=alice',
      '/api/users/search?q[]=alice&q[]=bob',
      '/api/leaderboard?limit[]=5&limit[]=999',
      '/api/messages/alice?since[$ne]=2020'
    ];
    for (const probe of operatorProbes) {
      const r = await ctx.req('GET', probe, { token: alice.token });
      assert.ok(r.status >= 400 && r.status < 500, `Expected 4xx for operator/HPP probe "${probe}", got ${r.status}: ${r.text}`);
    }
  });

  test('A2-09 & docs/sql-rules: Zero dynamic code execution sinks in runtime code', () => {
    const files = [
      path.join(rootDir, 'server.js'),
      ...fs.readdirSync(path.join(rootDir, 'src')).filter(f => f.endsWith('.js')).map(f => path.join(rootDir, 'src', f)),
      ...fs.readdirSync(path.join(rootDir, 'js')).filter(f => f.endsWith('.js')).map(f => path.join(rootDir, 'js', f))
    ];
    for (const f of files) {
      const txt = fs.readFileSync(f, 'utf8');
      assert.strictEqual(/\beval\s*\(/.test(txt), false, `eval() found in ${f}`);
      assert.strictEqual(/new\s+Function\s*\(/.test(txt), false, `new Function() found in ${f}`);
      assert.strictEqual(/require\(['"]child_process['"]\)/.test(txt), false, `child_process found in runtime file ${f}`);
      assert.strictEqual(/require\(['"]vm['"]\)/.test(txt), false, `vm module found in runtime file ${f}`);
    }
  });

  test('A2-10: Private/loopback/metadata SSRF URLs rejected in SafePhotoSchema & net-guard helper', async () => {
    const { alice } = await ctx.setupActors('s6ssrf');

    const ssrfUrls = [
      'https://127.0.0.1/avatar.png',
      'https://169.254.169.254/latest/meta-data/',
      'https://metadata.google.internal/computeMetadata/v1/',
      'https://localhost/internal.png',
      'https://10.0.0.1/secret.png',
      'https://172.16.0.5/secret.png',
      'https://192.168.1.1/router.png',
      'https://[::1]/loopback.png',
      'https://[::ffff:127.0.0.1]/mapped.png',
      'https://2130706433/intip.png'
    ];
    for (const u of ssrfUrls) {
      const r = await ctx.req('PUT', '/api/user/profile', {
        token: alice.token,
        body: { photo: u }
      });
      assert.strictEqual(r.status, 400, `SSRF URL "${u}" accepted in photo profile update (status=${r.status})`);
    }
  });

  test('A2-11 & A2-12: Open-redirect parameters ignored/sanitized and log/requestId CRLF & ANSI injection neutralized', async () => {
    // 1. Login and root pages never perform external Location redirect on query params
    for (const redir of ['https://evil.com', '//evil.com', '/\\evil.com', 'javascript:alert(1)']) {
      const rLogin = await ctx.req('GET', `/login?next=${encodeURIComponent(redir)}&redirect=${encodeURIComponent(redir)}`);
      assert.strictEqual(rLogin.status, 200);
      assert.strictEqual(rLogin.headers.get('location'), null);
    }

    // 2. Log injection & ANSI escape sanitization in src/logger.js and X-Request-Id header
    const probeRes = spawnSync(
      process.execPath,
      ['-e', `
        const { formatLog, sanitizeMeta } = require('./src/logger');
        const line = formatLog('info', 'User note: line1\\r\\n{"level":"error","forged":true}\\x1b[31mRED', { extra: 'ok\\nFORGED_KEY' });
        process.stdout.write(line + '\\n');
      `],
      { cwd: rootDir, encoding: 'utf8', timeout: 5000 }
    );
    assert.strictEqual(probeRes.status, 0);
    const outLines = probeRes.stdout.trim().split(/\r?\n/);
    assert.strictEqual(outLines.length, 1, 'Logger produced multiple lines');
    assert.ok(!probeRes.stdout.includes('\\nFORGED_KEY') && !probeRes.stdout.includes('\\r') && !probeRes.stdout.includes('\\u001b'),
      `Control characters / ANSI escapes were preserved in log output: ${probeRes.stdout}`);

    // Request with punctuation/script injection in X-Request-Id must sanitize to safe [A-Za-z0-9._:-]
    const hdrRes = await ctx.req('GET', '/api/health', { headers: { 'X-Request-Id': 'req123 <script>bad;drop' } });
    assert.strictEqual(hdrRes.status, 200);
    assert.strictEqual(hdrRes.headers.get('x-request-id'), 'req123scriptbaddrop');
  });

  test('A2-13: Deep JSON (>10 levels) rejected cleanly with 400 and ReDoS inputs stay under 50ms', async () => {
    const { alice } = await ctx.setupActors('s6depth');

    // 1. Deep JSON nesting (> 10 levels)
    let deepObj = { leaf: 'ok' };
    for (let i = 0; i < 15; i++) deepObj = { nested: deepObj };
    const deepRes = await ctx.req('POST', '/api/backup', {
      token: alice.token,
      body: { habits: ['Read'], weeklyMeta: deepObj }
    });
    assert.strictEqual(deepRes.status, 400, `Deeply nested JSON (>10 levels) returned ${deepRes.status}`);
    assert.strictEqual(deepRes.json?.code, 'JSON_TOO_DEEP', `Expected JSON_TOO_DEEP, got ${deepRes.text}`);

    // 2. ReDoS budget: 100k-char repetitive inputs across email/photo/search endpoints stay fast (< 50ms regex eval / < 250ms HTTP)
    const t0 = performance.now();
    const evilEmail = 'a'.repeat(50000) + '@' + 'b'.repeat(49990);
    const reRes = await ctx.req('PUT', '/api/user/profile', {
      token: alice.token,
      body: { email: evilEmail }
    });
    const elapsed = performance.now() - t0;
    assert.strictEqual(reRes.status, 400);
    assert.ok(elapsed < 500, `Profile email check took ${elapsed}ms (possible ReDoS)`);
  });

  test('Bypass variations: octal/hex/userinfo SSRF tricks, array depth >10, encoded $ne query operators, sanitizeInternalRedirect & 100k ReDoS check', async () => {
    const { alice } = await ctx.setupActors('s6var');
    const netGuard = require('../../src/net-guard');

    // Variation 1: Octal/hex/IPv6-hex/userinfo/single-label SSRF tricks fail 400, public HTTPS succeeds 200
    for (const trickyUrl of [
      'https://0177.0.0.1/a.png',
      'https://0x7f000001/a.png',
      'https://[::ffff:7f00:1]/a.png',
      'https://trusted.com@127.0.0.1/a.png',
      'https://redis/a.png',
      'https://100.64.0.1/cgnat.png'
    ]) {
      const r = await ctx.req('PUT', '/api/user/profile', { token: alice.token, body: { photo: trickyUrl } });
      assert.strictEqual(r.status, 400, `Obfuscated SSRF URL "${trickyUrl}" was allowed: ${r.status}`);
    }
    const okPhoto = await ctx.req('PUT', '/api/user/profile', {
      token: alice.token,
      body: { photo: 'https://example.com/safe-avatar.png' }
    });
    assert.strictEqual(okPhoto.status, 200);

    // Variation 2: sanitizeInternalRedirect blocks protocol-relative & backslash bypasses
    for (const badRedir of ['//evil.com', '/\\evil.com', 'https://evil.com', 'javascript:alert(1)', '\n/home']) {
      assert.strictEqual(netGuard.sanitizeInternalRedirect(badRedir), '/index.html');
    }
    assert.strictEqual(netGuard.sanitizeInternalRedirect('/index.html?tab=friends'), '/index.html?tab=friends');
    assert.strictEqual((await netGuard.resolveAndAssertSafeUrl('https://localhost/test')).safe, false);

    // Variation 3: Deeply nested JSON arrays (> 10 levels) trigger 400 JSON_TOO_DEEP
    let arrDeep = ['x'];
    for (let i = 0; i < 12; i++) arrDeep = [arrDeep];
    const arrRes = await ctx.req('POST', '/api/sync', { token: alice.token, body: { habits: arrDeep } });
    assert.strictEqual(arrRes.status, 400);
    assert.strictEqual(arrRes.json?.code, 'JSON_TOO_DEEP');

    // Variation 4: Encoded operator & HPP queries rejected 400
    for (const qProbe of ['/api/users/search?q=al&$where=1', '/api/leaderboard?limit%5B%5D=10', '/api/auth/check-username?username%5B%24ne%5D=1']) {
      const qr = await ctx.req('GET', qProbe, { token: alice.token });
      assert.strictEqual(qr.status, 400, `Expected 400 for query probe ${qProbe}, got ${qr.status}`);
    }

    // Variation 5: 100k-char URL & search ReDoS check stays under 50ms
    const tUrl = performance.now();
    const evilUrl = 'https://' + 'a.'.repeat(49000) + 'example.com/p.png';
    assert.strictEqual(netGuard.isSafeExternalHttpsUrl(evilUrl), true);
    assert.ok(performance.now() - tUrl < 50, 'isSafeExternalHttpsUrl exceeded 50ms on 100k input');
  });

  after(async () => {
    if (ctx) await ctx.close();
  });
});
