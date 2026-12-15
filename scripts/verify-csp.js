#!/usr/bin/env node
'use strict';

/**
 * Automated real-browser CSP verification script (zero extra npm dependencies).
 * Boots the real Express app with Helmet CSP, launches headless Chrome/Edge via CDP,
 * loads /login and / (authenticated), and fails (exit code 1) on any Content Security Policy violation.
 *
 * Usage: node scripts/verify-csp.js
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const net = require('net');
const { spawn } = require('child_process');

function findBrowserExecutable() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  ].filter(Boolean);

  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

function fetchJson(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let body = '';
      res.on('data', chunk => { body += chunk; });
      res.on('end', () => {
        try {
          resolve(JSON.parse(body));
        } catch (err) {
          reject(err);
        }
      });
    }).on('error', reject);
  });
}

async function waitForCdpEndpoint(port, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const targets = await fetchJson(`http://127.0.0.1:${port}/json/list`);
      const pageTarget = targets.find(t => t.type === 'page' && t.webSocketDebuggerUrl);
      if (pageTarget) return pageTarget.webSocketDebuggerUrl;
    } catch (_) {
      // retry until Chrome starts listening
    }
    await new Promise(r => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for Chrome DevTools Protocol on port ${port}`);
}

class CdpClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
  }

  connect() {
    if (typeof WebSocket !== 'function') {
      throw new Error('Global WebSocket API is required (Node.js 22+). Current Node: ' + process.version);
    }
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(this.wsUrl);
      this.ws.addEventListener('open', () => resolve());
      this.ws.addEventListener('error', (err) => reject(err));
      this.ws.addEventListener('message', (ev) => {
        const msg = JSON.parse(ev.data.toString());
        if (msg.id && this.pending.has(msg.id)) {
          const { resolve: res, reject: rej } = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          if (msg.error) rej(new Error(msg.error.message || JSON.stringify(msg.error)));
          else res(msg.result);
        } else if (msg.method) {
          const handlers = this.listeners.get(msg.method) || [];
          for (const fn of handlers) fn(msg.params);
        }
      });
    });
  }

  on(method, fn) {
    if (!this.listeners.has(method)) this.listeners.set(method, []);
    this.listeners.get(method).push(fn);
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  close() {
    if (this.ws) {
      try { this.ws.close(); } catch (_) {}
    }
  }
}

async function runPageCheck(cdp, { name, url, initScript }) {
  const cspViolations = [];
  const runtimeErrors = [];
  let scriptIdentifier = null;

  const logHandler = (params) => {
    const entry = params && params.entry ? params.entry : {};
    const text = String(entry.text || '');
    if (/content security policy|csp/i.test(text) || entry.source === 'security') {
      cspViolations.push(`[Log:${entry.source || 'unknown'}] ${text}`);
    }
  };

  const consoleHandler = (params) => {
    const text = (params.args || []).map(a => a.value ?? a.description ?? '').join(' ');
    if (/content security policy|refused to (load|execute|connect|frame|apply)/i.test(text)) {
      cspViolations.push(`[Console:${params.type}] ${text}`);
    }
  };

  const exceptionHandler = (params) => {
    const details = params.exceptionDetails || {};
    const text = details.text || (details.exception && details.exception.description) || 'Unknown JS exception';
    if (/content security policy/i.test(text)) {
      cspViolations.push(`[Exception] ${text}`);
    } else {
      runtimeErrors.push(text);
    }
  };

  cdp.on('Log.entryAdded', logHandler);
  cdp.on('Runtime.consoleAPICalled', consoleHandler);
  cdp.on('Runtime.exceptionThrown', exceptionHandler);

  const cspSpyScript = `
    window.__cspViolations = [];
    document.addEventListener('securitypolicyviolation', (e) => {
      window.__cspViolations.push({
        directive: e.violatedDirective,
        effectiveDirective: e.effectiveDirective,
        blockedURI: e.blockedURI,
        sourceFile: e.sourceFile,
        lineNumber: e.lineNumber
      });
    });
    ${initScript || ''}
  `;
  const added = await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: cspSpyScript });
  scriptIdentifier = added && added.identifier;

  const loadPromise = new Promise((resolve) => {
    const onLoad = () => resolve();
    cdp.on('Page.loadEventFired', onLoad);
    setTimeout(resolve, 10000);
  });

  await cdp.send('Page.navigate', { url });
  await loadPromise;
  // Wait 2.5s for async scripts, fetch(/api/config), and deferred renders to settle
  await new Promise(r => setTimeout(r, 2500));

  const domEval = await cdp.send('Runtime.evaluate', {
    expression: `JSON.stringify({
      href: location.href,
      title: document.title,
      domViolations: window.__cspViolations || []
    })`,
    returnByValue: true
  });

  if (scriptIdentifier) {
    await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: scriptIdentifier });
  }

  const parsed = JSON.parse((domEval.result && domEval.result.value) || '{}');
  for (const v of (parsed.domViolations || [])) {
    cspViolations.push(`[DOM securitypolicyviolation] directive=${v.effectiveDirective || v.directive} blockedURI=${v.blockedURI} source=${v.sourceFile || ''}:${v.lineNumber || ''}`);
  }

  return {
    name,
    finalUrl: parsed.href,
    title: parsed.title,
    cspViolations,
    runtimeErrors
  };
}

async function main() {
  const browserPath = findBrowserExecutable();
  if (!browserPath) {
    console.error('ERROR: No Chrome/Chromium/Edge binary found. Set CHROME_PATH and retry.');
    process.exit(1);
  }

  process.env.NODE_ENV = 'test';
  const app = require('../server');
  const dbAdapter = require('../src/database');

  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const serverPort = server.address().port;
  const baseUrl = `http://127.0.0.1:${serverPort}`;

  // Create a temporary test user + session so '/' renders the authenticated main app
  const testUsername = `csp_check_${Date.now()}`;
  await dbAdapter.saveUser(testUsername, {
    username: testUsername,
    fullName: 'CSP Check User',
    email: `${testUsername}@example.com`,
    emailVerified: false,
    authProvider: 'password'
  });
  const sessionToken = await dbAdapter.createSession(testUsername, 1);

  const cdpPort = await getFreePort();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ht-csp-verify-'));
  const chrome = spawn(browserPath, [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    '--disable-dev-shm-usage',
    `--remote-debugging-port=${cdpPort}`,
    `--user-data-dir=${userDataDir}`,
    'about:blank'
  ], { stdio: 'ignore' });

  let cdp = null;
  let exitCode = 0;

  try {
    const wsUrl = await waitForCdpEndpoint(cdpPort);
    cdp = new CdpClient(wsUrl);
    await cdp.connect();
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Log.enable');

    // 1. Check /login
    const loginRes = await runPageCheck(cdp, {
      name: '/login',
      url: `${baseUrl}/login`,
      initScript: `
        window.__ENV__ = { API_BASE: ${JSON.stringify(baseUrl)} };
        try { localStorage.clear(); } catch (_) {}
      `
    });

    // 2. Check / (authenticated)
    const appRes = await runPageCheck(cdp, {
      name: '/',
      url: `${baseUrl}/`,
      initScript: `
        window.__ENV__ = { API_BASE: ${JSON.stringify(baseUrl)} };
        try {
          localStorage.setItem('habbittracker_token', ${JSON.stringify(sessionToken)});
          localStorage.setItem('currentUser', ${JSON.stringify(testUsername)});
          localStorage.setItem('habbittracker_user', ${JSON.stringify(testUsername)});
        } catch (_) {}
      `
    });

    for (const r of [loginRes, appRes]) {
      const ok = r.cspViolations.length === 0;
      console.log(`${ok ? 'PASS' : 'FAIL'} ${r.name} -> ${r.finalUrl} ("${r.title}") | CSP violations: ${r.cspViolations.length} | JS exceptions: ${r.runtimeErrors.length}`);
      if (r.cspViolations.length > 0) {
        exitCode = 1;
        for (const v of r.cspViolations) console.error('  CSP VIOLATION:', v);
      }
    }

    if (!appRes.finalUrl || appRes.finalUrl.includes('/login')) {
      console.error('FAIL: / redirected to /login instead of rendering authenticated app.');
      exitCode = 1;
    }
  } finally {
    if (cdp) cdp.close();
    try { chrome.kill('SIGKILL'); } catch (_) {}
    await new Promise(r => server.close(r));
    try { await dbAdapter.deleteUser(testUsername); } catch (_) {}
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch (_) {}
  }

  process.exit(exitCode);
}

main().catch((err) => {
  console.error('CSP verification failed:', err);
  process.exit(1);
});
