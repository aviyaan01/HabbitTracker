'use strict';

const { test, describe, after } = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { startTestApp } = require('./helpers');

describe('Step 1 - Secrets, File Exposure & Startup Validation (V10)', () => {
  let ctx;
  const rootDir = path.resolve(__dirname, '..', '..');

  test('Blocks 65+ sensitive paths, traversal variants, dotfiles, backups & source maps with uniform 404', async () => {
    ctx = await startTestApp();
    await ctx.setupActors('s1');

    const sensitivePaths = [
      '/.env', '/.env.local', '/.env.production', '/.env.development', '/.env.example', '/.env.bak',
      '/.git/config', '/.git/HEAD', '/.git/index', '/.gitignore', '/.gitattributes',
      '/server.js', '/src/database.js', '/src/logger.js', '/src/reserved-usernames.js',
      '/package.json', '/package-lock.json', '/firestore.rules', '/firestore.indexes.json',
      '/data/db.json', '/data/backups/', '/data/postgres-migration.sql',
      '/app/google-services.json', '/app/google-services.json.example', '/app/keystore.properties',
      '/scripts/purge-deleted-accounts.js', '/scripts/migrate-database.js',
      '/test/security.test.js', '/test/adversarial/helpers.js',
      '/docs/architecture.md', '/docs/security/route-matrix.md', '/CLAUDE.md', '/AGENTS.md',
      '/config/serviceAccountKey.json', '/firebase-debug.log',
      '/server.js.map', '/js/app.js.map', '/css/app.css.map',
      '/backup.zip', '/backup.tar.gz', '/db.bak', '/db.old', '/server.js.bak',
      '/%2e%2e/server.js', '/..%2fserver.js', '/.%2e/.env', '/public/../.env',
      '///.env', '//.env', '/.ENV', '/.Env', '/.env%00.png', '/index.html/../.env',
      '/..\\server.js', '/..\\.env', '/..%5cserver.js', '/..%5c.env',
      '/%252e%252e%252fserver.js', '/%252e%252e%252f.env',
      '/server.js.', '/server.js%20', '/SERVER~1.JS', '/.env.',
      '/css/../server.js', '/js/../package.json', '/js/../../.env',
      '/node_modules/express/package.json', '/uploads/shell.php', '/uploads/'
    ];

    assert.ok(sensitivePaths.length >= 60, 'Must test at least 60 sensitive paths');

    const observedBodies = new Set();
    for (const p of sensitivePaths) {
      const res = await ctx.req('GET', p);
      assert.strictEqual(res.status, 404, `Expected 404 for ${p}, got ${res.status}`);
      assert.ok(!res.text.includes('SESSION_SECRET') && !res.text.includes('express') && !res.text.includes('firebase-admin'),
        `Response body for ${p} leaked sensitive content`);
      observedBodies.add(res.status + ':' + res.text.trim().slice(0, 60));
    }
    // Check responses don't reveal existence differences between nonexistent paths and real files on disk
    assert.strictEqual(observedBodies.size, 1, `All 404s for sensitive paths should look uniform, saw: ${[...observedBodies].join(' | ')}`);
  });

  test('Public allowlist still serves expected web assets with valid Content-Type', async () => {
    const publicChecks = [
      { p: '/', ct: /text\/html/ },
      { p: '/index.html', ct: /text\/html/ },
      { p: '/login.html', ct: /text\/html/ },
      { p: '/sw.js', ct: /javascript/ },
      { p: '/manifest.json', ct: /manifest\+json|application\/json/ },
      { p: '/icon-192.png', ct: /image\/png/ },
      { p: '/css/app.css', ct: /text\/css/ },
      { p: '/js/app.js', ct: /javascript/ }
    ];
    for (const item of publicChecks) {
      const res = await ctx.req('GET', item.p);
      assert.strictEqual(res.status, 200, `${item.p} should return 200`);
      assert.match(res.headers.get('content-type') || '', item.ct, `${item.p} content-type mismatch`);
    }
  });

  test('Production startup refuses weak/short/deny-listed secrets including 32-char check and MESSAGE_EVIDENCE_KEY', () => {
    const validProdEnv = {
      ...process.env,
      NODE_ENV: 'production',
      DB_STORAGE_MODE: 'local',
      SESSION_SECRET: 'A_real_unique_32plus_char_session_secret_01!',
      ADMIN_PASSWORD: 'StrongAdminPassword_16plus!',
      PAYMENT_WEBHOOK_SECRET: 'B_real_unique_32plus_char_webhook_secret_02!',
      MESSAGE_EVIDENCE_KEY: 'C_real_unique_32plus_char_evidence_secret_03!',
      CORS_ORIGIN: 'https://habbittracker-2.onrender.com'
    };

    const runStartupProbe = (envOverrides) => {
      const res = spawnSync(
        process.execPath,
        ['-e', "require('./server.js'); process.exit(0);"],
        {
          cwd: rootDir,
          env: { ...validProdEnv, ...envOverrides },
          encoding: 'utf8',
          timeout: 10000
        }
      );
      return res;
    };

    // 1. Short SESSION_SECRET (< 32 chars, e.g. 20 chars) must fail closed in prod
    assert.notStrictEqual(runStartupProbe({ SESSION_SECRET: 'short_20_char_sec123' }).status, 0, 'Short <32 SESSION_SECRET must exit non-zero');
    // 2. Short PAYMENT_WEBHOOK_SECRET (< 32 chars) must fail closed in prod
    assert.notStrictEqual(runStartupProbe({ PAYMENT_WEBHOOK_SECRET: 'short_20_char_whk123' }).status, 0, 'Short <32 PAYMENT_WEBHOOK_SECRET must exit non-zero');
    // 3. Missing or short MESSAGE_EVIDENCE_KEY must fail closed in prod
    assert.notStrictEqual(runStartupProbe({ MESSAGE_EVIDENCE_KEY: '' }).status, 0, 'Missing MESSAGE_EVIDENCE_KEY must exit non-zero');
    assert.notStrictEqual(runStartupProbe({ MESSAGE_EVIDENCE_KEY: 'short_evidence_key_12' }).status, 0, 'Short <32 MESSAGE_EVIDENCE_KEY must exit non-zero');
    // 4. Short ADMIN_PASSWORD (< 16 chars)
    assert.notStrictEqual(runStartupProbe({ ADMIN_PASSWORD: 'admin_15_chars!' }).status, 0, 'Short <16 ADMIN_PASSWORD must exit non-zero');
    // 5. Deny-list values including .env.example strings & classic weak values
    for (const bad of ['supersecret123supersecret123supersec', 'admin@123', 'your_random_session_secret_key_here', 'your_payment_webhook_secret_min_16_chars']) {
      assert.notStrictEqual(runStartupProbe({ SESSION_SECRET: bad }).status, 0, `Deny-listed SESSION_SECRET "${bad}" must exit non-zero`);
    }
    assert.notStrictEqual(runStartupProbe({ ADMIN_PASSWORD: 'your_secure_admin_password_min_16_chars' }).status, 0, 'Placeholder ADMIN_PASSWORD must exit non-zero');
    // 6. Valid production secrets must exit cleanly (note: exit(0) explicitly called by probe)
    const ok = runStartupProbe({});
    assert.strictEqual(ok.status, 0, `Valid prod env failed startup: ${ok.stderr}`);
  });

  test('Logs, /api/config, /api/health and errors never leak configured secret values', async () => {
    const sentinel = 'ULTRA_CANARY_SECRET_XYZ_998877665544332211';
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ht-s1-canary-'));
    const childDbPath = path.join(tmpDir, 'db.json');
    let res;
    try {
      res = spawnSync(
        process.execPath,
        ['-e', `
          process.env.NODE_ENV='test';
          process.env.DB_STORAGE_MODE='local';
          process.env.DB_PATH=${JSON.stringify(childDbPath)};
          process.env.SESSION_SECRET='${sentinel}';
          process.env.ADMIN_PASSWORD='${sentinel}';
          process.env.PAYMENT_WEBHOOK_SECRET='${sentinel}';
          process.env.MESSAGE_EVIDENCE_KEY='${sentinel}';
          process.env.GEMINI_API_KEY='${sentinel}';
          const app = require('./server.js');
          const srv = app.listen(0, '127.0.0.1', async () => {
            const u = 'http://127.0.0.1:' + srv.address().port;
            await fetch(u + '/api/config');
            await fetch(u + '/api/health');
            await fetch(u + '/api/test-async-rejection');
            await fetch(u + '/api/auth/login', { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({username:'nobody',password:'bad'}) });
            srv.close(() => process.exit(0));
          });
        `],
        { cwd: rootDir, encoding: 'utf8', timeout: 10000 }
      );
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
    const combined = (res.stdout || '') + (res.stderr || '');
    assert.ok(!combined.includes(sentinel), 'Configured secret sentinel leaked into stdout/stderr logs');
    const cfg = await ctx.req('GET', '/api/config');
    assert.strictEqual(cfg.status, 200);
    assert.ok(!cfg.text.includes(process.env.SESSION_SECRET));
    assert.ok(!cfg.text.includes(process.env.ADMIN_PASSWORD));
  });

  test('Bypass variations: double-encoded traversal, backslash, mixed-case dotfiles, whitespace-padded deny-list, evidence key rotation & secret scanner', async () => {
    // Variation 1-3: Double-encoded traversal, mixed-case dotfile, trailing dot/backslash
    const bypassPaths = [
      '/%252e%252e%252f.env',
      '/..%5c..%5cpackage.json',
      '/.EnV.lOcAl',
      '/css/%2e%2e/server.js',
      '/api/users/..%2f..%2f.env',
      '/js/app.js%00.png'
    ];
    for (const p of bypassPaths) {
      const r = await ctx.req('GET', p);
      assert.strictEqual(r.status, 404, `Bypass path ${p} returned ${r.status}`);
      assert.deepStrictEqual(r.json, { error: 'Not found', code: 'NOT_FOUND' }, `Non-uniform 404 for ${p}`);
    }

    // Variation 4: Whitespace-padded deny-list & STRIPE_WEBHOOK_SECRET alias under 32 chars rejected in prod
    const prodProbe = spawnSync(
      process.execPath,
      ['-e', "require('./server.js'); process.exit(0);"],
      {
        cwd: rootDir,
        env: {
          ...process.env,
          NODE_ENV: 'production',
          DB_STORAGE_MODE: 'local',
          SESSION_SECRET: '   supersecret123   ',
          ADMIN_PASSWORD: 'StrongAdminPassword_16plus!',
          PAYMENT_WEBHOOK_SECRET: '',
          STRIPE_WEBHOOK_SECRET: 'short_stripe_secret',
          MESSAGE_EVIDENCE_KEY: 'C_real_unique_32plus_char_evidence_secret_03!',
          CORS_ORIGIN: 'https://habbittracker-2.onrender.com'
        },
        encoding: 'utf8',
        timeout: 10000
      }
    );
    assert.notStrictEqual(prodProbe.status, 0, 'Whitespace-padded default and short STRIPE_WEBHOOK_SECRET must fail in prod');

    // Variation 5: Evidence encryption requires MESSAGE_EVIDENCE_KEY in prod and supports MESSAGE_EVIDENCE_KEY_PREV rotation
    const { DatabaseAdapter } = require('../../src/database');
    const adapter = new DatabaseAdapter();
    const origKey = process.env.MESSAGE_EVIDENCE_KEY;
    const origPrev = process.env.MESSAGE_EVIDENCE_KEY_PREV;
    try {
      process.env.MESSAGE_EVIDENCE_KEY = 'OldRotationKey_32plus_characters_111!';
      delete process.env.MESSAGE_EVIDENCE_KEY_PREV;
      const encryptedWithOld = adapter._encryptEvidence({ text: 'secret evidence payload' });

      process.env.MESSAGE_EVIDENCE_KEY = 'NewRotationKey_32plus_characters_222!';
      assert.throws(() => adapter._decryptEvidence(encryptedWithOld), 'Old ciphertext cannot decrypt with new key alone');

      process.env.MESSAGE_EVIDENCE_KEY_PREV = 'OldRotationKey_32plus_characters_111!';
      const rotatedPlain = adapter._decryptEvidence(encryptedWithOld);
      assert.strictEqual(rotatedPlain.text, 'secret evidence payload', 'MESSAGE_EVIDENCE_KEY_PREV enables seamless rotation');
    } finally {
      if (origKey !== undefined) process.env.MESSAGE_EVIDENCE_KEY = origKey; else delete process.env.MESSAGE_EVIDENCE_KEY;
      if (origPrev !== undefined) process.env.MESSAGE_EVIDENCE_KEY_PREV = origPrev; else delete process.env.MESSAGE_EVIDENCE_KEY_PREV;
    }

    // Tracked-file secret scanner runs cleanly against repo
    const scanRes = spawnSync(process.execPath, ['scripts/scan-secrets.js', '--all'], {
      cwd: rootDir,
      encoding: 'utf8',
      timeout: 15000
    });
    assert.strictEqual(scanRes.status, 0, `Secret scanner failed:\n${scanRes.stdout}\n${scanRes.stderr}`);
  });

  after(async () => {
    if (ctx) await ctx.close();
  });
});
