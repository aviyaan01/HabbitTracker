'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

function createIsolatedEnv() {
  process.env.NODE_ENV = 'test';
  process.env.DB_STORAGE_MODE = 'local';
  process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'ci-test-session-secret-min-32-chars!!';
  process.env.ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'ci-test-admin-password-long-enough';
  process.env.PAYMENT_WEBHOOK_SECRET = process.env.PAYMENT_WEBHOOK_SECRET || 'test-webhook-secret-min-32-chars-ok!!';
  process.env.MESSAGE_EVIDENCE_KEY = process.env.MESSAGE_EVIDENCE_KEY || 'test-evidence-key-min-32-chars-ok!!';
  process.env.GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || 'test-google-client-id.apps.googleusercontent.com';
  process.env.DISABLE_AUTH_RATE_LIMIT = 'true';
}

async function startTestApp() {
  createIsolatedEnv();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ht-adv-'));
  process.env.DB_PATH = path.join(tmpDir, 'db.json');

  // Clear module cache so each test suite can boot cleanly if isolated
  const rootDir = path.resolve(__dirname, '..', '..');
  const srvPath = path.join(rootDir, 'server.js');
  const app = require(srvPath);

  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  async function req(method, urlPath, { body, rawBody, token, headers = {} } = {}) {
    const hdrs = { Connection: 'close', ...headers };
    if (token) hdrs['Authorization'] = `Bearer ${token}`;
    let payload = rawBody;
    if (rawBody === undefined && body !== undefined) {
      hdrs['Content-Type'] = hdrs['Content-Type'] || 'application/json';
      payload = typeof body === 'string' ? body : JSON.stringify(body);
    }
    const res = await fetch(`${baseUrl}${urlPath}`, {
      method,
      headers: hdrs,
      body: payload,
      redirect: 'manual'
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch (_) {}
    return { status: res.status, headers: res.headers, text, json };
  }

  async function registerUser(username, overrides = {}) {
    const suffix = Math.random().toString(36).slice(2, 6);
    const uname = (username || `adv_${suffix}`).toLowerCase();
    const res = await req('POST', '/api/auth/register', {
      body: {
        username: uname,
        fullName: overrides.fullName || `User ${uname}`,
        className: overrides.className || 'Grade 10',
        password: overrides.password || 'StrongPass#123'
      }
    });
    if (res.status !== 200 || !res.json?.token) {
      throw new Error(`Failed registering ${uname}: ${res.status} ${res.text}`);
    }
    return { username: uname, token: res.json.token, password: overrides.password || 'StrongPass#123' };
  }

  async function makeFriends(uA, uB) {
    await req('POST', '/api/friends/add', { token: uA.token, body: { friendUsername: uB.username } });
    await req('POST', '/api/friends/accept', { token: uB.token, body: { friendUsername: uA.username } });
  }

  async function loginAdmin() {
    const res = await req('POST', '/api/admin/login', {
      body: { password: process.env.ADMIN_PASSWORD }
    });
    if (res.status !== 200 || !res.json?.token) {
      throw new Error(`Failed admin login: ${res.status} ${res.text}`);
    }
    return res.json.token;
  }

  async function setupActors(tag = Date.now().toString(36).slice(-4)) {
    const alice = await registerUser(`al_${tag}`);
    const bob = await registerUser(`bo_${tag}`);
    const mallory = await registerUser(`ma_${tag}`);
    const blocked = await registerUser(`bl_${tag}`);
    await makeFriends(alice, bob);
    // blocked sends request and alice rejects/unfriends so they are non-friends
    await req('POST', '/api/friends/add', { token: blocked.token, body: { friendUsername: alice.username } });
    await req('POST', '/api/friends/reject', { token: alice.token, body: { friendUsername: blocked.username } });
    const adminToken = await loginAdmin();
    return { alice, bob, mallory, blocked, adminToken };
  }

  async function parallel(count, fn) {
    return Promise.all(Array.from({ length: count }, (_, i) => fn(i)));
  }

  async function close() {
    if (typeof server.closeIdleConnections === 'function') server.closeIdleConnections();
    if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await new Promise((resolve) => setTimeout(resolve, 60));
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
  }

  return { app, server, baseUrl, req, registerUser, makeFriends, loginAdmin, setupActors, parallel, close };
}

module.exports = { startTestApp, createIsolatedEnv };
