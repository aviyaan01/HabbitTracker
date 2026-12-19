const { test, describe } = require('node:test');
const assert = require('node:assert');

describe('Client Logic Verification: Toggle, Streak, Backup & Restore', () => {

  // Simulate client helper functions from index.html
  function fmtDate(d) {
    const yr = d.getFullYear();
    const mo = String(d.getMonth() + 1).padStart(2, '0');
    const da = String(d.getDate()).padStart(2, '0');
    return `${yr}-${mo}-${da}`;
  }

  function isScheduledFor(habit, dateStr) {
    if (!habit.days || !habit.days.length) return true;
    const d = new Date(dateStr + 'T00:00:00');
    const dayName = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()];
    return habit.days.includes(dayName);
  }

  function createClientContext() {
    let habits = [
      { id: 'habit_1', name: 'Morning Meditation', days: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] },
      { id: 'habit_2', name: 'Evening Walk', days: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] }
    ];
    let completions = {};
    let dailyTasks = {};
    let syncError = false;

    function isDone(dateStr, habitId) {
      return !!(completions[dateStr] && completions[dateStr][habitId]);
    }

    async function toggle(dateStr, habitId) {
      if (!completions[dateStr]) completions[dateStr] = {};
      const prevVal = !!completions[dateStr][habitId];
      const newVal = !prevVal;

      // Optimistic update
      completions[dateStr][habitId] = newVal;

      // Simulated sync
      if (syncError) {
        // Rollback on failure
        completions[dateStr][habitId] = prevVal;
        return { success: false, rolledBack: true };
      }
      return { success: true, newVal };
    }

    function getStreak(habit, todayStr) {
      let streak = 0;
      const completedToday = isDone(todayStr, habit.id);
      const offset = completedToday ? 0 : -1;
      let check = new Date(todayStr + 'T00:00:00');
      check.setDate(check.getDate() + offset);
      let lookbackLimit = 730;
      while (lookbackLimit-- > 0) {
        const ds = fmtDate(check);
        if (isScheduledFor(habit, ds)) {
          if (isDone(ds, habit.id)) streak++;
          else break;
        }
        check.setDate(check.getDate() - 1);
        if (streak > 365) break;
      }
      return streak;
    }

    function restoreFromJson(rawJson) {
      const data = typeof rawJson === 'string' ? JSON.parse(rawJson) : rawJson;
      habits = (data.habits || []).filter(h => h && typeof h === 'object').map(h => {
        const safeId = (typeof h.id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(h.id))
          ? h.id
          : 'h_' + Date.now() + '_' + Math.random().toString(36).substring(2, 7);
        return {
          ...h,
          id: safeId,
          name: typeof h.name === 'string' ? h.name.slice(0, 100) : 'Untitled Habit'
        };
      });

      if (data.completions && typeof data.completions === 'object' && !Array.isArray(data.completions)) {
        completions = data.completions;
      }
      if (data.dailyTasks && typeof data.dailyTasks === 'object' && !Array.isArray(data.dailyTasks)) {
        dailyTasks = data.dailyTasks;
      } else {
        dailyTasks = {};
      }
      return { habits, completions, dailyTasks };
    }

    return {
      get habits() { return habits; },
      get completions() { return completions; },
      get dailyTasks() { return dailyTasks; },
      setSyncError(val) { syncError = val; },
      isDone,
      toggle,
      getStreak,
      restoreFromJson
    };
  }

  test('1. Habit toggle updates completion status optimistically and rolls back on sync error', async () => {
    const ctx = createClientContext();
    const today = '2026-10-24';

    assert.strictEqual(ctx.isDone(today, 'habit_1'), false);

    // Toggle ON
    const res1 = await ctx.toggle(today, 'habit_1');
    assert.strictEqual(res1.success, true);
    assert.strictEqual(ctx.isDone(today, 'habit_1'), true);

    // Toggle OFF
    const res2 = await ctx.toggle(today, 'habit_1');
    assert.strictEqual(res2.success, true);
    assert.strictEqual(ctx.isDone(today, 'habit_1'), false);

    // Test rollback on sync failure
    ctx.setSyncError(true);
    const res3 = await ctx.toggle(today, 'habit_1');
    assert.strictEqual(res3.rolledBack, true);
    assert.strictEqual(ctx.isDone(today, 'habit_1'), false, 'Must rollback to false on error');
  });

  test('2. Streak calculation accurately computes consecutive days and terminates with lookback limit', () => {
    const ctx = createClientContext();
    const habit = ctx.habits[0];

    // Day 0: today (2026-10-24)
    // Day 1: yesterday (2026-10-23)
    // Day 2: 2026-10-22
    ctx.completions['2026-10-24'] = { [habit.id]: true };
    ctx.completions['2026-10-23'] = { [habit.id]: true };
    ctx.completions['2026-10-22'] = { [habit.id]: true };
    ctx.completions['2026-10-21'] = { [habit.id]: false }; // break

    const streak = ctx.getStreak(habit, '2026-10-24');
    assert.strictEqual(streak, 3, 'Streak should be 3 consecutive days');

    // Test yesterday completed, today not yet: streak is 2 (yesterday + day before)
    delete ctx.completions['2026-10-24'][habit.id];
    const streakOngoing = ctx.getStreak(habit, '2026-10-24');
    assert.strictEqual(streakOngoing, 2, 'Streak is 2 consecutive past days');

    // Test empty schedule (corrupted): terminates safely within 730 iterations
    const emptyHabit = { id: 'empty_h', name: 'Corrupt', days: [] };
    const safeStreak = ctx.getStreak(emptyHabit, '2026-10-24');
    assert.strictEqual(safeStreak, 0, 'Empty habit schedule returns 0 without infinite loop');
  });

  test('3. Backup Restore parses valid JSON, sanitizes malicious habit IDs, and sets defaults', () => {
    const ctx = createClientContext();
    const maliciousBackup = {
      habits: [
        { id: 'valid_id_123', name: 'Safe Habit' },
        { id: 'bad"id onclick=alert(1)', name: 'Malicious Habit' },
        { id: '', name: 'Empty ID Habit' }
      ],
      completions: {
        '2026-10-24': { valid_id_123: true }
      },
      dailyTasks: null // missing dailyTasks
    };

    const restored = ctx.restoreFromJson(maliciousBackup);
    assert.strictEqual(restored.habits.length, 3);
    assert.strictEqual(restored.habits[0].id, 'valid_id_123');
    assert.ok(restored.habits[1].id.startsWith('h_'), 'Malicious ID must be replaced with sanitized safe ID');
    assert.ok(!restored.habits[1].id.includes('"'), 'ID must not contain quotes');
    assert.ok(restored.habits[2].id.startsWith('h_'), 'Empty ID must be replaced with sanitized safe ID');
    assert.deepStrictEqual(restored.dailyTasks, {}, 'Null dailyTasks must default to empty object');
    assert.strictEqual(restored.completions['2026-10-24'].valid_id_123, true);
  });

  test('4. Friend Search UI Error Handling: Differentiates 401/UNAUTHORIZED and guest/offline tokens from network failures', () => {
    function classifyFriendSearchError({ currentUser, token, err, res, data }) {
      if (!currentUser || !token || token.startsWith('offline_') || token.includes('offline_')) {
        return 'Please sign in or create an account to search for friends.';
      }
      if (res && (res.status === 401 || (data && (data.code === 'UNAUTHORIZED' || data.code === 'SESSION_EXPIRED')))) {
        return 'Please sign in or create an account to search for friends.';
      }
      if (err) {
        if (err.status === 401 || err.message === 'UNAUTHORIZED' || err.code === 'UNAUTHORIZED') {
          return 'Please sign in or create an account to search for friends.';
        }
        return 'Could not reach server. Please check your connection.';
      }
      return null;
    }

    // Unauthenticated user
    assert.strictEqual(
      classifyFriendSearchError({ currentUser: null, token: null }),
      'Please sign in or create an account to search for friends.'
    );

    // Guest / offline token
    assert.strictEqual(
      classifyFriendSearchError({ currentUser: 'guest_user', token: 'offline_12345' }),
      'Please sign in or create an account to search for friends.'
    );

    // 401 response from server
    assert.strictEqual(
      classifyFriendSearchError({ currentUser: 'testuser', token: 'valid_session', res: { status: 401 }, data: { code: 'UNAUTHORIZED' } }),
      'Please sign in or create an account to search for friends.'
    );

    // 401 / UNAUTHORIZED exception thrown by apiFetch
    const authErr = new Error('UNAUTHORIZED');
    authErr.status = 401;
    authErr.code = 'UNAUTHORIZED';
    assert.strictEqual(
      classifyFriendSearchError({ currentUser: 'testuser', token: 'valid_session', err: authErr }),
      'Please sign in or create an account to search for friends.'
    );

    // Real network failure (TypeError: Failed to fetch)
    const netErr = new TypeError('Failed to fetch');
    assert.strictEqual(
      classifyFriendSearchError({ currentUser: 'testuser', token: 'valid_session', err: netErr }),
      'Could not reach server. Please check your connection.'
    );

    // Session expired error code
    assert.strictEqual(
      classifyFriendSearchError({ currentUser: 'testuser', token: 'valid_session', res: { status: 200 }, data: { code: 'SESSION_EXPIRED' } }),
      'Please sign in or create an account to search for friends.'
    );
  });

  test('5. Streak calculation skips unscheduled days for partial-week habits', () => {
    const ctx = createClientContext();
    // Habit scheduled only on Mon, Wed, Fri
    const mwfHabit = { id: 'habit_mwf', name: 'Gym', days: ['Mon', 'Wed', 'Fri'] };
    // 2026-10-26 is Mon, 2026-10-23 is Fri, 2026-10-21 is Wed
    ctx.completions['2026-10-26'] = { habit_mwf: true };
    ctx.completions['2026-10-23'] = { habit_mwf: true };
    ctx.completions['2026-10-21'] = { habit_mwf: true };

    const streak = ctx.getStreak(mwfHabit, '2026-10-26');
    assert.strictEqual(streak, 3, 'Streak should count 3 consecutive scheduled days across weekend gap');
  });

  test('6. Backup Restore truncates oversized habit names and ignores non-object entries', () => {
    const ctx = createClientContext();
    const longName = 'A'.repeat(150);
    const restored = ctx.restoreFromJson({
      habits: [
        null,
        'invalid-string-entry',
        { id: 'long_name_1', name: longName },
        { id: 'no_name_1' }
      ],
      completions: {},
      dailyTasks: {}
    });

    assert.strictEqual(restored.habits.length, 2);
    assert.strictEqual(restored.habits[0].name.length, 100);
    assert.strictEqual(restored.habits[1].name, 'Untitled Habit');
  });
});

