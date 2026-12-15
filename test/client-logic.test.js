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
    'app/src/main/assets/index.html',
    'app/src/main/assets/login.html'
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
});
