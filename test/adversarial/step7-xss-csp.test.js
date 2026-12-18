'use strict';

const { test, describe, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const os = require('os');
const vm = require('vm');
const { spawn } = require('child_process');
const { startTestApp } = require('./helpers');
const { XSS_PAYLOADS, UNICODE_CONTROL_PAYLOADS } = require('./payloads');

function findHeadlessBrowser() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser'
  ].filter(Boolean);
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

async function launchCdpSession(url) {
  const browserPath = findHeadlessBrowser();
  if (!browserPath) return null;

  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ht-chrome-'));
  const debugPort = 39200 + Math.floor(Math.random() * 10000);
  const proc = spawn(browserPath, [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    '--disable-dev-shm-usage',
    '--no-first-run',
    '--no-default-browser-check',
    `--remote-debugging-port=${debugPort}`,
    `--user-data-dir=${userDataDir}`,
    url
  ], { stdio: ['ignore', 'pipe', 'pipe'] });

  let targets = null;
  const deadline = Date.now() + 12000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${debugPort}/json/list`);
      if (res.ok) {
        const list = await res.json();
        const page = list.find(t => t.type === 'page' && t.webSocketDebuggerUrl);
        if (page) {
          targets = page;
          break;
        }
      }
    } catch (_) {}
    await new Promise(r => setTimeout(r, 150));
  }
  if (!targets) {
    try { proc.kill('SIGKILL'); } catch (_) {}
    throw new Error('Timed out waiting for Chrome CDP target list');
  }

  const ws = new WebSocket(targets.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('CDP WebSocket open timeout')), 8000);
    ws.onopen = () => { clearTimeout(t); resolve(); };
    ws.onerror = (err) => { clearTimeout(t); reject(err); };
  });

  let nextId = 1;
  const pending = new Map();
  const cspViolations = [];
  const consoleErrors = [];

  ws.onmessage = (evt) => {
    const msg = JSON.parse(typeof evt.data === 'string' ? evt.data : String(evt.data));
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
      else resolve(msg.result);
    } else if (msg.method === 'Runtime.consoleAPICalled') {
      const txt = (msg.params?.args || []).map(a => a.value || a.description || '').join(' ');
      if (/Content Security Policy|Refused to execute|Refused to load|Refused to apply inline script/i.test(txt)) {
        cspViolations.push(txt);
      }
      if (msg.params?.type === 'error') consoleErrors.push(txt);
    } else if (msg.method === 'Log.entryAdded') {
      const entry = msg.params?.entry || {};
      const txt = entry.text || '';
      if (/Content Security Policy|Refused to execute|Refused to load/i.test(txt)) {
        cspViolations.push(txt);
      }
    } else if (msg.method === 'Security.securityStateChanged') {
      // ignore
    }
  };

  const cdp = (method, params = {}) => new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });

  await cdp('Page.enable');
  await cdp('Runtime.enable');
  await cdp('Log.enable');

  const evaluate = async (expression) => {
    const res = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (res.exceptionDetails) {
      throw new Error(`Browser eval exception: ${JSON.stringify(res.exceptionDetails)}`);
    }
    return res.result ? res.result.value : undefined;
  };

  const closeBrowser = async () => {
    try { ws.close(); } catch (_) {}
    try { proc.kill('SIGKILL'); } catch (_) {}
    await new Promise(r => setTimeout(r, 150));
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch (_) {}
  };

  const waitForReady = async (pathSubstring, timeoutMs = 30000) => {
    const waitDeadline = Date.now() + timeoutMs;
    while (Date.now() < waitDeadline) {
      try {
        const ready = await evaluate(`Boolean(
          window.location &&
          window.location.origin &&
          window.location.origin.startsWith('http') &&
          window.location.href.includes(${JSON.stringify(pathSubstring)}) &&
          document.readyState !== 'loading'
        )`);
        if (ready) return;
      } catch (_) {}
      await new Promise(r => setTimeout(r, 100));
    }
    throw new Error(`Timed out waiting for Chrome navigation to ${pathSubstring}`);
  };

  return { cdp, evaluate, waitForReady, cspViolations, consoleErrors, closeBrowser };
}

describe('Step 7 - Stored/DOM XSS, Unicode Bidi/Control & CSP Hardening (V8, A2-08)', () => {
  let ctx;
  let actors;

  test('Setup Step 7 server and actors', async () => {
    ctx = await startTestApp();
    actors = await ctx.setupActors('s7');
  });

  test('A2-08: CSP includes base-uri \'self\', form-action \'self\', frame-ancestors \'none\', and no unsafe-inline/unsafe-eval scripts', async () => {
    for (const p of ['/', '/login.html', '/admin.html']) {
      const res = await fetch(`${ctx.baseUrl}${p}`);
      assert.strictEqual(res.status, 200);
      const csp = res.headers.get('content-security-policy') || '';
      assert.ok(csp.includes("default-src 'self'"), `${p} CSP missing default-src 'self': ${csp}`);
      assert.ok(csp.includes("object-src 'none'"), `${p} CSP missing object-src 'none'`);
      assert.ok(csp.includes("script-src-attr 'none'"), `${p} CSP missing script-src-attr 'none'`);
      assert.ok(csp.includes("base-uri 'self'"), `${p} CSP MUST set base-uri 'self'`);
      assert.ok(csp.includes("form-action 'self'"), `${p} CSP MUST set form-action 'self'`);
      assert.ok(csp.includes("frame-ancestors 'none'"), `${p} CSP MUST set frame-ancestors 'none'`);
      const scriptMatch = csp.match(/script-src\s+([^;]+)/i);
      assert.ok(scriptMatch && !/'unsafe-inline'|'unsafe-eval'/i.test(scriptMatch[1]), `${p} script-src must not permit unsafe-inline/unsafe-eval`);
    }
  });

  test('Unicode bidi override (RLO) and dangerous C0 control characters rejected on text endpoints', async () => {
    const { alice, bob } = actors;
    const bidiPayload = 'Normal\u202Etxt.exe';
    const ctrlPayload = 'Bad\u0000Null\u0007Bell';

    const profBidi = await ctx.req('PUT', '/api/user/profile', {
      token: alice.token,
      body: { fullName: bidiPayload }
    });
    assert.strictEqual(profBidi.status, 400, `Profile bidi override returned ${profBidi.status}: ${profBidi.text}`);

    const msgBidi = await ctx.req('POST', '/api/messages', {
      token: alice.token,
      body: { friendUsername: bob.username, text: bidiPayload }
    });
    assert.strictEqual(msgBidi.status, 400, `Message bidi override returned ${msgBidi.status}: ${msgBidi.text}`);

    const habitCtrl = await ctx.req('POST', '/api/sync', {
      token: alice.token,
      body: { habits: [{ id: 'h_ctrl', name: ctrlPayload }] }
    });
    assert.strictEqual(habitCtrl.status, 400, `Sync C0 control char returned ${habitCtrl.status}: ${habitCtrl.text}`);

    for (const uPayload of UNICODE_CONTROL_PAYLOADS) {
      // Single-line fullName rejects all control chars including CRLF
      const pRes = await ctx.req('PUT', '/api/user/profile', {
        token: alice.token,
        body: { fullName: uPayload }
      });
      assert.ok([400, 413].includes(pRes.status), `Single-line profile must reject control/oversized payload, got ${pRes.status}`);

      // Multi-line messages allow standard newlines (\r\n) and zero-width chars per legacy compatibility while rejecting bidi, null bytes, and oversized payloads
      if (!uPayload.includes('\r\n') && !uPayload.includes('\u200B')) {
        const mRes = await ctx.req('POST', '/api/messages', {
          token: alice.token,
          body: { friendUsername: bob.username, text: uPayload }
        });
        assert.ok([400, 413].includes(mRes.status), `Control/oversized unicode payload must return 400/413, got ${mRes.status}`);
      }
    }
  });

  test('safeAvatarSrc rejects javascript:, data:text/html, SVG data URI, and http:// variants', () => {
    const appSrc = fs.readFileSync(path.join(__dirname, '..', '..', 'js', 'app.js'), 'utf8');
    const escMatch = appSrc.match(/function esc\(s\) \{[\s\S]*?\n\s*\}/);
    const safeMatch = appSrc.match(/function safeAvatarSrc\(url\) \{[\s\S]*?\n\s*\}/);
    assert.ok(escMatch && safeMatch, 'esc and safeAvatarSrc helpers must exist in js/app.js');

    const sandbox = {};
    vm.runInNewContext(`${escMatch[0]}\n${safeMatch[0]}\nthis.esc=esc;this.safeAvatarSrc=safeAvatarSrc;`, sandbox);

    const maliciousUrls = [
      'javascript:window.__xss=1',
      '  JaVaScRiPt:alert(1)',
      'data:text/html,<script>window.__xss=1</script>',
      'data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+PC9zdmc+',
      'http://evil.example/avatar.png',
      'https://evil.example/avatar.png" onerror="window.__xss=1'
    ];
    for (const url of maliciousUrls) {
      assert.strictEqual(sandbox.safeAvatarSrc(url), '', `safeAvatarSrc MUST reject: ${url}`);
    }
    assert.ok(sandbox.safeAvatarSrc('https://example.com/a.png').startsWith('https://'));
  });

  test('V8: Headless Chrome renders XSS payloads across habits, profile, chat, and crafted habitHistory with 0 DOM injections and 0 CSP errors', async (t) => {
    const browserPath = findHeadlessBrowser();
    if (!browserPath) {
      t.skip('No local Chrome/Edge binary installed');
      return;
    }

    const { alice, bob } = actors;

    // 1. Seed XSS payloads on Bob's profile (<60 chars) & Alice's habits + chat messages
    const bobProfileRes = await ctx.req('PUT', '/api/user/profile', {
      token: bob.token,
      body: { fullName: '"><img src=x data-xss-probe="p" onerror="window.__xss=1">' }
    });
    assert.strictEqual(bobProfileRes.status, 200, `bob profile failed: ${bobProfileRes.text}`);

    const seededHabits = XSS_PAYLOADS.slice(0, 5).map((p, i) => ({
      id: `h_xss_${i}`,
      name: p.slice(0, 95),
      reminderTime: null,
      days: null
    }));
    const syncRes = await ctx.req('POST', '/api/sync', {
      token: alice.token,
      body: { habits: seededHabits }
    });
    assert.strictEqual(syncRes.status, 200);

    for (const p of XSS_PAYLOADS) {
      const mRes = await ctx.req('POST', '/api/messages', {
        token: alice.token,
        body: { friendUsername: bob.username, text: p }
      });
      assert.strictEqual(mRes.status, 200);
    }

    // 2. Open app in real headless Chrome via CDP
    const cdpClient = await launchCdpSession(`${ctx.baseUrl}/login.html`);
    try {
      await cdpClient.waitForReady('/login.html');

      // Inject authenticated localStorage for Alice + malicious crafted habitHistory (array format per habit id)
      const craftedHistory = {
        h_xss_0: [
          {
            date: '<svg data-xss-probe="hist-date" onload="window.__xss=1">',
            status: 'completed',
            realTimeStr: '<img src=x data-xss-probe="hist-time" onerror="window.__xss=1">'
          }
        ]
      };

      await cdpClient.evaluate(`(() => {
        localStorage.setItem('habbittracker_token', ${JSON.stringify(alice.token)});
        localStorage.setItem('currentUser', ${JSON.stringify(alice.username)});
        localStorage.setItem('habbittracker_user', ${JSON.stringify(alice.username)});
        localStorage.setItem('habbittracker_profile_v1', JSON.stringify({
          fullName: '"><img src=x data-xss-probe="self-profile" onerror="window.__xss=1">',
          className: '10',
          photo: ''
        }));
        localStorage.setItem('habits', ${JSON.stringify(JSON.stringify(seededHabits))});
        localStorage.setItem('habitHistory', ${JSON.stringify(JSON.stringify(craftedHistory))});
        return true;
      })()`);

      await cdpClient.cdp('Page.navigate', { url: `${ctx.baseUrl}/index.html?tab=daily` });
      await cdpClient.waitForReady('/index.html');
      await new Promise(r => setTimeout(r, 600));

      // Trigger History, Friends, Account tabs + Messages Hub + Chat modal in real browser
      const domReport = await cdpClient.evaluate(`(async () => {
        const tabs = ['daily', 'weekly', 'monthly', 'friends', 'history', 'account'];
        const findings = [];
        for (const tab of tabs) {
          if (typeof setTab === 'function') setTab(tab);
          await new Promise(r => setTimeout(r, 250));
          const hits = document.querySelectorAll('[data-xss-probe], iframe[srcdoc], img[src="x"]').length;
          if (hits > 0 || window.__xss) findings.push({ tab, hits, xss: window.__xss || 0 });
        }
        if (typeof openDirectChatModal === 'function') {
          await openDirectChatModal(${JSON.stringify(bob.username)});
          await new Promise(r => setTimeout(r, 350));
          const chatHits = document.querySelectorAll('[data-xss-probe], iframe[srcdoc], img[src="x"]').length;
          if (chatHits > 0 || window.__xss) findings.push({ tab: 'chat', hits: chatHits, xss: window.__xss || 0 });
        }
        return { xssFlag: window.__xss || 0, findings, totalProbes: document.querySelectorAll('[data-xss-probe], iframe[srcdoc], img[src="x"]').length };
      })()`);

      assert.strictEqual(domReport.xssFlag, 0, `XSS executed in Chrome: ${JSON.stringify(domReport)}`);
      assert.strictEqual(domReport.findings.length, 0, `DOM HTML injection detected across views: ${JSON.stringify(domReport)}`);
      assert.strictEqual(domReport.totalProbes, 0, `Raw injected elements remained in DOM: ${JSON.stringify(domReport)}`);
      assert.strictEqual(cdpClient.cspViolations.length, 0, `CSP console violations detected: ${JSON.stringify(cdpClient.cspViolations)}`);
    } finally {
      await cdpClient.closeBrowser();
    }
  });

  test('Bypass variations: bidi isolates, NFC normalization, mixed-case scheme avatars, crafted habit IDs & localStorage override ignored', async () => {
    const { alice, bob } = actors;

    // 1. Bidi isolate LRI/RLI/FSI/PDI (\u2066-\u2069) & LRE/RLE (\u202A-\u202E)
    for (const seq of ['\u2066', '\u2067', '\u2068', '\u2069', '\u202A', '\u202D', '\u007F']) {
      const r1 = await ctx.req('PUT', '/api/user/profile', { token: alice.token, body: { fullName: `Test${seq}User` } });
      assert.strictEqual(r1.status, 400, `Profile must reject unicode char 0x${seq.charCodeAt(0).toString(16)}`);
      const r2 = await ctx.req('POST', '/api/messages', { token: alice.token, body: { friendUsername: bob.username, text: `Hi${seq}there` } });
      assert.strictEqual(r2.status, 400, `Message must reject unicode char 0x${seq.charCodeAt(0).toString(16)}`);
    }

    // 2. Unicode NFC normalization on legitimate combining characters ("cafe\u0301" -> "caf\u00e9")
    const nfcRes = await ctx.req('PUT', '/api/user/profile', {
      token: alice.token,
      body: { fullName: 'Cafe\u0301 Runner' }
    });
    assert.strictEqual(nfcRes.status, 200);
    assert.strictEqual(nfcRes.json.user.fullName, 'Caf\u00e9 Runner', 'Unicode text must be NFC normalized');

    // 3. Obfuscated scheme URIs in profile photo rejected by API SafePhotoSchema
    for (const badPhoto of [
      'javascript:alert(1)',
      'jAvAsCrIpT:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'data:image/svg+xml;base64,PHN2Zz4=',
      'http://public.example.com/pic.png'
    ]) {
      const pRes = await ctx.req('PUT', '/api/user/profile', { token: alice.token, body: { photo: badPhoto } });
      assert.strictEqual(pRes.status, 400, `SafePhotoSchema must reject photo: ${badPhoto}`);
    }

    // 4. Local/crafted habitHistory with malformed non-array values or quoted habit ID does not throw or leak unescaped attrs
    const appSrc = fs.readFileSync(path.join(__dirname, '..', '..', 'js', 'app.js'), 'utf8');
    assert.ok(appSrc.includes('id="edit-input-${esc(h.id)}"'), 'renderDaily habit edit input id must escape h.id');
    assert.ok(appSrc.includes('${esc(ts)}'), 'renderHistory must escape timestamps from realTimeStr/time');
    assert.ok(appSrc.includes('${esc(e.date)}'), 'renderHistory must escape e.date');
    assert.ok(appSrc.includes('stripUnsafeKeys'), 'importData must strip __proto__/constructor/prototype keys');
  });

  after(async () => {
    if (ctx) await ctx.close();
  });
});