describe('CSP Compliance: Zero Inline Event Handlers (ADR 0009)', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const rootDir = path.resolve(__dirname, '..');
  const inlineHandlerRe = /\son(click|submit|change|input|keyup|keydown|load|error|focus|blur|mousedown|mouseup|mouseenter|mouseleave|dblclick)\s*=\s*["']/gi;

  const filesToCheck = [
    'index.html',
    'login.html',
    'admin.html',
    'js/app.js',
    'js/auth.js',
    'js/admin.js',
    'app/src/main/assets/index.html',
    'app/src/main/assets/login.html',
    'app/src/main/assets/js/app.js',
    'app/src/main/assets/js/auth.js'
  ];

  for (const relPath of filesToCheck) {
    test(`${relPath} must contain zero inline on*= event handler attributes`, () => {
      const fullPath = path.join(rootDir, relPath);
      const content = fs.readFileSync(fullPath, 'utf8');
      const matches = [];
      content.split(/\r?\n/).forEach((line, idx) => {
        const found = line.match(inlineHandlerRe);
        if (found) {
          matches.push(`L${idx + 1}: ${found.join(', ')}`);
        }
      });
      assert.strictEqual(
        matches.length,
        0,
        `Found forbidden inline event handlers in ${relPath} (blocked by CSP script-src-attr 'none'):\n${matches.slice(0, 10).join('\n')}`
      );
    });
  }

  test('login.html authForm uses method="post" so credentials never leak in GET query string', () => {
    const loginHtml = fs.readFileSync(path.join(rootDir, 'login.html'), 'utf8');
    assert.match(loginHtml, /<form[^>]*id="authForm"[^>]*method="post"/i, 'authForm must declare method="post"');
  });

  test('index.html, login.html, and admin.html contain zero inline <script> blocks and zero cdn.tailwindcss.com references', () => {
    for (const relPath of ['index.html', 'login.html', 'admin.html']) {
      const content = fs.readFileSync(path.join(rootDir, relPath), 'utf8');
      const inlineScriptRe = /<script(?![^>]*\bsrc=)[^>]*>/gi;
      const matches = content.match(inlineScriptRe) || [];
      assert.strictEqual(matches.length, 0, `${relPath} must contain zero inline <script> blocks, found: ${matches.join(', ')}`);
      assert.strictEqual(/cdn\.tailwindcss\.com/i.test(content), false, `${relPath} must not load Tailwind CDN runtime`);
    }
  });
});

