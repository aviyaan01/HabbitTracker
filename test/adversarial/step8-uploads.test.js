'use strict';

const { test, describe, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { startTestApp } = require('./helpers');

// Valid 1x1 PNG (89 50 4E 47 0D 0A 1A 0A + IHDR 1x1 + IDAT + IEND)
const VALID_1X1_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489' +
  '0000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex'
);

// Valid minimal SOF0 JPEG header (FF D8 FF E0 ... FF C0 00 0B 08 00 01 00 01 01 01 00 FF D9)
const VALID_1X1_JPEG = Buffer.from(
  'ffd8ffe000104a46494600010100000100010000' +
  'ffc0000b0800010001010100ffd9',
  'hex'
);

// Valid minimal VP8X WebP 1x1 header (RIFF <size> WEBP VP8X <10 bytes with w=1,h=1>)
const VALID_1X1_WEBP = Buffer.from(
  '524946461a00000057454250565038580a0000000000000000000000000000',
  'hex'
);

describe('Step 8 - File Uploads, Magic-Byte Validation & Polyglot Defense (V9, A2-10)', () => {
  let ctx;
  let actors;

  test('Setup Step 8 server and actors', async () => {
    ctx = await startTestApp();
    actors = await ctx.setupActors('s8');
  });

  test('V9: Static /uploads/shell.php, PUT/POST upload endpoints blocked cleanly and X-Content-Type-Options: nosniff set', async () => {
    for (const p of ['/uploads/shell.php', '/uploads/avatar.png', '/api/upload', '/api/uploads', '/upload']) {
      const g = await fetch(`${ctx.baseUrl}${p}`);
      assert.strictEqual(g.status, 404, `GET ${p} must return 404`);
      assert.strictEqual(g.headers.get('x-content-type-options'), 'nosniff', `GET ${p} must send nosniff`);
    }
    const postUp = await ctx.req('POST', '/api/upload', {
      token: actors.alice.token,
      body: { filename: 'shell.php', data: '<?php system($_GET["c"]); ?>' }
    });
    assert.strictEqual(postUp.status, 404);
  });

  test('V9 & A2-10: Rejects disguised PHP/HTML bytes, MIME mismatches, SVGs, GIFs & image dimension bombs in profile photo', async () => {
    const { alice } = actors;

    // 1. Disguised PHP shell labeled as image/png
    const phpB64 = Buffer.from("<?php system($_GET['cmd']); ?>").toString('base64');
    const rPhp = await ctx.req('PUT', '/api/user/profile', {
      token: alice.token,
      body: { photo: `data:image/png;base64,${phpB64}` }
    });
    assert.strictEqual(rPhp.status, 400, `PHP payload masquerading as PNG MUST be 400, got ${rPhp.status}`);

    // 2. Polyglot PNG containing trailing <script> / <?php
    const polyPng = Buffer.concat([VALID_1X1_PNG, Buffer.from('\n<!-- polyglot <script>alert(1)</script> <?php echo 1; ?> -->')]);
    const rPoly = await ctx.req('PUT', '/api/user/profile', {
      token: alice.token,
      body: { photo: `data:image/png;base64,${polyPng.toString('base64')}` }
    });
    assert.strictEqual(rPoly.status, 400, `Polyglot PNG with embedded HTML/PHP MUST be 400, got ${rPoly.status}`);

    // 3. MIME mismatch: PNG bytes sent as image/jpeg
    const rMismatch = await ctx.req('PUT', '/api/user/profile', {
      token: alice.token,
      body: { photo: `data:image/jpeg;base64,${VALID_1X1_PNG.toString('base64')}` }
    });
    assert.strictEqual(rMismatch.status, 400, `MIME mismatch (PNG bytes as JPEG) MUST be 400, got ${rMismatch.status}`);

    // 4. Dimension bomb (PNG IHDR declaring 50000 x 50000 px)
    const bombPng = Buffer.from(VALID_1X1_PNG);
    bombPng.writeUInt32BE(50000, 16);
    bombPng.writeUInt32BE(50000, 20);
    const rBomb = await ctx.req('PUT', '/api/user/profile', {
      token: alice.token,
      body: { photo: `data:image/png;base64,${bombPng.toString('base64')}` }
    });
    assert.strictEqual(rBomb.status, 400, `Dimension bomb (50000x50000) MUST be 400, got ${rBomb.status}`);

    // 5. GIF & SVG data URIs rejected
    const gifHdr = Buffer.from('GIF89a\x01\x00\x01\x00\x80\x00\x00\x00\x00\x00\xff\xff\xff!\xf9\x04\x01\x00\x00\x00\x00,\x00\x00\x00\x00\x01\x00\x01\x00\x00\x02\x02D\x01\x00;', 'binary');
    const rGif = await ctx.req('PUT', '/api/user/profile', {
      token: alice.token,
      body: { photo: `data:image/gif;base64,${gifHdr.toString('base64')}` }
    });
    assert.strictEqual(rGif.status, 400, `image/gif data URI MUST be rejected (400), got ${rGif.status}`);
  });

  test('Valid PNG, JPEG and WebP avatars within bounds succeed and double-extension filenames/SSRF URLs are blocked', async () => {
    const { alice } = actors;

    for (const [mime, buf] of [
      ['image/png', VALID_1X1_PNG],
      ['image/jpeg', VALID_1X1_JPEG],
      ['image/webp', VALID_1X1_WEBP]
    ]) {
      const okRes = await ctx.req('PUT', '/api/user/profile', {
        token: alice.token,
        body: { photo: `data:${mime};base64,${buf.toString('base64')}` }
      });
      assert.strictEqual(okRes.status, 200, `Valid ${mime} avatar failed: ${okRes.text}`);
    }

    // Bypass variations: uppercase DATA:, extra parameters ;name=shell.php;, non-image MIME, malformed base64, JPEG >2048 dims, WEBP as PNG
    const bombJpg = Buffer.from(VALID_1X1_JPEG);
    bombJpg.writeUInt16BE(4096, 25); // width=4096 in SOF0
    const variations = [
      `data:image/png;name=shell.php;base64,${VALID_1X1_PNG.toString('base64')}`,
      `data:text/html;base64,${Buffer.from('<script>1</script>').toString('base64')}`,
      `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>').toString('base64')}`,
      'data:image/png;base64,!!!NOT_BASE64!!!',
      'https://127.0.0.1/avatar.png',
      `data:image/jpeg;base64,${bombJpg.toString('base64')}`,
      `data:image/png;base64,${VALID_1X1_WEBP.toString('base64')}`
    ];
    for (const bad of variations) {
      const r = await ctx.req('PUT', '/api/user/profile', { token: alice.token, body: { photo: bad } });
      assert.strictEqual(r.status, 400, `Bypass variation MUST be rejected: ${bad.slice(0, 60)}`);
    }

    // Verify no disk upload middleware in server.js / src/ and client handleProfilePhotoSelect has no unsafe raw fallback
    const srvSrc = fs.readFileSync(path.join(__dirname, '..', '..', 'server.js'), 'utf8');
    assert.ok(!/\bmulter\b|createWriteStream|busboy/i.test(srvSrc), 'Server must not enable unapproved disk upload handlers');
    const appSrc = fs.readFileSync(path.join(__dirname, '..', '..', 'js', 'app.js'), 'utf8');
    assert.ok(!/img\.onerror[\s\S]{0,120}tempAvatarPhoto\s*=\s*e\.target\.result/.test(appSrc), 'Client img.onerror must not accept raw unverified bytes');
  });

  after(async () => {
    if (ctx) await ctx.close();
  });
});
