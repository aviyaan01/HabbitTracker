'use strict';

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startTestApp } = require('./helpers');
const logger = require('../../src/logger');

const FORBIDDEN_SECRET_KEYS = new Set([
  'password', 'passwordhash', 'pendingemail', 'tokenhash', 'secret',
  'googlesub', 'sessionsecret', 'stripekey'
]);

function findForbiddenKeys(obj, trail = '', found = []) {
  if (!obj || typeof obj !== 'object') return found;
  if (Array.isArray(obj)) {
    obj.forEach((v, idx) => findForbiddenKeys(v, `${trail}[${idx}]`, found));
    return found;
  }
  for (const [k, v] of Object.entries(obj)) {
    const kl = k.toLowerCase();
    if (FORBIDDEN_SECRET_KEYS.has(kl)) {
      found.push(`${trail}.${k}`);
    }
    if (v && typeof v === 'object') {
      findForbiddenKeys(v, `${trail}.${k}`, found);
    }
  }
  return found;
}

describe('Step 12 - Privacy, Stranger PII Redaction, Logger Masking & GDPR Erasure', () => {
  let env;
  let actors;
  let dbAdapter;

  before(async () => {
    env = await startTestApp();
    dbAdapter = require('../../src/database');
    actors = await env.setupActors('s12');
    // Populate Bob with sensitive fields + Firebase UID + bloodGroup + pendingEmail
    await dbAdapter.saveUser(actors.bob.username, {
      uid: 'firebase_uid_bob_9876543210abc',
      firebaseUid: 'firebase_uid_bob_9876543210abc',
      googleSub: '112233445566778899001',
      email: 'bob.private@example.com',
      emailVerified: true,
      pendingEmail: 'bob.newpending@example.com',
      bloodGroup: 'O-',
      className: 'Grade 11B'
    });
  });

  after(async () => {
    await env.close();
  });

  test('A2-18: /api/users/search never exposes Firebase uid, email, bloodGroup, className, or secrets to strangers', async () => {
    const searchRes = await env.req('GET', `/api/users/search?q=${encodeURIComponent(actors.bob.username)}`, {
      token: actors.mallory.token
    });
    assert.equal(searchRes.status, 200);
    const bobEntry = (searchRes.json?.users || []).find((u) => u.username === actors.bob.username);
    assert.ok(bobEntry, 'Bob should appear in directory search');

    // Stranger must NOT receive Bob's Firebase UID or PII
    assert.equal(bobEntry.uid, null, `Stranger received Bob's Firebase uid: ${bobEntry.uid}`);
    assert.equal(bobEntry.email, undefined);
    assert.equal(bobEntry.pendingEmail, undefined);
    assert.equal(bobEntry.bloodGroup, undefined);
    assert.equal(bobEntry.className, undefined);
    assert.equal(bobEntry.firebaseUid, undefined);
    assert.deepEqual(findForbiddenKeys(searchRes.json), []);
  });

  test('A2-18: Pending friend requests and confirmed-friend APIs omit stranger uid & forbidden secret keys', async () => {
    // Mallory sends friend request to Bob; neither is confirmed friends yet
    const addRes = await env.req('POST', '/api/friends/add', {
      token: actors.mallory.token,
      body: { friendUsername: actors.bob.username }
    });
    assert.equal(addRes.status, 200);

    // Search still sees request_sent without disclosing target Firebase uid
    const sRes = await env.req('GET', `/api/users/search?q=${encodeURIComponent(actors.bob.username)}`, {
      token: actors.mallory.token
    });
    const entry = (sRes.json?.users || []).find((u) => u.username === actors.bob.username);
    assert.equal(entry?.status, 'request_sent');
    assert.equal(entry?.uid, null, 'Pending request status must still conceal target uid');

    // Confirmed friend search still provides confirmed friend's safe uid (needed for realtime nudges/identity), never PII/secrets
    const aliceSearchBob = await env.req('GET', `/api/users/search?q=${encodeURIComponent(actors.bob.username)}`, {
      token: actors.alice.token
    });
    const bobAsFriend = (aliceSearchBob.json?.users || []).find((u) => u.username === actors.bob.username);
    assert.equal(bobAsFriend?.status, 'friends');
    assert.equal(bobAsFriend?.uid, 'firebase_uid_bob_9876543210abc');

    // Outgoing/incoming request endpoints must not expose pending peer Firebase uids
    const malReqs = await env.req('GET', '/api/friends/requests', { token: actors.mallory.token });
    assert.equal(malReqs.status, 200);
    const outBob = (malReqs.json?.outgoing || []).find((u) => u.username === actors.bob.username);
    assert.ok(outBob);
    assert.equal(outBob.uid, null, `Outgoing request leaked Bob's uid: ${outBob.uid}`);

    // Log redaction variation: URL query containing email address must also be masked
    const pathLogClean = logger.sanitizeMeta({ path: '/api/users/search?q=Alice.Secret@Domain.com' });
    assert.doesNotMatch(JSON.stringify(pathLogClean), /Alice\.Secret@Domain\.com/i);

    // Confirmed friend endpoints never leak secrets, emails, or bloodGroup
    const aliceFriends = await env.req('GET', '/api/friends', { token: actors.alice.token });
    assert.equal(aliceFriends.status, 200);
    assert.deepEqual(findForbiddenKeys(aliceFriends.json), []);

    // Confirmed friend profile intentionally shares friend badge (bloodGroup) ONLY after acceptance,
    // and NEVER leaks email, pendingEmail, passwordHash, googleSub, or secrets.
    const friendProfile = await env.req('GET', `/api/friends/${actors.bob.username}`, { token: actors.alice.token });
    assert.equal(friendProfile.status, 200);
    assert.equal(friendProfile.json?.email, undefined);
    assert.deepEqual(findForbiddenKeys(friendProfile.json), []);

    // Leaderboard never leaks PII (uid, email, bloodGroup, className)
    const lbRes = await env.req('GET', '/api/leaderboard', { token: actors.alice.token });
    assert.equal(lbRes.status, 200);
    for (const row of (lbRes.json?.leaderboard || [])) {
      assert.equal(row.email, undefined);
      assert.equal(row.bloodGroup, undefined);
      assert.equal(row.className, undefined);
      assert.equal(row.uid, undefined);
    }

    // Non-friend /api/friends/:username denied 403 with zero PII
    const strangerProfile = await env.req('GET', `/api/friends/${actors.bob.username}`, { token: actors.mallory.token });
    assert.equal(strangerProfile.status, 403);
    assert.equal(strangerProfile.json?.uid, undefined);
    assert.equal(strangerProfile.json?.bloodGroup, undefined);
    assert.equal(strangerProfile.json?.className, undefined);
  });

  test('A2-12: Logger redacts emails, API keys, secrets, Bearer tokens, and nested PII', () => {
    assert.equal(typeof logger.sanitizeMeta, 'function', 'logger.sanitizeMeta must be exported');

    const dirtyMeta = {
      userEmail: 'victim.person@example.com',
      nested: [{ contact: 'Reach out to Alice.Dev+tag@Company.co.uk or admin@habbittracker.app' }],
      msg: `Outbound call failed key=${'AIza' + 'SyDummyKey1234567890abcdef'} andBearer Bearer eyJhbGciOiJIUzI1NiJ9.abc.def\r\nFAKE_LOG`,
      oauth: `client_secret=${'GOCSPX' + '-TestSecretToken12345678'}`,
      customSession: 'ht_abcdef1234567890abcdef',
      stripe: 'sk_' + 'live_51TestSecretValue9999999'
    };

    const clean = logger.sanitizeMeta(dirtyMeta);
    const serialized = JSON.stringify(clean);

    assert.doesNotMatch(serialized, /victim\.person@example\.com/i);
    assert.doesNotMatch(serialized, /Alice\.Dev\+tag@Company\.co\.uk/i);
    assert.doesNotMatch(serialized, /admin@habbittracker\.app/i);
    assert.doesNotMatch(serialized, /AIzaSyDummyKey/);
    assert.doesNotMatch(serialized, /GOCSPX-TestSecretToken/);
    assert.doesNotMatch(serialized, /ht_abcdef1234567890/);
    assert.doesNotMatch(serialized, /sk_live_51TestSecret/);
    assert.doesNotMatch(serialized, /eyJhbGciOiJIUzI1NiJ9/);
    assert.doesNotMatch(serialized, /[\r\n]/);
  });

  test('A2-20: privacy-policy.html accurately states bcrypt (cost 12) and discloses AI Coach Gemini redaction & retention', () => {
    const html = fs.readFileSync(path.resolve(__dirname, '..', '..', 'privacy-policy.html'), 'utf8');
    assert.doesNotMatch(html, /SHA-256 with salt/i, 'privacy-policy.html still contains inaccurate SHA-256 claim');
    assert.match(html, /bcrypt/i, 'privacy-policy.html must disclose bcrypt password hashing');
    assert.match(html, /Gemini/i, 'privacy-policy.html must disclose Google Gemini API usage for AI Coach');
    assert.match(html, /redact/i, 'privacy-policy.html must disclose PII redaction before AI Coach requests');
  });

  test('GDPR purge removes expired account login throttle records alongside user/private/session docs', async () => {
    const victim = await env.registerUser('s12_purge_u');
    await dbAdapter.recordLoginFailure(victim.username, { threshold: 5, windowMs: 60000, baseLockMs: 30000, maxLockMs: 60000 });
    assert.ok(await dbAdapter.getLoginThrottle(victim.username), 'Throttle record should exist prior to purge');

    // Soft-delete with expired deletion timestamp (>30 days ago)
    const expiredTs = new Date(Date.now() - 35 * 24 * 60 * 60 * 1000).toISOString();
    await dbAdapter.saveUser(victim.username, {
      isDeleted: true,
      deleted_at: expiredTs,
      deletionScheduledAt: expiredTs
    });

    const purgeRes = await dbAdapter.purgeExpiredDeletedUsers({ retentionDays: 30, dryRun: false });
    assert.ok(purgeRes.purgedUsers.includes(victim.username));

    const remainingThrottle = await dbAdapter.getLoginThrottle(victim.username);
    assert.equal(remainingThrottle, null, 'Expired account _login_attempts record must be deleted on purge');
  });
});