describe('Auth Session Hardening, Timeouts & API_BASE Security', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const vm = require('node:vm');
  const rootDir = path.resolve(__dirname, '..');

  function extractFunctionSource(fileContent, fnSignature) {
    const startIdx = fileContent.indexOf(fnSignature);
    assert.notStrictEqual(startIdx, -1, `Expected to find "${fnSignature}"`);
    const parenStart = fileContent.indexOf('(', startIdx);
    let pDepth = 0;
    let parenEnd = -1;
    for (let i = parenStart; i < fileContent.length; i++) {
      if (fileContent[i] === '(') pDepth++;
      else if (fileContent[i] === ')') {
        pDepth--;
        if (pDepth === 0) {
          parenEnd = i;
          break;
        }
      }
    }
    const braceStart = fileContent.indexOf('{', parenEnd);
    let depth = 0;
    for (let i = braceStart; i < fileContent.length; i++) {
      if (fileContent[i] === '{') depth++;
      else if (fileContent[i] === '}') {
        depth--;
        if (depth === 0) {
          return fileContent.slice(startIdx, i + 1);
        }
      }
    }
    throw new Error(`Could not find matching closing brace for "${fnSignature}"`);
  }

  const loginHtml = fs.readFileSync(path.join(rootDir, 'js', 'auth.js'), 'utf8');
  const indexHtml = fs.readFileSync(path.join(rootDir, 'js', 'app.js'), 'utf8');

  test('login.html and index.html contain zero offline_token_, android_offline_, or habbittracker_api_base references', () => {
    for (const [name, content] of [['login.html', loginHtml], ['index.html', indexHtml]]) {
      assert.strictEqual(/offline_token_/i.test(content), false, `${name} must not fabricate offline_token_ sessions`);
      assert.strictEqual(/android_offline_/i.test(content), false, `${name} must not fabricate android_offline_ sessions`);
      assert.strictEqual(/habbittracker_api_base/i.test(content), false, `${name} must not read/write habbittracker_api_base in localStorage`);
    }
  });

  test('getApiBase ignores localStorage override and honors window.__ENV__.API_BASE in both login.html and index.html', () => {
    for (const [name, content] of [['login.html', loginHtml], ['index.html', indexHtml]]) {
      const fnSrc = extractFunctionSource(content, 'function getApiBase()');

      // Case 1: localStorage has attacker-injected habbittracker_api_base, no __ENV__
      const ctx1 = {
        window: { location: { protocol: 'https:', hostname: 'appassets.androidplatform.net' } },
        localStorage: { getItem: (k) => (k === 'habbittracker_api_base' ? 'https://evil.example' : null) }
      };
      vm.runInNewContext(`${fnSrc}; this.result = getApiBase();`, ctx1);
      assert.strictEqual(ctx1.result, 'https://habbittracker-2.onrender.com', `${name}: must ignore localStorage API_BASE override`);

      // Case 1b: Web deployment uses same-origin (e.g. habbittracker-2.onrender.com)
      const ctxOrigin = {
        window: { location: { protocol: 'https:', hostname: 'habbittracker-2.onrender.com', origin: 'https://habbittracker-2.onrender.com' } },
        localStorage: { getItem: () => null }
      };
      vm.runInNewContext(`${fnSrc}; this.result = getApiBase();`, ctxOrigin);
      assert.strictEqual(ctxOrigin.result, 'https://habbittracker-2.onrender.com', `${name}: web deployment must use same-origin`);

      // Case 2: window.__ENV__.API_BASE is explicitly set
      const ctx2 = {
        window: { __ENV__: { API_BASE: 'https://staging.example.com' }, location: { protocol: 'https:', hostname: 'habbittracker.app' } },
        localStorage: { getItem: () => 'https://evil.example' }
      };
      vm.runInNewContext(`${fnSrc}; this.result = getApiBase();`, ctx2);
      assert.strictEqual(ctx2.result, 'https://staging.example.com', `${name}: must honor window.__ENV__.API_BASE`);

      // Case 3: localhost fallback
      const ctx3 = {
        window: { location: { protocol: 'http:', hostname: 'localhost' } },
        localStorage: { getItem: () => null }
      };
      vm.runInNewContext(`${fnSrc}; this.result = getApiBase();`, ctx3);
      assert.strictEqual(ctx3.result, 'http://localhost:3000', `${name}: localhost should map to http://localhost:3000`);
    }
  });

  test('classifyAuthOutcome distinguishes 4xx rejection, 5xx error, network failure, timeout, and valid login', () => {
    const fnSrc = extractFunctionSource(loginHtml, 'function classifyAuthOutcome(');
    const ctx = {};
    vm.runInNewContext(`${fnSrc}; this.classifyAuthOutcome = classifyAuthOutcome;`, ctx);
    const classify = ctx.classifyAuthOutcome;

    // 4xx rejection (e.g. invalid Google token / unverified email)
    const rejected = classify({ ok: false, status: 401, data: { error: 'Invalid Google ID token' } });
    assert.strictEqual(rejected.ok, false);
    assert.strictEqual(rejected.kind, 'rejected');
    assert.strictEqual(rejected.message, 'Invalid Google ID token');

    // 5xx server error
    const serverErr = classify({ ok: false, status: 503, data: { error: 'Google Sign-In is not configured' } });
    assert.strictEqual(serverErr.ok, false);
    assert.strictEqual(serverErr.kind, 'server_error');
    assert.strictEqual(serverErr.message, 'Google Sign-In is not configured');

    // Genuine network error
    const netErr = classify({ error: new TypeError('Failed to fetch') });
    assert.strictEqual(netErr.ok, false);
    assert.strictEqual(netErr.kind, 'network');
    assert.match(netErr.message, /unreachable/i);

    // AbortController timeout
    const abortErr = new Error('The operation was aborted');
    abortErr.name = 'AbortError';
    const timeoutRes = classify({ error: abortErr });
    assert.strictEqual(timeoutRes.ok, false);
    assert.strictEqual(timeoutRes.kind, 'timeout');

    // Success uses server-returned username (e.g. alice_1, not guessed email prefix)
    const okRes = classify({ ok: true, status: 200, data: { success: true, token: 'real_session_token', username: 'alice_1' } });
    assert.strictEqual(okRes.ok, true);
    assert.strictEqual(okRes.kind, 'success');
    assert.strictEqual(okRes.token, 'real_session_token');
    assert.strictEqual(okRes.username, 'alice_1');
  });

  test('canUseOfflinePasswordFallback denies Google logins, 4xx rejections, and unverified devices', () => {
    const fnSrc = extractFunctionSource(loginHtml, 'function canUseOfflinePasswordFallback(');
    const ctx = {};
    vm.runInNewContext(`${fnSrc}; this.canUseOfflinePasswordFallback = canUseOfflinePasswordFallback;`, ctx);
    const canOffline = ctx.canUseOfflinePasswordFallback;

    // Never for Google logins even on network failure
    assert.strictEqual(canOffline({ authType: 'google', outcomeKind: 'network', username: 'alice', verifiedDeviceUser: 'alice' }), false);
    // Never on 4xx rejection even for verified password user
    assert.strictEqual(canOffline({ authType: 'password', outcomeKind: 'rejected', username: 'alice', verifiedDeviceUser: 'alice' }), false);
    // Never for a user who hasn't previously logged in on this device
    assert.strictEqual(canOffline({ authType: 'password', outcomeKind: 'network', username: 'alice', verifiedDeviceUser: null }), false);
    assert.strictEqual(canOffline({ authType: 'password', outcomeKind: 'network', username: 'alice', verifiedDeviceUser: 'bob' }), false);
    // Allowed ONLY for previously verified password user on genuine network failure
    assert.strictEqual(canOffline({ authType: 'password', outcomeKind: 'network', username: 'alice', verifiedDeviceUser: 'alice' }), true);
  });

  test('fetchWithAuthTimeout aborts hanging requests via AbortController', async () => {
    const fnSrc = extractFunctionSource(loginHtml, 'async function fetchWithAuthTimeout(');
    const toasts = [];
    const ctx = {
      AbortController,
      setTimeout,
      clearTimeout,
      AUTH_FETCH_TIMEOUT_MS: 60000,
      AUTH_WAKE_NOTICE_MS: 20,
      showToast: (m) => toasts.push(m),
      fetch: (_url, opts) => new Promise((_resolve, reject) => {
        opts.signal.addEventListener('abort', () => {
          const err = new Error('Aborted');
          err.name = 'AbortError';
          reject(err);
        });
      })
    };
    vm.runInNewContext(`${fnSrc}; this.fetchWithAuthTimeout = fetchWithAuthTimeout;`, ctx);

    await assert.rejects(
      () => ctx.fetchWithAuthTimeout('https://example.com/api/auth/google', { method: 'POST' }, 60),
      (err) => err && err.name === 'AbortError'
    );
    assert.ok(toasts.some((t) => /waking up/i.test(t)), 'Should show waking-up notice before aborting');
  });

  test('index.html apiFetch clears token and redirects to login.html on HTTP 401', async () => {
    const expiredSrc = extractFunctionSource(indexHtml, 'function handleSessionExpired()');
    const apiFetchSrc = extractFunctionSource(indexHtml, 'async function apiFetch(');

    const store = new Map([
      ['habbittracker_token', 'expired_tok_123'],
      ['currentUser', 'alice'],
      ['habbittracker_user', 'alice']
    ]);
    const redirects = [];
    const toasts = [];
    const ctx = {
      API_BASE: 'https://habbittracker-1.onrender.com',
      STORAGE_TOKEN_KEY: 'habbittracker_token',
      STORAGE_USER_KEY: 'currentUser',
      FormData: class {},
      currentUser: 'alice',
      sessionExpiredRedirecting: false,
      navigator: { onLine: true },
      console: { warn: () => {}, error: () => {} },
      localStorage: {
        getItem: (k) => store.get(k) || null,
        removeItem: (k) => store.delete(k)
      },
      window: {
        location: {
          protocol: 'https:',
          replace: (url) => redirects.push(url)
        }
      },
      showToast: (msg) => toasts.push(msg),
      getAuthToken: () => store.get('habbittracker_token') || '',
      ensureOnlineServerSession: async () => null,
      fetch: async () => ({ status: 401, ok: false })
    };
    vm.runInNewContext(`${expiredSrc}\n${apiFetchSrc}\nthis.apiFetch = apiFetch;`, ctx);

    await assert.rejects(
      () => ctx.apiFetch('/api/sync'),
      (err) => err && err.status === 401 && err.code === 'UNAUTHORIZED'
    );
    assert.strictEqual(store.has('habbittracker_token'), false, 'Token must be cleared on 401');
    assert.strictEqual(store.has('currentUser'), false, 'currentUser must be cleared on 401');
    assert.strictEqual(ctx.currentUser, null, 'In-memory currentUser must be reset on 401');
    assert.deepStrictEqual(redirects, ['login.html'], 'Must redirect to login.html on 401');
    assert.ok(toasts.some((t) => /session expired/i.test(t)), 'Must notify user that session expired');
  });

  test('HTML escaping helpers (esc, safeAvatarSrc, renderAvatarHtml, formatAICoachText) neutralize XSS payloads', () => {
    const appSource = fs.existsSync(path.join(rootDir, 'js', 'app.js'))
      ? fs.readFileSync(path.join(rootDir, 'js', 'app.js'), 'utf8')
      : indexHtml;
    const escSrc = extractFunctionSource(appSource, 'function esc(');
    const safeAvatarSrc = extractFunctionSource(appSource, 'function safeAvatarSrc(');
    const renderAvatarSrc = extractFunctionSource(appSource, 'function renderAvatarHtml(');
    const formatCoachSrc = extractFunctionSource(appSource, 'function formatAICoachText(');

    const ctx = {};
    vm.runInNewContext(
      `${escSrc}\n${safeAvatarSrc}\n${renderAvatarSrc}\n${formatCoachSrc}\nthis.esc=esc;this.safeAvatarSrc=safeAvatarSrc;this.renderAvatarHtml=renderAvatarHtml;this.formatAICoachText=formatAICoachText;`,
      ctx
    );

    const xss = '<img src=x onerror="alert(1)">\'&';
    const escaped = ctx.esc(xss);
    assert.strictEqual(escaped.includes('<'), false);
    assert.strictEqual(escaped.includes('>'), false);
    assert.strictEqual(escaped.includes('"'), false);
    assert.strictEqual(escaped.includes("'"), false);

    // safeAvatarSrc rejects javascript: and data:text/html URIs
    assert.strictEqual(ctx.safeAvatarSrc('javascript:alert(1)'), '');
    assert.strictEqual(ctx.safeAvatarSrc('data:text/html,<script>alert(1)</script>'), '');
    assert.strictEqual(ctx.safeAvatarSrc('https://cdn.example.com/a.png'), 'https://cdn.example.com/a.png');

    // renderAvatarHtml escapes alt text and rejects bad URLs
    const badAvatar = ctx.renderAvatarHtml('javascript:alert(1)', '"><script>', '', '<');
    assert.strictEqual(badAvatar.includes('<script'), false);
    assert.strictEqual(badAvatar.includes('javascript:'), false);

    // formatAICoachText escapes HTML before converting markdown bold
    const coachHtml = ctx.formatAICoachText('**Great** <script>alert(1)</script>');
    assert.strictEqual(coachHtml.includes('<script>'), false);
    assert.ok(coachHtml.includes('<strong>Great</strong>'));

    // Static check: no raw unescaped h.id / t.id / showSuccessOverlay title/sub / cloud_account_last_sync sinks
    assert.strictEqual(/data-habit-id="\$\{h\.id\}"/.test(appSource), false, 'h.id in data-habit-id must be escaped');
    assert.strictEqual(/data-task-id="\$\{t\.id\}"/.test(appSource), false, 't.id in data-task-id must be escaped');
    assert.strictEqual(/<div class="success-title">\$\{title\}<\/div>/.test(appSource), false, 'success-title must be escaped');
    assert.strictEqual(/<div class="success-sub">\$\{sub\}<\/div>/.test(appSource), false, 'success-sub must be escaped');
  });

  test('Navigation config (NAV_TABS) has 4 icon+label tabs and resolveInitialTab maps ?tab= URLs safely', () => {
    const appSource = fs.readFileSync(path.join(rootDir, 'js', 'app.js'), 'utf8');
    const navMatch = appSource.match(/const NAV_TABS = \[([\s\S]*?)\];/);
    assert.ok(navMatch, 'NAV_TABS config must exist in js/app.js');
    const resolveSrc = extractFunctionSource(appSource, 'function resolveInitialTab(');

    const ctx = { URLSearchParams, svgIcon: (n) => `<svg>${n}</svg>` };
    vm.runInNewContext(`const NAV_TABS = [${navMatch[1]}];
${resolveSrc}
this.NAV_TABS = NAV_TABS; this.resolveInitialTab = resolveInitialTab;`, ctx);

    assert.strictEqual(ctx.NAV_TABS.length, 4, 'Bottom/main nav must have 4 tabs (Profile lives in side drawer)');
    assert.deepStrictEqual(Array.from(ctx.NAV_TABS, t => t.id), ['daily', 'weekly', 'monthly', 'friends']);
    for (const t of ctx.NAV_TABS) {
      assert.ok(t.icon && t.label, `Tab ${t.id} must have both icon and label`);
    }

    assert.strictEqual(ctx.resolveInitialTab(''), 'daily');
    assert.strictEqual(ctx.resolveInitialTab('?tab=daily'), 'daily');
    assert.strictEqual(ctx.resolveInitialTab('?tab=weekly'), 'weekly');
    assert.strictEqual(ctx.resolveInitialTab('?tab=monthly'), 'monthly');
    assert.strictEqual(ctx.resolveInitialTab('?tab=friends'), 'friends');
    assert.strictEqual(ctx.resolveInitialTab('?tab=account'), 'account');
    assert.strictEqual(ctx.resolveInitialTab('?tab=leaderboard'), 'friends', 'Legacy leaderboard deep link maps to friends');
    assert.strictEqual(ctx.resolveInitialTab('?tab=unknown_xss'), 'daily', 'Unknown tab falls back to daily');
  });

  test('Settings and Messages hub modals open, close, and return focus to opener cleanly', () => {
    const appSource = fs.readFileSync(path.join(rootDir, 'js', 'app.js'), 'utf8');
    const openSettingsSrc = extractFunctionSource(appSource, 'function openSettingsModal(');
    const closeSettingsSrc = extractFunctionSource(appSource, 'function closeSettingsModal(');
    const openMsgSrc = extractFunctionSource(appSource, 'function openMessagesHub(');
    const closeMsgSrc = extractFunctionSource(appSource, 'function closeMessagesHub(');

    function makeModalEl() {
      const classes = new Set();
      return {
        style: { display: 'none' },
        attrs: {},
        classList: {
          add: c => classes.add(c),
          remove: c => classes.delete(c),
          contains: c => classes.has(c)
        },
        setAttribute(k, v) { this.attrs[k] = v; }
      };
    }

    const settingsModal = makeModalEl();
    const messagesModal = makeModalEl();
    let settingsCloseFocused = false;
    let messagesCloseFocused = false;
    let openerFocused = 0;
    const opener = { focus: () => { openerFocused++; } };

    const ctx = {
      currentUser: null,
      cachedFriends: [],
      lastSettingsOpener: null,
      lastMessagesOpener: null,
      renderSettingsModalContent: () => {},
      renderMessagesHubContent: () => {},
      document: {
        activeElement: opener,
        getElementById: (id) => {
          if (id === 'settings-modal') return settingsModal;
          if (id === 'messages-hub-modal') return messagesModal;
          if (id === 'settings-modal-close-btn') return { focus: () => { settingsCloseFocused = true; } };
          if (id === 'messages-hub-close-btn') return { focus: () => { messagesCloseFocused = true; } };
          return null;
        }
      }
    };

    vm.runInNewContext(
      `${openSettingsSrc}
${closeSettingsSrc}
${openMsgSrc}
${closeMsgSrc}
this.openSettingsModal=openSettingsModal;this.closeSettingsModal=closeSettingsModal;this.openMessagesHub=openMessagesHub;this.closeMessagesHub=closeMessagesHub;`,
      ctx
    );

    ctx.openSettingsModal(opener);
    assert.strictEqual(settingsModal.classList.contains('open'), true);
    assert.strictEqual(settingsModal.attrs['aria-hidden'], 'false');
    assert.strictEqual(settingsCloseFocused, true);

    ctx.closeSettingsModal(true);
    assert.strictEqual(settingsModal.classList.contains('open'), false);
    assert.strictEqual(settingsModal.attrs['aria-hidden'], 'true');
    assert.strictEqual(openerFocused, 1);

    ctx.openMessagesHub(opener);
    assert.strictEqual(messagesModal.classList.contains('open'), true);
    assert.strictEqual(messagesModal.attrs['aria-hidden'], 'false');
    assert.strictEqual(messagesCloseFocused, true);

    ctx.closeMessagesHub(true);
    assert.strictEqual(messagesModal.classList.contains('open'), false);
    assert.strictEqual(messagesModal.attrs['aria-hidden'], 'true');
    assert.strictEqual(openerFocused, 2);
  });

  test('Left side drawer opens, locks scroll, updates aria-expanded, returns focus, and excludes Delete Account', () => {
    const appSource = fs.readFileSync(path.join(rootDir, 'js', 'app.js'), 'utf8');
    const openDrawerSrc = extractFunctionSource(appSource, 'function openNavDrawer(');
    const closeDrawerSrc = extractFunctionSource(appSource, 'function closeNavDrawer(');
    const renderDrawerSrc = extractFunctionSource(appSource, 'function renderNavDrawerContent(');

    const drawerClasses = new Set();
    const bodyClasses = new Set();
    const drawerAttrs = {};
    const menuBtnAttrs = {};
    let closeFocused = 0;
    let menuFocused = 0;
    const drawerBody = { innerHTML: "" };

    const drawerEl = {
      classList: {
        add: c => drawerClasses.add(c),
        remove: c => drawerClasses.delete(c),
        contains: c => drawerClasses.has(c)
      },
      setAttribute(k, v) { drawerAttrs[k] = v; }
    };
    const menuBtn = {
      setAttribute(k, v) { menuBtnAttrs[k] = v; },
      focus() { menuFocused++; }
    };
    const closeBtn = { focus() { closeFocused++; } };

    const ctx = {
      currentUser: "alice",
      userProfile: { fullName: "Alice Tester", photo: "" },
      currentPlan: "free",
      activeTab: "daily",
      cachedFriendRequests: [{ from: "bob" }],
      habits: [],
      isPro: () => false,
      fmtDate: () => "2026-12-16",
      isScheduledFor: () => false,
      isDone: () => false,
      taskList: () => [],
      esc: s => String(s ?? ""),
      svgIcon: n => `<svg>${n}</svg>`,
      renderAvatarHtml: () => "A",
      syncBodyScrollLock: () => {},
      lastDrawerOpener: null,
      document: {
        activeElement: menuBtn,
        body: {
          classList: {
            add: c => bodyClasses.add(c),
            remove: c => bodyClasses.delete(c),
            contains: c => bodyClasses.has(c)
          }
        },
        getElementById(id) {
          if (id === "nav-drawer") return drawerEl;
          if (id === "nav-drawer-body") return drawerBody;
          if (id === "nav-drawer-close-btn") return closeBtn;
          if (id === "topbar-menu-btn") return menuBtn;
          return null;
        }
      }
    };

    vm.runInNewContext(`${renderDrawerSrc}\n${openDrawerSrc}\n${closeDrawerSrc}\nthis.openNavDrawer = openNavDrawer; this.closeNavDrawer = closeNavDrawer;`, ctx);

    ctx.openNavDrawer(menuBtn);
    assert.strictEqual(drawerClasses.has("open"), true, "Drawer opens");
    assert.strictEqual(drawerAttrs["aria-hidden"], "false");
    assert.strictEqual(menuBtnAttrs["aria-expanded"], "true");
    assert.strictEqual(bodyClasses.has("drawer-open"), true, "Body scroll locked while drawer open");
    assert.strictEqual(closeFocused, 1, "Focus moves to drawer close button");
    assert.ok(drawerBody.innerHTML.includes("Alarms &amp; Notifications"), "Drawer includes Alarms & Notifications");
    assert.ok(drawerBody.innerHTML.includes("privacy-policy.html"), "Drawer includes Privacy Policy");
    assert.ok(drawerBody.innerHTML.includes("Log out"), "Drawer includes Log out");
    assert.strictEqual(drawerBody.innerHTML.includes("handle-delete-account"), false, "Delete Account must NOT be in the drawer");

    ctx.closeNavDrawer(true);
    assert.strictEqual(drawerClasses.has("open"), false, "Drawer closes");
    assert.strictEqual(drawerAttrs["aria-hidden"], "true");
    assert.strictEqual(menuBtnAttrs["aria-expanded"], "false");
    assert.strictEqual(bodyClasses.has("drawer-open"), false, "Body scroll unlocked on close");
    assert.strictEqual(menuFocused, 1, "Focus returns to hamburger button");
  });

  test('Message action menu visibility rules, edit mode draft restore, and Back/Escape close', () => {
    const appSource = fs.readFileSync(path.join(rootDir, 'js', 'app.js'), 'utf8');
    const menuFnSrc = extractFunctionSource(appSource, 'function getMessageMenuActions(');
    const enterEditSrc = extractFunctionSource(appSource, 'function enterMessageEditMode(');
    const cancelModeSrc = extractFunctionSource(appSource, 'function cancelChatComposerMode(');
    const updateModeSrc = extractFunctionSource(appSource, 'function updateChatComposerModeUI(');

    const nowMs = new Date("2026-12-16T12:00:00.000Z").getTime();
    const banner = { style: { display: "none" } };
    const bannerText = { textContent: "" };
    const sendLabel = { textContent: "Send" };
    const input = { value: "unsent draft", focus: () => {}, setSelectionRange: () => {} };

    const ctx = {
      chatEditTarget: null,
      chatReplyTarget: null,
      document: {
        getElementById(id) {
          if (id === "chat-composer-banner") return banner;
          if (id === "chat-composer-banner-text") return bannerText;
          if (id === "direct-chat-send-label") return sendLabel;
          if (id === "direct-chat-input") return input;
          return null;
        }
      }
    };
    vm.runInNewContext(`${menuFnSrc}\n${updateModeSrc}\n${enterEditSrc}\n${cancelModeSrc}\nthis.getMessageMenuActions = getMessageMenuActions; this.enterMessageEditMode = enterMessageEditMode; this.cancelChatComposerMode = cancelChatComposerMode;`, ctx);

    // Own fresh text message (12 min old -> 3m left hint on Edit, Unsend enabled, Info visible, Report hidden)
    const ownFresh = { id: "m1", from: "alice", text: "Hi", timestamp: new Date(nowMs - 12 * 60000).toISOString(), editCount: 0, deletedForEveryone: false };
    const a1 = ctx.getMessageMenuActions(ownFresh, "alice", nowMs, { editWindowMinutes: 15, unsendWindowMinutes: 60 });
    const edit1 = a1.find(x => x.id === "edit");
    const unsend1 = a1.find(x => x.id === "unsend");
    assert.strictEqual(edit1.enabled, true);
    assert.strictEqual(edit1.hint, "3m left");
    assert.strictEqual(unsend1.enabled, true);
    assert.ok(a1.some(x => x.id === "info"));
    assert.strictEqual(a1.some(x => x.id === "report"), false);

    // Own expired message (70 min old -> Edit & Unsend show Time limit passed tooltip)
    const ownOld = { id: "m2", from: "alice", text: "Old", timestamp: new Date(nowMs - 70 * 60000).toISOString(), editCount: 0, deletedForEveryone: false };
    const a2 = ctx.getMessageMenuActions(ownOld, "alice", nowMs, { editWindowMinutes: 15, unsendWindowMinutes: 60 });
    assert.strictEqual(a2.find(x => x.id === "edit").enabled, false);
    assert.strictEqual(a2.find(x => x.id === "edit").tooltip, "Time limit passed");
    assert.strictEqual(a2.find(x => x.id === "unsend").enabled, false);
    assert.strictEqual(a2.find(x => x.id === "unsend").tooltip, "Time limit passed");

    // Received message -> Report visible, Edit/Unsend/Info hidden, Delete for me visible
    const recv = { id: "m3", from: "bob", text: "Hey", timestamp: new Date(nowMs - 60000).toISOString(), editCount: 0, deletedForEveryone: false };
    const a3 = ctx.getMessageMenuActions(recv, "alice", nowMs, { editWindowMinutes: 15, unsendWindowMinutes: 60 });
    assert.ok(a3.some(x => x.id === "report"));
    assert.ok(a3.some(x => x.id === "delete-me"));
    assert.strictEqual(a3.some(x => x.id === "edit"), false);
    assert.strictEqual(a3.some(x => x.id === "unsend"), false);

    // Deleted tombstone -> no menu actions
    assert.deepStrictEqual(Array.from(ctx.getMessageMenuActions({ ...ownFresh, deletedForEveryone: true }, "alice", nowMs)), []);

    // Edit mode enter -> prefills text, switches button to Save, cancel restores previous draft
    ctx.enterMessageEditMode(ownFresh);
    assert.strictEqual(input.value, "Hi");
    assert.strictEqual(banner.style.display, "flex");
    assert.strictEqual(sendLabel.textContent, "✓ Save");
    ctx.cancelChatComposerMode(true);
    assert.strictEqual(input.value, "unsent draft", "Canceling edit mode must restore previous draft");
    assert.strictEqual(banner.style.display, "none");
    assert.strictEqual(sendLabel.textContent, "Send");

    // Static check: popstate closes #msg-action-menu before #direct-chat-modal
    const popIdx = appSource.indexOf("window.addEventListener('popstate'");
    const menuCloseIdx = appSource.indexOf("closeMessageActionMenu(true)", popIdx);
    const chatCloseIdx = appSource.indexOf("closeDirectChatModal()", popIdx);
    assert.ok(menuCloseIdx > popIdx && menuCloseIdx < chatCloseIdx, "Android Back must close message action menu before closing chat modal");
  });

  test('Message actions popover positioning, narrow sheet mode, DOM containment, and re-render safety', () => {
    const appSource = fs.readFileSync(path.join(rootDir, 'js', 'app.js'), 'utf8');
    const htmlSource = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');

    // Structural check: #msg-action-menu, #msg-unsend-confirm-modal, #msg-info-modal reside inside #direct-chat-modal
    const chatStart = htmlSource.indexOf('id="direct-chat-modal"');
    const alarmStart = htmlSource.indexOf('id="active-ringing-alarm-banner"');
    const chatMarkup = htmlSource.slice(chatStart, alarmStart);
    assert.ok(chatMarkup.includes('id="msg-action-menu"'), '#msg-action-menu must be nested inside #direct-chat-modal');
    assert.ok(chatMarkup.includes('class="msg-popover-layer"'), '#msg-action-menu must use .msg-popover-layer rather than top-level .modal-overlay');
    assert.ok(chatMarkup.includes('id="msg-unsend-confirm-modal"'), 'unsend confirmation must be nested inside #direct-chat-modal');
    assert.ok(chatMarkup.includes('id="msg-info-modal"'), 'message info layer must be nested inside #direct-chat-modal');

    // Extract computeMessagePopoverPosition pure helper
    const posFnSrc = extractFunctionSource(appSource, 'function computeMessagePopoverPosition(');
    const posCtx = {};
    vm.runInNewContext(`${posFnSrc}\nthis.computeMessagePopoverPosition = computeMessagePopoverPosition;`, posCtx);

    const containerRect = { left: 100, top: 60, right: 620, bottom: 700, width: 520, height: 640 };
    const threadRect = { left: 100, top: 130, right: 620, bottom: 560, width: 520, height: 430 };
    const menuSize = { width: 308, height: 280 };

    // 1. Own (right-aligned) bubble with room below opens below & left-aligned from trigger
    const ownAnchor = { left: 560, top: 200, right: 604, bottom: 244, width: 44, height: 44 };
    const posOwn = posCtx.computeMessagePopoverPosition(ownAnchor, containerRect, menuSize, { isMe: true, viewportWidth: 1280, threadRect });
    assert.strictEqual(posOwn.mode, 'popover');
    assert.strictEqual(posOwn.outOfView, false);
    assert.strictEqual(posOwn.caretSide, 'top');
    assert.ok(posOwn.left >= 8 && posOwn.left + 308 <= containerRect.width - 8, 'own popover must stay inside dialog horizontally');
    assert.ok(posOwn.top >= 244 - 60, 'own popover opens below anchor when space below suffices');

    // 2. Received (left-aligned) bubble near bottom flips above trigger (caretSide: bottom)
    const lowAnchor = { left: 120, top: 500, right: 164, bottom: 544, width: 44, height: 44 };
    const posFlip = posCtx.computeMessagePopoverPosition(lowAnchor, containerRect, menuSize, { isMe: false, viewportWidth: 1280, threadRect });
    assert.strictEqual(posFlip.mode, 'popover');
    assert.strictEqual(posFlip.caretSide, 'bottom', 'popover near bottom of dialog must flip above anchor');
    assert.ok(posFlip.top < (lowAnchor.top - containerRect.top), 'flipped popover top must be above anchor');
    assert.ok(posFlip.left >= 8, 'left-clamped with 8px margin');

    // 3. Anchor scrolled outside visible thread bounds reports outOfView: true
    const offscreenAnchor = { left: 120, top: 70, right: 164, bottom: 114, width: 44, height: 44 };
    const posOut = posCtx.computeMessagePopoverPosition(offscreenAnchor, containerRect, menuSize, { isMe: false, viewportWidth: 1280, threadRect });
    assert.strictEqual(posOut.outOfView, true);

    // 4. Narrow screen (<=480px) chooses compact bottom sheet mode inside dialog
    const posNarrow = posCtx.computeMessagePopoverPosition(ownAnchor, { left: 0, top: 40, width: 360, height: 580 }, menuSize, { isMe: true, viewportWidth: 360 });
    assert.strictEqual(posNarrow.mode, 'sheet');
    assert.strictEqual(posNarrow.caretSide, 'none');

    // Static checks for pointerdown defer & re-render anchor preservation & compact edit mode banner
    assert.ok(appSource.includes('isPointerDownOnMsgAction'), 'must guard renderDirectMessages while pointerdown->click is in progress');
    assert.ok(appSource.includes('popSheetHistoryIfOnTop'), 'must balance history state when menu closes without popstate');
    assert.ok(appSource.includes('footer.classList.toggle("is-editing", Boolean(chatEditTarget))'), 'must toggle compact edit mode class on chat footer');
    assert.ok(appSource.includes('Editing: ${preview}'), 'edit mode banner must show compact original message preview');
  });

  test('Topbar unread conversations badge and friend card unread badges sync from /api/messages/conversations', async () => {
    const appSource = fs.readFileSync(path.join(rootDir, 'js', 'app.js'), 'utf8');

    // Static check: loadState, loadSocialData, and openMessagesHub all refresh unread conversations summary
    const loadStateSrc = extractFunctionSource(appSource, 'async function loadState(');
    const loadSocialSrc = extractFunctionSource(appSource, 'async function loadSocialData(');
    const openHubSrc = extractFunctionSource(appSource, 'function openMessagesHub(');
    assert.ok(loadStateSrc.includes('refreshConversationsSummary('), 'loadState must fetch unread conversation summary on startup');
    assert.ok(loadSocialSrc.includes('refreshConversationsSummary('), 'loadSocialData must refresh unread conversation summary during polling/refresh');
    assert.ok(openHubSrc.includes('refreshConversationsSummary('), 'openMessagesHub must refresh unread conversation summary on open');

    // Runtime simulation of refreshConversationsSummary updating topbar + friend button badges
    const refreshSrc = extractFunctionSource(appSource, 'async function refreshConversationsSummary(');
    let badgeNode = null;
    let friendBadgeNode = null;
    const msgBtn = {
      attrs: {},
      setAttribute(k, v) { this.attrs[k] = String(v); },
      querySelector(sel) { return sel === '#topbar-messages-unread-badge' ? badgeNode : null; },
      appendChild(el) { badgeNode = el; }
    };
    const friendChatBtn = {
      getAttribute(k) { return k === 'data-username' ? 'bob' : null; },
      querySelector(sel) { return sel === '.friend-chat-unread-badge' ? friendBadgeNode : null; },
      appendChild(el) { friendBadgeNode = el; }
    };
    const makeEl = () => ({
      id: '',
      className: '',
      textContent: '',
      attrs: {},
      setAttribute(k, v) { this.attrs[k] = String(v); },
      remove() {
        if (this === badgeNode) badgeNode = null;
        if (this === friendBadgeNode) friendBadgeNode = null;
      }
    });
    let mockTotal = 2;
    let mockBobUnread = 3;
    const ctx = {
      currentUser: 'alice',
      cachedConversationsMap: {},
      cachedUnreadConversations: 0,
      getAuthToken: () => 'tok_1',
      apiFetch: async () => ({
        ok: true,
        json: async () => ({
          totalUnreadConversations: mockTotal,
          conversations: [{ friendUsername: 'bob', unreadCount: mockBobUnread }]
        })
      }),
      document: {
        getElementById(id) { return id === 'topbar-messages-btn' ? msgBtn : null; },
        querySelectorAll(sel) { return sel === '[data-action="open-direct-chat"][data-username]' ? [friendChatBtn] : []; },
        createElement: () => makeEl()
      },
      renderMessagesHubContent: () => {}
    };
    vm.runInNewContext(`${refreshSrc}\nthis.refreshConversationsSummary = refreshConversationsSummary;`, ctx);

    await ctx.refreshConversationsSummary();
    assert.strictEqual(ctx.cachedUnreadConversations, 2);
    assert.ok(badgeNode, 'topbar unread badge must be created when totalUnreadConversations > 0');
    assert.strictEqual(badgeNode.textContent, '2');
    assert.ok(msgBtn.attrs['aria-label'].includes('2 conversations'), 'topbar aria-label must reflect unread count');
    assert.ok(friendBadgeNode && friendBadgeNode.textContent === '3', 'friend card Message button must display per-friend unread badge');

    // Clear when read
    mockTotal = 0;
    mockBobUnread = 0;
    await ctx.refreshConversationsSummary();
    assert.strictEqual(ctx.cachedUnreadConversations, 0);
    assert.strictEqual(badgeNode, null, 'topbar unread badge must be removed when unread count drops to 0');
    assert.strictEqual(friendBadgeNode, null, 'friend card unread badge must be removed when read');
  });

  test('migrateThemeId maps legacy 6 themes safely to khata/night/auto and never throws', () => {
    const fs = require('fs');
    const path = require('path');
    const vm = require('vm');
    const appSrc = fs.readFileSync(path.join(__dirname, '..', 'js', 'app.js'), 'utf8');
    const m = appSrc.match(/function migrateThemeId\(raw\)\s*\{[\s\S]*?\n        \}/);
    assert.ok(m, 'migrateThemeId function must exist in js/app.js');
    const ctx = {};
    vm.runInNewContext(`${m[0]}\nthis.migrateThemeId = migrateThemeId;`, ctx);

    assert.strictEqual(ctx.migrateThemeId('khata'), 'khata');
    assert.strictEqual(ctx.migrateThemeId('night'), 'night');
    assert.strictEqual(ctx.migrateThemeId('auto'), 'auto');
    assert.strictEqual(ctx.migrateThemeId('daylight'), 'khata');
    for (const legacyDark of ['default', 'ember', 'sunset', 'sakura', 'ocean', 'matrix']) {
      assert.strictEqual(ctx.migrateThemeId(legacyDark), 'night', `${legacyDark} must migrate to night`);
    }
    for (const corrupt of [null, undefined, '', '   ', 'unknown_theme', 123, {}, []]) {
      assert.strictEqual(ctx.migrateThemeId(corrupt), 'khata', 'corrupt/unknown values must default safely to khata');
    }
  });
});
