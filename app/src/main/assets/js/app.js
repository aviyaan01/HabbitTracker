// =============================================
        // CLEANUP LEGACY KEYS & CACHE
        // =============================================
        ['habitpro_plan', 'habitpro_theme', 'habitpro_active_challenges', 'habitpro_referral', 'habitpro_user'].forEach(k => {
          localStorage.removeItem(k);
        });
        if ('caches' in window) {
          caches.keys().then(keys => {
            keys.forEach(k => {
              if (k.startsWith('habit-tracker-') || k !== 'habbittracker-v10') {
                caches.delete(k);
              }
            });
          });
        }
        if ('serviceWorker' in navigator) {
          navigator.serviceWorker.getRegistrations().then(registrations => {
            for (let reg of registrations) {
              reg.update();
            }
          });
        }

        // =============================================
        // STORAGE KEYS & ENVIRONMENT CONFIG
        // =============================================
        const STORAGE_HABITS_KEY = 'habits';
        const STORAGE_COMPLETIONS_KEY = 'completions';
        const STORAGE_TASKS_KEY = 'dailyTasks';
        const STORAGE_META_KEY = 'weeklyMeta';
        const STORAGE_HISTORY_KEY = 'habitHistory';
        const STORAGE_USER_KEY = 'currentUser';
        const STORAGE_PROFILE_KEY = 'habbittracker_profile_v1';
        const STORAGE_TOKEN_KEY = 'habbittracker_token';
        const STORAGE_PRO_KEY = 'habbittracker_plan';
        const STORAGE_THEME_KEY = 'habbittracker_theme';
        const STORAGE_ACTIVE_CHALL_KEY = 'habbittracker_active_challenges';
        const STORAGE_REFERRAL_KEY = 'habbittracker_referral';
        const STORAGE_PENDING_SYNC_KEY = 'habbittracker_pending_sync';

        // =============================================
        // FIREBASE CLOUD FIRESTORE REAL-TIME INTEGRATION
        // Loaded strictly from /api/config — no placeholder API keys
        // =============================================
        let dbFirestore = null;
        let firestoreEnabled = false;
        let firestoreUserUnsubscribe = null;
        let firestoreChatUnsubscribe = null;
        let firestoreNudgeUnsubscribe = null;

        async function initFirebaseFirestore(customConfig) {
          if (typeof firebase === 'undefined') return null;
          try {
            let config = customConfig;
            if (!config) {
              const res = await fetch(`${API_BASE}/api/config`);
              if (res.ok) {
                const cfg = await res.json().catch(() => ({}));
                if (cfg && cfg.firebase) {
                  config = cfg.firebase;
                }
              }
            }
            if (!config || !config.apiKey || !config.projectId) {
              console.error('Firebase is not configured: /api/config returned an empty apiKey or projectId.');
              if (typeof showToast === 'function') {
                showToast('⚠️ Real-time cloud sync is unavailable (Firebase API key not configured on server).', 4000);
              }
              return null;
            }

            if (!firebase.apps || !firebase.apps.length) {
              firebase.initializeApp(config);
            }
            dbFirestore = firebase.firestore();
            firestoreEnabled = true;
            console.log('🔥 Firebase Cloud Firestore Initialized:', config.projectId);
            return dbFirestore;
          } catch (err) {
            console.warn('Firebase Firestore initialization note:', err);
            return null;
          }
        }

        async function firestoreSyncUserData() {
          if (!dbFirestore || !currentUser) return;
          try {
            const bestStreakRaw = typeof getBestStreak === 'function' ? getBestStreak() : 0;
            const bestStreak = Math.min(3650, Math.max(0, parseInt(bestStreakRaw, 10) || 0));
            const todayStr = fmtDate(new Date());
            const todayTotalRaw = habits.filter(h => isScheduledFor(h, todayStr)).length;
            const todayTotal = Math.min((currentPlan === 'pro' ? 500 : 50), Math.max(0, parseInt(todayTotalRaw, 10) || 0));
            const todayDoneRaw = habits.filter(h => isScheduledFor(h, todayStr) && isDone(todayStr, h.id)).length;
            const todayDone = Math.min(todayTotal, Math.max(0, parseInt(todayDoneRaw, 10) || 0));
            const cappedHabits = (currentPlan === 'pro' ? habits : habits.slice(0, 5)).map(h => h.name);

            const userDoc = {
              fullName: userProfile.fullName || currentUser,
              className: userProfile.className || '',
              photo: userProfile.photo || '',
              bloodGroup: userProfile.bloodGroup || '',
              activity: {
                highestStreak: bestStreak,
                todayCompleted: todayDone,
                todayTotal: todayTotal,
                updatedAt: new Date().toISOString()
              },
              basic_habit_names: cappedHabits,
              updatedAt: firebase.firestore.FieldValue.serverTimestamp()
            };

            await dbFirestore.collection('users').doc(currentUser.toLowerCase()).update(userDoc);
          } catch (err) {
            console.warn('Firestore user sync note:', err);
          }
        }

        function setupFirestoreRealtimeListeners() {
          if (!dbFirestore || !currentUser) return;
          
          if (firestoreUserUnsubscribe) firestoreUserUnsubscribe();
          
          try {
            // Real-time listener for current user's profile, friends & requests
            firestoreUserUnsubscribe = dbFirestore.collection('users').doc(currentUser.toLowerCase())
              .onSnapshot((docSnapshot) => {
                if (docSnapshot.exists) {
                  const data = docSnapshot.data();
                  if (Array.isArray(data.friends)) {
                    // friends is now in _private; this listener is for public profile changes only
                    // Trigger a backend refresh to get the authoritative friends list
                    loadSocialData(true).catch(() => {});
                  }
                  // friendRequests is in _private — use backend /api/friends/requests instead
                  // (cachedFriendRequests is populated by loadFriendsList() via the API)
                }
              }, (err) => {
                console.warn('Firestore user listener note:', err);
              });

            // Real-time listener for incoming nudges
            if (firestoreNudgeUnsubscribe) firestoreNudgeUnsubscribe();
            const authUserNudge = (typeof firebase !== 'undefined' && firebase.auth) ? firebase.auth().currentUser : null;
            if (authUserNudge && authUserNudge.uid) {
              firestoreNudgeUnsubscribe = dbFirestore.collection('nudges')
                .where('toUid', '==', authUserNudge.uid)
                .onSnapshot((snapshot) => {
                  snapshot.docChanges().forEach((change) => {
                    if (change.type === 'added') {
                      const nudge = change.doc.data();
                      const age = Date.now() - (nudge.timestamp ? new Date(nudge.timestamp).getTime() : 0);
                      if (age < 30000 && nudge.from !== authUserNudge.uid) {
                        showToast(`⚡ @${nudge.fromUsername || 'Friend'} sent you a nudge! ${nudge.emoji || '🔥'}`, 5000);
                        fireConfetti();
                      }
                    }
                  });
                }, (err) => console.warn('Firestore nudge listener note:', err));
            }
          } catch (e) {
            console.warn('Could not setup Firestore listeners:', e);
          }
        }

        function getApiBase() {
          // Priority 1: Runtime override via __ENV__ (inject at build time)
          if (window.__ENV__ && window.__ENV__.API_BASE) return window.__ENV__.API_BASE;
          // Priority 2: Android APK (file:// protocol or appassets.androidplatform.net) → always use Render production server
          if (window.location.protocol === 'file:' || window.location.hostname === 'appassets.androidplatform.net') return 'https://habbittracker-2.onrender.com';
          // Priority 3: Android Emulator loopback (development only)
          if (window.location.hostname === '10.0.2.2') return 'http://10.0.2.2:3000';
          // Priority 4: Production web deploy → use same-origin backend (avoids cross-origin mismatches across Render services)
          if (window.location.hostname !== 'localhost' && window.location.hostname !== '127.0.0.1') {
            return window.location.origin || 'https://habbittracker-2.onrender.com';
          }
          // Priority 5: Local dev HTTP server -> honor exact loopback origin (supports ephemeral test ports and 127.0.0.1)
          if (window.location.origin && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(window.location.origin)) {
            return window.location.origin;
          }
          return 'http://localhost:3000';
        }
        const API_BASE = getApiBase();
        const AUTH_FETCH_TIMEOUT_MS = 60000;
        const AUTH_WAKE_NOTICE_MS = 4500;
        const VERIFIED_DEVICE_USER_KEY = 'habbittracker_verified_device_user';

        async function fetchWithAuthTimeout(url, options = {}, timeoutMs = AUTH_FETCH_TIMEOUT_MS) {
          const controller = new AbortController();
          const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
          const wakeId = setTimeout(() => {
            if (typeof showToast === 'function') {
              showToast('⏳ Server is waking up, please wait...');
            }
          }, AUTH_WAKE_NOTICE_MS);
          try {
            return await fetch(url, Object.assign({}, options, { signal: controller.signal }));
          } finally {
            clearTimeout(timeoutId);
            clearTimeout(wakeId);
          }
        }

        function classifyAuthOutcome({ ok, status, data, error }) {
          if (error) {
            if (error.name === 'AbortError') {
              return {
                ok: false,
                kind: 'timeout',
                message: 'Server is taking too long to respond. Please try again.'
              };
            }
            return {
              ok: false,
              kind: 'network',
              message: 'Server unreachable, try again.'
            };
          }
          if (ok && data && data.token && data.username) {
            return {
              ok: true,
              kind: 'success',
              token: data.token,
              username: data.username,
              data
            };
          }
          const serverMsg = (data && data.error) ? data.error : 'Authentication failed.';
          return {
            ok: false,
            kind: status >= 500 ? 'server_error' : 'rejected',
            status: status || 0,
            message: serverMsg
          };
        }

        let sessionExpiredRedirecting = false;
        function handleSessionExpired() {
          try {
            [
              STORAGE_TOKEN_KEY,
              STORAGE_USER_KEY,
              'habbittracker_token',
              'currentUser',
              'habbittracker_user',
              'authToken',
              'token'
            ].forEach(k => localStorage.removeItem(k));
          } catch (_) {}
          currentUser = null;
          if (!sessionExpiredRedirecting) {
            sessionExpiredRedirecting = true;
            if (typeof showToast === 'function') {
              showToast('🔒 Session expired. Please sign in again.');
            }
            window.location.replace('login.html');
          }
        }

        function getAuthToken() {
          return localStorage.getItem(STORAGE_TOKEN_KEY) || '';
        }

        async function ensureOnlineServerSession() {
          const token = getAuthToken();
          if (!currentUser) return null;
          if (token && !token.includes('offline_') && !token.includes('firebase_') && !token.includes('android_') && token.length > 20) {
            return token;
          }

          // Security: Acquire cryptographic Firebase ID token as verified proof of identity
          let idToken = null;
          if (typeof firebase !== 'undefined' && firebase.auth && firebase.auth().currentUser) {
            try {
              idToken = await firebase.auth().currentUser.getIdToken();
            } catch (_) {}
          }

          // If no identity proof is available (e.g. guest offline session), do not attempt unauthenticated sync
          if (!idToken) {
            return token;
          }

          // Attempt to sync and register offline account with backend server with verified proof
          try {
            const res = await fetch(`${API_BASE}/api/auth/sync-offline-account`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                username: currentUser,
                email: userProfile.email || null,
                fullName: userProfile.fullName || currentUser,
                photo: userProfile.photo || '',
                idToken: idToken
              })
            });
            if (res.ok) {
              const data = await res.json();
              if (data.token) {
                localStorage.setItem(STORAGE_TOKEN_KEY, data.token);
                return data.token;
              }
            }
          } catch (e) {
            console.warn('Could not auto-sync offline account to server:', e);
          }
          return token;
        }

        async function apiFetch(endpoint, options = {}) {
          const url = endpoint.startsWith('http') ? endpoint : `${API_BASE}${endpoint}`;
          const headers = Object.assign({}, options.headers || {});

          if (!headers['Content-Type'] && !(options.body instanceof FormData)) {
            headers['Content-Type'] = 'application/json';
          }

          let token = getAuthToken();
          if (token && (token.includes('offline_') || token.includes('firebase_') || token.includes('android_')) && navigator.onLine) {
            const syncedToken = await ensureOnlineServerSession();
            if (syncedToken) token = syncedToken;
          }

          if (token && !headers['Authorization']) {
            headers['Authorization'] = `Bearer ${token}`;
          }

          options.headers = headers;

          try {
            const res = await fetch(url, options);
            if (res.status === 401) {
              console.warn('Backend session expired or invalid on', endpoint, '- clearing session and redirecting to login.');
              handleSessionExpired();
              const err = new Error('UNAUTHORIZED');
              err.status = 401;
              err.code = 'UNAUTHORIZED';
              throw err;
            }
            return res;
          } catch (err) {
            if (err.status === 401 || err.message === 'UNAUTHORIZED' || err.code === 'UNAUTHORIZED') throw err;
            // ===== DEBUG LOGGING (TEMPORARY — remove after diagnosing network issue) =====
            console.error('[apiFetch ERROR]', {
              url,
              endpoint,
              errorName: err.name,
              errorMessage: err.message,
              onLine: navigator.onLine,
              protocol: window.location.protocol,
              API_BASE: typeof API_BASE !== 'undefined' ? API_BASE : 'UNDEFINED'
            });
            // ============================================================================
            console.warn('API call failed or offline:', endpoint, err);
            throw err;
          }
        }

        // =============================================
        // STATE
        // =============================================
        let habits = [];
        let completions = {};
        let dailyTasks = {};
        let weeklyMeta = { focus: '', reward: '', affirmation: '', profileName: '', goalPercent: 90 };
        let habitHistory = {};

        let currentUser = localStorage.getItem(STORAGE_USER_KEY) || null;
        let userProfile = JSON.parse(localStorage.getItem(STORAGE_PROFILE_KEY) || localStorage.getItem('habbittracker_profile') || '{}') || {};
        let syncStatus = 'synced';
        let authMode = 'login';
        let accountAuthMode = 'login';
        let currentPlan = localStorage.getItem(STORAGE_PRO_KEY) || 'free';
        function migrateThemeId(raw) {
          try {
            if (typeof raw !== 'string') return 'khata';
            const val = raw.trim().toLowerCase();
            if (val === 'khata' || val === 'night' || val === 'auto') return val;
            if (val === 'daylight') return 'khata';
            if (val === 'default' || val === 'ember' || val === 'sunset' || val === 'sakura' || val === 'ocean' || val === 'matrix') return 'night';
            return 'khata';
          } catch (_) {
            return 'khata';
          }
        }
        let currentTheme = 'khata';
        try {
          const savedThemeRaw = localStorage.getItem(STORAGE_THEME_KEY);
          currentTheme = migrateThemeId(savedThemeRaw);
          if (savedThemeRaw && savedThemeRaw !== currentTheme) {
            localStorage.setItem(STORAGE_THEME_KEY, currentTheme);
          }
        } catch (_) {
          currentTheme = 'khata';
        }
        let activeChallenges = JSON.parse(localStorage.getItem(STORAGE_ACTIVE_CHALL_KEY) || '[]');
        let referralCode = localStorage.getItem(STORAGE_REFERRAL_KEY) || generateReferralCode();
        function svgIcon(name, cls = '') {
          return `<svg class="ui-icon ${cls}" aria-hidden="true"><use href="assets/icons.svg#icon-${name}"></use></svg>`;
        }
        function renderTallyMarksSvg(count) {
          const n = Math.max(0, Number(count) || 0);
          const capped = Math.min(n, 15);
          const groups = Math.floor(capped / 5);
          const rem = n <= 19 ? (n % 5) : 0;
          const groupW = 24;
          const paths = [];
          let x = 2;
          for (let g = 0; g < groups; g++) {
            for (let i = 0; i < 4; i++) {
              paths.push(`<path d="M${x + i * 5} 3v16"/>`);
            }
            paths.push(`<path d="M${x - 2} 17L${x + 17} 5"/>`);
            x += groupW;
          }
          for (let r = 0; r < rem; r++) {
            paths.push(`<path d="M${x + r * 5} 3v16"/>`);
          }
          const w = Math.max(16, x + rem * 5 + 2);
          return `<span class="tally-wrap" role="img" aria-label="${n}-day streak">` +
            `<svg class="tally-svg" width="${w}" height="22" viewBox="0 0 ${w} 22" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" aria-hidden="true">${paths.join('')}</svg>` +
            `<span class="tally-num">${n}</span>` +
            `</span>`;
        }
        const NAV_TABS = [
          { id: 'daily', label: 'Daily', icon: svgIcon('daily') },
          { id: 'weekly', label: 'Weekly', icon: svgIcon('weekly') },
          { id: 'monthly', label: 'Monthly', icon: svgIcon('monthly') },
          { id: 'friends', label: 'Friends', icon: svgIcon('friends') }
        ];

        function resolveInitialTab(searchStr) {
          const params = new URLSearchParams(searchStr || '');
          const raw = (params.get('tab') || 'daily').toLowerCase().trim();
          if (raw === 'leaderboard') return 'friends';
          if (['daily', 'weekly', 'monthly', 'friends', 'account', 'history'].includes(raw)) return raw;
          return 'daily';
        }

        const urlParams = new URLSearchParams(window.location.search);
        let activeTab = resolveInitialTab(window.location.search);
        let dailyDate = new Date();
        let weekAnchor = new Date();
        let monthAnchor = new Date();
        let editingHabitId = null;
        let settingTimeHabitId = null;
        let editingTaskKey = null;
        let selectedHistoryHabitId = null;
        let loaded = false;
        let firedAlarms = new Set();
        let notifPermission = (typeof Notification !== 'undefined') ? Notification.permission : 'unsupported';
        let aiSuggestionIndex = 0;

        const FREE_HABIT_LIMIT = 5;
        const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
        const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
        const VISUAL_THEMES = [
          { id: 'khata', name: 'Khata', iconName: 'sun', bg: '#F3F4EE', accent: '#1D4B8F', desc: 'Ruled paper & ballpoint ink' },
          { id: 'night', name: 'Night', iconName: 'moon', bg: '#14181F', accent: '#6CA0E8', desc: 'Calm study desk dark mode' },
          { id: 'auto', name: 'Automatic', iconName: 'auto', bg: '#F3F4EE', accent: '#1D4B8F', desc: 'Follows system appearance' }
        ];

        // Restore saved theme on startup
        document.documentElement.setAttribute('data-theme', currentTheme);
        if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
          const colorSchemeMq = window.matchMedia('(prefers-color-scheme: dark)');
          const handleSystemThemeChange = () => {
            if (currentTheme === 'auto') {
              document.documentElement.setAttribute('data-theme', 'auto');
            }
          };
          if (typeof colorSchemeMq.addEventListener === 'function') {
            colorSchemeMq.addEventListener('change', handleSystemThemeChange);
          }
        }

        // Referral code generator
        function generateReferralCode() {
          const code = 'HT' + Math.random().toString(36).substring(2, 7).toUpperCase();
          localStorage.setItem(STORAGE_REFERRAL_KEY, code);
          return code;
        }

        const isPro = () => currentPlan === 'pro' || currentPlan === 'team';

        // =============================================
        // AI SUGGESTIONS DATA
        // =============================================
        const AI_SUGGESTIONS = [
          { category: 'Wellness', title: 'Morning Sunlight Exposure', desc: 'Get 10 mins of natural light within an hour of waking. Regulates circadian rhythm and boosts serotonin.', habit: 'Morning sunlight (10 min)' },
          { category: 'Productivity', title: 'Time-blocking', desc: 'Block 90-min deep work sessions with no interruptions. Research shows this matches your ultradian rhythm.', habit: '90-min deep work block' },
          { category: 'Fitness', title: 'Post-meal Walks', desc: '10-15 minute walks after meals reduce blood sugar spikes by up to 30% and improve digestion.', habit: 'Walk after meals' },
          { category: 'Mental Health', title: 'Gratitude Journaling', desc: 'Writing 3 specific gratitudes daily rewires your brain for positivity within 21 days.', habit: 'Gratitude journal (3 things)' },
          { category: 'Sleep', title: 'Screen Curfew', desc: 'Stop screens 60 mins before bed. Blue light suppresses melatonin production by up to 85%.', habit: 'No screens 1 hour before bed' },
          { category: 'Hydration', title: 'Morning Water Ritual', desc: 'Drink 500ml of water immediately upon waking to rehydrate after 8 hours of sleep.', habit: '500ml water after waking' },
          { category: 'Learning', title: 'Spaced Repetition Review', desc: 'Review notes using the Feynman technique daily for 15 mins to maximize long-term retention.', habit: 'Spaced repetition review (15 min)' },
          { category: 'Social', title: 'Weekly Deep Connection', desc: 'Schedule 1 meaningful conversation per week with a friend/family. Strong social bonds are #1 longevity predictor.', habit: 'Meaningful conversation (weekly)' },
          { category: 'Mindfulness', title: 'Box Breathing', desc: '4-4-4-4 breathing for 5 mins daily activates parasympathetic nervous system and reduces cortisol.', habit: 'Box breathing (5 min)' },
          { category: 'Nutrition', title: 'Protein at Breakfast', desc: 'Eating 30g of protein within 30 mins of waking reduces hunger hormones and cravings all day.', habit: 'High-protein breakfast' },
        ];

        // =============================================
        // CHALLENGE PACKS DATA
        // =============================================
        const CHALLENGE_PACKS = [
          {
            id: 'fitness-21', category: 'fitness', emoji: '💪', title: '21-Day Fitness Reset',
            days: 21, price: 0, priceDisplay: 'Free', priceClass: 'free',
            tags: ['Beginner', 'Daily'],
            habits: ['Morning stretching (10 min)', 'Push-ups (20 reps)', 'Evening walk (30 min)'],
            description: 'Transform your body in 3 weeks with this beginner-friendly fitness routine.'
          },
          {
            id: 'mindful-30', category: 'mindful', emoji: '🧘', title: '30-Day Mindfulness',
            days: 30, price: 49, priceDisplay: '৳49', priceClass: 'pro-only',
            tags: ['Pro', 'Mental Health'],
            habits: ['Meditation (10 min)', 'Gratitude journal', 'Digital detox (1hr/day)'],
            description: 'Build mental resilience and focus with daily mindfulness practices.'
          },
          {
            id: 'reading-30', category: 'reading', emoji: '📚', title: '30-Day Reader',
            days: 30, price: 49, priceDisplay: '৳49', priceClass: 'pro-only',
            tags: ['Pro', 'Learning'],
            habits: ['Read 20 pages', 'Book notes review', 'Share 1 insight daily'],
            description: 'Read more consistently and retain knowledge with proven techniques.'
          },
          {
            id: 'nutrition-21', category: 'nutrition', emoji: '🥗', title: '21-Day Clean Eating',
            days: 21, price: 99, priceDisplay: '৳99', priceClass: 'pro-only',
            tags: ['Pro', 'Health'],
            habits: ['Meal prep Sunday', 'No junk food', 'Track macros', 'Drink 3L water'],
            description: 'Reset your diet and build healthy eating habits that stick.'
          },
          {
            id: 'productivity-14', category: 'productivity', emoji: '🚀', title: '14-Day Deep Work',
            days: 14, price: 149, priceDisplay: '৳149', priceClass: 'pro-only',
            tags: ['Pro', 'Career'],
            habits: ['90-min deep work block', 'No social media (9-12)', 'Daily review (15 min)'],
            description: 'Supercharge your productivity with elite performance techniques.'
          },
          {
            id: 'sleep-21', category: 'sleep', emoji: '😴', title: '21-Day Sleep Mastery',
            days: 21, price: 0, priceDisplay: 'Free', priceClass: 'free',
            tags: ['Beginner', 'Wellness'],
            habits: ['Sleep by 11pm', 'No screens 1hr before bed', 'Wake up same time'],
            description: 'Fix your sleep schedule and wake up feeling truly rested.'
          },
        ];

        // =============================================
        // STORAGE & SERVER SYNC
        // =============================================
        let socialPollingInterval = null;

        function startRealtimeSocialSync() {
          if (socialPollingInterval) clearInterval(socialPollingInterval);
          socialPollingInterval = setInterval(() => {
            if (currentUser && navigator.onLine && !document.hidden) {
              loadSocialData(true).catch(() => {});
            }
          }, 10000);
        }

        document.addEventListener('visibilitychange', () => {
          if (!document.hidden && currentUser && navigator.onLine) {
            loadSocialData(true).catch(() => {});
            syncBasicHabitNamesToServer().catch(() => {});
          }
        });

        async function loadState() {
          try { const h = localStorage.getItem(STORAGE_HABITS_KEY); habits = h ? JSON.parse(h) : defaultHabits(); } catch (e) { habits = defaultHabits(); }
          try { const c = localStorage.getItem(STORAGE_COMPLETIONS_KEY); completions = c ? JSON.parse(c) : {}; } catch (e) { completions = {}; }
          try { const t = localStorage.getItem(STORAGE_TASKS_KEY); dailyTasks = t ? JSON.parse(t) : {}; } catch (e) { dailyTasks = {}; }
          try {
            const m = localStorage.getItem(STORAGE_META_KEY);
            weeklyMeta = m ? JSON.parse(m) : { focus: '', reward: '', affirmation: '', profileName: '', goalPercent: 90 };
            if (weeklyMeta && weeklyMeta.focus && weeklyMeta.focus.toLowerCase().trim() === 'mattam na') {
              weeklyMeta.focus = '';
              localStorage.setItem(STORAGE_META_KEY, JSON.stringify(weeklyMeta));
            }
          } catch (e) {
            weeklyMeta = { focus: '', reward: '', affirmation: '', profileName: '', goalPercent: 90 };
          }
          try { const hh = localStorage.getItem(STORAGE_HISTORY_KEY); habitHistory = hh ? JSON.parse(hh) : {}; } catch (e) { habitHistory = {}; }
          loaded = true;
          render();

          // Initialize Firebase Cloud Firestore
          await initFirebaseFirestore();

          if (currentUser) {
            await loadFromServer();
            loadFriendsList().catch(console.error);
            refreshConversationsSummary().catch(() => {});
            setupFirestoreRealtimeListeners();
            firestoreSyncUserData().catch(console.error);
            startRealtimeSocialSync();
          }
        }

        // =============================================
        // LOCAL-FIRST REACTIVE STORAGE & GOOGLE DRIVE SYNC
        // =============================================

        async function triggerSaveAndSync() {
          try {
            // 1. Instantly persist entire detailed dataset to client browser (Single source of truth)
            localStorage.setItem(STORAGE_HABITS_KEY, JSON.stringify(habits));
            localStorage.setItem(STORAGE_COMPLETIONS_KEY, JSON.stringify(completions));
            localStorage.setItem(STORAGE_TASKS_KEY, JSON.stringify(dailyTasks));
            localStorage.setItem(STORAGE_META_KEY, JSON.stringify(weeklyMeta));
            localStorage.setItem(STORAGE_HISTORY_KEY, JSON.stringify(habitHistory));
            localStorage.setItem(STORAGE_ACTIVE_CHALL_KEY, JSON.stringify(activeChallenges));

            // 2. Real-time Cloud Sync with Firebase Cloud Firestore
            if (currentUser && navigator.onLine) {
              firestoreSyncUserData().catch(console.error);
            }

            // 3. Fire-and-forget: In background, send only lightweight basic habit names to server registry
            if (currentUser && getAuthToken() && navigator.onLine) {
              syncBasicHabitNamesToServer().catch(console.error);
            }
            return { success: true, local: true };
          } catch (e) {
            console.error('Local save failed', e);
            return { success: false, error: e };
          }
        }

        async function saveHabits() { return await triggerSaveAndSync(); }
        async function saveCompletions() { return await triggerSaveAndSync(); }
        async function saveDailyTasks() { return await triggerSaveAndSync(); }
        async function saveWeeklyMeta() { return await triggerSaveAndSync(); }
        async function saveHabitHistory() { return await triggerSaveAndSync(); }

        async function syncBasicHabitNamesToServer() {
          const token = getAuthToken();
          if (!currentUser || !token || !navigator.onLine) return;
          try {
            const bestStreak = typeof getBestStreak === 'function' ? getBestStreak() : 0;
            const todayStr = fmtDate(new Date());
            const todayDone = habits.filter(h => isScheduledFor(h, todayStr) && isDone(todayStr, h.id)).length;
            const todayTotal = habits.filter(h => isScheduledFor(h, todayStr)).length;

            const payload = {
              basic_habit_names: habits.map(h => h.name),
              activity: {
                highestStreak: bestStreak,
                todayCompleted: todayDone,
                todayTotal: todayTotal
              }
            };
            await apiFetch(`/api/sync`, {
              method: 'POST',
              body: JSON.stringify(payload)
            });
          } catch (err) {
            // Silent background sync
          }
        }

        async function loadFromServer() {
          const token = getAuthToken();
          if (!currentUser || !token) return;
          if (!navigator.onLine) {
            syncStatus = 'offline';
            render();
            return;
          }
          try {
            if (token.includes('offline_')) {
              await ensureOnlineServerSession();
            }
            const res = await apiFetch(`/api/sync`);
            if (res.ok) {
              const data = await res.json();
              if (data.plan) {
                currentPlan = data.plan;
                localStorage.setItem(STORAGE_PRO_KEY, currentPlan);
              }
              // If the user has zero habits in this browser (freshly installed or new device),
              // populate initial template habits from their server registry
              if (habits.length === 0 && Array.isArray(data.basic_habit_names) && data.basic_habit_names.length > 0) {
                habits = data.basic_habit_names.map(name => ({
                  id: 'h' + Date.now() + Math.random().toString(36).substring(2, 6),
                  name,
                  reminderTime: null,
                  days: null
                }));
                localStorage.setItem(STORAGE_HABITS_KEY, JSON.stringify(habits));
              }
              syncStatus = 'synced';
              await loadUserProfile();
            }
          } catch (err) {
            syncStatus = 'offline';
          }
          render();
        }

        async function syncWithServer() {
          return await triggerSaveAndSync();
        }

        // =============================================
        // GOOGLE DRIVE REST API INTEGRATION (AppData Folder)
        // =============================================
        let gdriveAccessToken = null;
        let gdriveTokenExpiry = 0;

        function openGoogleDriveGuideModal(title, htmlMessage) {
          const modal = document.getElementById('gdrive-guide-modal');
          if (!modal) return;
          const titleEl = document.getElementById('gdrive-modal-title');
          const bodyEl = document.getElementById('gdrive-modal-body');
          if (titleEl) titleEl.textContent = title || 'Google Drive Backup Notice';
          if (bodyEl) bodyEl.textContent = htmlMessage || '';
          modal.style.display = 'flex';
          modal.setAttribute('aria-hidden', 'false');
        }

        function closeGoogleDriveGuideModal() {
          const modal = document.getElementById('gdrive-guide-modal');
          if (!modal) return;
          modal.style.display = 'none';
          modal.setAttribute('aria-hidden', 'true');
        }

        async function getGoogleDriveAccessToken() {
          if (gdriveAccessToken && Date.now() < gdriveTokenExpiry - 60000) {
            return gdriveAccessToken;
          }

          let clientId = '';

          // Fallback client ID so mobile APK & static deploys never fail with Missing Client ID
          if (!clientId) {
            clientId = '365378782048-q4e8vqhvta0mo7flstjkqd1ootukvhk6.apps.googleusercontent.com';
          }

          if (typeof google === 'undefined' || !google.accounts || !google.accounts.oauth2) {
            throw new Error('GOOGLE_IDENTITY_NOT_READY');
          }

          return new Promise((resolve, reject) => {
            try {
              const tokenClient = google.accounts.oauth2.initTokenClient({
                client_id: clientId,
                scope: 'https://www.googleapis.com/auth/drive.appdata',
                error_callback: (err) => {
                  console.warn('Google Token Client Error:', err);
                  const msg = err && (err.message || err.type) ? (err.message || err.type) : 'POPUP_FAILED';
                  reject(new Error(msg));
                },
                callback: (tokenRes) => {
                  if (tokenRes.error) {
                    console.warn('Google Drive Auth Callback Error:', tokenRes.error);
                    reject(new Error(tokenRes.error_description || tokenRes.error));
                    return;
                  }
                  if (!tokenRes.access_token) {
                    reject(new Error('NO_TOKEN_RECEIVED'));
                    return;
                  }
                  gdriveAccessToken = tokenRes.access_token;
                  gdriveTokenExpiry = Date.now() + (parseInt(tokenRes.expires_in, 10) || 3600) * 1000;
                  resolve(gdriveAccessToken);
                }
              });
              tokenClient.requestAccessToken({ prompt: '' });
            } catch (initErr) {
              reject(initErr);
            }
          });
        }

        // =============================================
        // ROCK-SOLID CLOUD ACCOUNT & SNAPSHOT VAULT
        // =============================================

        function saveDailySnapshot() {
          try {
            const today = fmtDate(new Date());
            const vault = JSON.parse(localStorage.getItem('habbittracker_snapshot_vault') || '{}');
            vault[today] = {
              date: today,
              savedAt: new Date().toISOString(),
              habitsCount: habits.length,
              completionsCount: getAllTimeDone(),
              habits: JSON.parse(JSON.stringify(habits)),
              completions: JSON.parse(JSON.stringify(completions)),
              dailyTasks: JSON.parse(JSON.stringify(dailyTasks)),
              weeklyMeta: JSON.parse(JSON.stringify(weeklyMeta)),
              habitHistory: JSON.parse(JSON.stringify(habitHistory))
            };
            const keys = Object.keys(vault).sort();
            while (keys.length > 7) {
              const oldest = keys.shift();
              delete vault[oldest];
            }
            localStorage.setItem('habbittracker_snapshot_vault', JSON.stringify(vault));
          } catch (e) {
            console.warn('Snapshot error:', e);
          }
        }

        async function backupToCloudAccount() {
          const spinIcon = document.getElementById('cloud-account-spin');
          const spinIconLogout = document.getElementById('cloud-account-spin-logout');
          if (spinIcon) spinIcon.textContent = '⏳';
          if (spinIconLogout) spinIconLogout.textContent = '⏳';
          showToast('☁️ Backing up to your HabbitTracker account...');

          const token = getAuthToken();
          if (!currentUser || !token) {
            if (spinIcon) spinIcon.textContent = '☁️';
            if (spinIconLogout) spinIconLogout.textContent = '☁️';
            showToast('⚠️ Please sign in first to back up to your cloud account!');
            setTab('account');
            return;
          }

          try {
            const todayStr = fmtDate(new Date());
            const scheduledToday = scheduledHabits(todayStr);
            const doneToday = scheduledToday.filter(h => isDone(todayStr, h.id)).length;
            const highestStreak = getBestStreak();

            const backupPayload = {
              version: '2.0',
              app: 'HabbitTracker',
              exportedAt: new Date().toISOString(),
              username: currentUser,
              habits,
              completions,
              dailyTasks,
              weeklyMeta,
              habitHistory,
              activeChallenges,
              activity: {
                highestStreak,
                todayCompleted: doneToday,
                todayTotal: scheduledToday.length
              }
            };

            const res = await apiFetch('/api/backup', {
              method: 'POST',
              body: JSON.stringify(backupPayload)
            });

            if (res.ok) {
              const now = new Date();
              const syncTimeStr = `${now.toLocaleDateString([], { month: 'short', day: 'numeric' })} at ${now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
              localStorage.setItem('cloud_account_last_sync', syncTimeStr);
              saveDailySnapshot();
              showToast('🎉 Cloud backup successful! Your habits and streaks are safe online.');
              render();
            } else {
              const data = await res.json().catch(() => ({}));
              throw new Error(data.error || 'Server rejected backup');
            }
          } catch (err) {
            console.error('Cloud Account Backup Error:', err);
            saveDailySnapshot();
            showToast(`⚠️ Server sync paused. Local snapshot saved. (${err.message || 'Network error'})`);
          } finally {
            if (spinIcon) spinIcon.textContent = '☁️';
            if (spinIconLogout) spinIconLogout.textContent = '☁️';
          }
        }

        async function restoreFromCloudAccount() {
          const spinIcon = document.getElementById('cloud-restore-spin');
          if (spinIcon) spinIcon.textContent = '⏳';
          showToast('🔍 Checking cloud backup on your account...');

          const token = getAuthToken();
          if (!currentUser || !token) {
            if (spinIcon) spinIcon.textContent = '📥';
            showToast('⚠️ Please sign in first to restore from your cloud account!');
            setTab('account');
            return;
          }

          try {
            const res = await apiFetch('/api/backup');
            if (res.ok) {
              const data = await res.json();
              const backup = data.backup;
              if (!backup || !backup.habits) {
                showToast('ℹ️ No backup found on your cloud account yet.');
                return;
              }

              const habitsCount = Array.isArray(backup.habits) ? backup.habits.length : 0;
              const dateStr = backup.exportedAt ? new Date(backup.exportedAt).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' }) : 'recently';
              
              if (!confirm(`Restore cloud backup from ${dateStr} containing ${habitsCount} habits? Current local data will be replaced.`)) {
                return;
              }

              if (Array.isArray(backup.habits)) habits = backup.habits;
              if (backup.completions && typeof backup.completions === 'object') completions = backup.completions;
              if (backup.dailyTasks && typeof backup.dailyTasks === 'object') dailyTasks = backup.dailyTasks;
              if (backup.weeklyMeta && typeof backup.weeklyMeta === 'object') weeklyMeta = backup.weeklyMeta;
              if (backup.habitHistory && typeof backup.habitHistory === 'object') habitHistory = backup.habitHistory;
              if (Array.isArray(backup.activeChallenges)) activeChallenges = backup.activeChallenges;

              triggerSaveAndSync();
              saveDailySnapshot();
              showToast('✅ Cloud backup restored successfully!');
              render();
            } else {
              const data = await res.json().catch(() => ({}));
              showToast(`ℹ️ ${data.error || 'No cloud backup found on your account.'}`);
            }
          } catch (err) {
            console.error('Cloud Restore Error:', err);
            showToast('❌ Could not restore from cloud account. Check network.');
          } finally {
            if (spinIcon) spinIcon.textContent = '📥';
          }
        }

        async function syncWithGoogleDrive() {
          await backupToCloudAccount();
        }

        async function restoreFromGoogleDrive() {
          await restoreFromCloudAccount();
        }

        // =============================================
        // PRO PLAN ACTIVATION & UPCOMING HUB
        // =============================================
        function updateModalTabIndicator(tabName, smooth = true) {
          const container = document.getElementById('modal-hub-tabs');
          const activeBtn = document.getElementById(`modal-tab-btn-${tabName}`);
          const indicator = document.getElementById('modal-tab-indicator');
          if (!container || !activeBtn || !indicator) return;

          const left = activeBtn.offsetLeft;
          const width = activeBtn.offsetWidth;

          if (!smooth) {
            indicator.style.transition = 'none';
          } else {
            indicator.style.transition = 'transform 0.3s cubic-bezier(0.22, 1, 0.36, 1), width 0.3s cubic-bezier(0.22, 1, 0.36, 1)';
          }

          indicator.style.transform = `translateX(${left}px)`;
          indicator.style.width = `${width}px`;
          indicator.classList.add('ready');

          if (container.scrollWidth > container.clientWidth) {
            const scrollTarget = left - (container.clientWidth / 2) + (width / 2);
            container.scrollTo({ left: Math.max(0, scrollTarget), behavior: smooth ? 'smooth' : 'auto' });
          }
        }

        function switchUpcomingTab(tabName) {
          const targetTab = (tabName === 'coach' || tabName === 'pro' || tabName === 'challenges') ? tabName : 'roadmap';
          const tabs = ['roadmap', 'challenges', 'coach', 'pro'];
          tabs.forEach(t => {
            const btn = document.getElementById(`modal-tab-btn-${t}`);
            const panel = document.getElementById(`upcoming-panel-${t}`);
            if (btn) btn.classList.toggle('active', t === targetTab);
            if (panel) {
              if (t === targetTab) {
                panel.style.display = 'block';
                panel.classList.remove('upcoming-hub-panel');
                void panel.offsetWidth;
                panel.classList.add('upcoming-hub-panel');
                if (t === 'challenges') {
                  panel.innerHTML = renderChallenges();
                } else if (t === 'coach') {
                  panel.innerHTML = renderAICoach();
                } else if (t === 'pro') {
                  panel.innerHTML = renderProPage();
                }
              } else {
                panel.style.display = 'none';
              }
            }
          });
          requestAnimationFrame(() => updateModalTabIndicator(targetTab, true));
        }

        function showPricingModal(tab = 'roadmap') {
          const modal = document.getElementById('pricing-modal');
          if (!modal) return;
          modal.classList.add('active');
          modal.setAttribute('aria-hidden', 'false');
          switchUpcomingTab(tab);
          setTimeout(() => updateModalTabIndicator(tab, false), 60);
        }

        function hidePricingModal() {
          const modal = document.getElementById('pricing-modal');
          if (!modal) return;
          modal.classList.remove('active');
          modal.setAttribute('aria-hidden', 'true');
        }

        async function activatePro(planType) {
          showToast('ℹ️ Paid subscriptions are currently disabled while verified payment gateway integration is in progress.');
        }

        function showSuccessOverlay(title, sub) {
          const el = document.createElement('div');
          el.className = 'success-overlay';
          el.innerHTML = `
    <div class="success-circle">🎉</div>
    <div class="success-title">${esc(title)}</div>
    <div class="success-sub">${esc(sub)}</div>
    <button class="success-close" data-action="dismiss-success-overlay">Start Exploring!</button>
  `;
          document.body.appendChild(el);
        }

        // =============================================
        // AUTH HANDLERS
        // =============================================
        function showLoginModal() {
          authMode = 'login';
          document.getElementById('auth-modal-title').textContent = 'Sign In';
          document.getElementById('auth-submit-btn').textContent = 'Sign In';
          document.getElementById('auth-toggle-link').textContent = 'Create new account';
          document.getElementById('auth-email-label').textContent = 'USERNAME';
          document.getElementById('auth-username').value = '';
          document.getElementById('auth-password').value = '';
          document.getElementById('auth-fullname-field').style.display = 'none';
          document.getElementById('auth-class-field').style.display = 'none';
          const modal = document.getElementById('auth-modal');
          modal.classList.add('active');
          modal.setAttribute('aria-hidden', 'false');
        }

        function hideLoginModal() {
          const modal = document.getElementById('auth-modal');
          modal.classList.remove('active');
          modal.setAttribute('aria-hidden', 'true');
        }

        let authUsernameTimer = null;

        function resetUsernameFeedback(inputId, feedbackId, iconId) {
          const inputEl = document.getElementById(inputId);
          const feedbackEl = document.getElementById(feedbackId);
          const iconEl = document.getElementById(iconId);
          if (inputEl) {
            inputEl.style.borderColor = '';
            inputEl.style.boxShadow = '';
          }
          if (feedbackEl) {
            feedbackEl.style.display = 'none';
            feedbackEl.textContent = '';
          }
          if (iconEl) {
            iconEl.style.display = 'none';
            iconEl.innerHTML = '';
          }
        }

        async function checkLiveUsernameAvailability(inputId, feedbackId, iconId) {
          const inputEl = document.getElementById(inputId);
          const feedbackEl = document.getElementById(feedbackId);
          const iconEl = document.getElementById(iconId);
          if (!inputEl) return;

          const rawVal = inputEl.value.trim();
          if (!rawVal) {
            resetUsernameFeedback(inputId, feedbackId, iconId);
            return;
          }

          const normalizedUser = rawVal.toLowerCase();
          const usernameRegex = /^[a-z0-9_]{3,20}$/;
          if (!usernameRegex.test(normalizedUser)) {
            inputEl.style.borderColor = 'var(--danger)';
            inputEl.style.boxShadow = '0 0 0 1px var(--danger)';
            if (iconEl) {
              iconEl.style.display = 'flex';
              iconEl.innerHTML = `<span style="color:var(--danger);font-weight:900;">✕</span>`;
            }
            if (feedbackEl) {
              feedbackEl.style.display = 'block';
              feedbackEl.style.color = 'var(--danger)';
              feedbackEl.textContent = 'Username must be 3-20 lowercase letters, numbers, or underscores.';
            }
            return false;
          }

          if (iconEl) {
            iconEl.style.display = 'flex';
            iconEl.innerHTML = `<span class="spinner" style="display:inline-block;width:12px;height:12px;border:2px solid var(--muted);border-top-color:transparent;border-radius:50%;animation:spin 0.6s linear infinite;"></span>`;
          }

          try {
            const res = await fetch(`${API_BASE}/api/auth/check-username?username=${encodeURIComponent(normalizedUser)}`);
            const data = await res.json();

            // If user changed input in the meantime, ignore old result
            if (inputEl.value.trim().toLowerCase() !== rawVal.toLowerCase()) return;

            if (data.available) {
              inputEl.style.borderColor = 'var(--tide, #10b981)';
              inputEl.style.boxShadow = '0 0 0 1px rgba(73,220,201,0.35)';
              if (iconEl) {
                iconEl.style.display = 'flex';
                iconEl.innerHTML = `<span style="color:var(--tide, #10b981);font-weight:900;">✓</span>`;
              }
              if (feedbackEl) {
                feedbackEl.style.display = 'block';
                feedbackEl.style.color = 'var(--tide, #10b981)';
                feedbackEl.textContent = '✓ Username available';
              }
              return true;
            } else {
              inputEl.style.borderColor = 'var(--danger)';
              inputEl.style.boxShadow = '0 0 0 1px var(--danger)';
              if (iconEl) {
                iconEl.style.display = 'flex';
                iconEl.innerHTML = `<span style="color:var(--danger);font-weight:900;">✕</span>`;
              }
              if (feedbackEl) {
                feedbackEl.style.display = 'block';
                feedbackEl.style.color = 'var(--danger)';
                feedbackEl.textContent = data.error || 'Username is already taken';
              }
              return false;
            }
          } catch (err) {
            console.error('Username check error:', err);
          }
        }

        function handleAuthUsernameInput() {
          clearTimeout(authUsernameTimer);
          authUsernameTimer = setTimeout(() => {
            checkLiveUsernameAvailability('auth-username', 'auth-username-feedback', 'auth-username-icon');
          }, 300);
        }

        function handleAuthUsernameBlur() {
          clearTimeout(authUsernameTimer);
          checkLiveUsernameAvailability('auth-username', 'auth-username-feedback', 'auth-username-icon');
        }

        function toggleAuthMode() {
          const registering = authMode === 'login';
          authMode = registering ? 'register' : 'login';
          document.getElementById('auth-email-label').textContent = 'USERNAME';
          document.getElementById('auth-fullname-field').style.display = registering ? 'block' : 'none';
          document.getElementById('auth-class-field').style.display = registering ? 'block' : 'none';
          document.getElementById('auth-modal-title').textContent = registering ? 'Create Account' : 'Sign In';
          document.getElementById('auth-submit-btn').textContent = registering ? 'Create Account' : 'Sign In';
          document.getElementById('auth-toggle-link').textContent = registering ? 'Already have an account? Sign in' : 'Create new account';
        }

        async function submitAuth() {
          const username = document.getElementById('auth-username').value.trim().toLowerCase();
          const password = document.getElementById('auth-password').value;
          const fullName = document.getElementById('auth-fullname').value.trim();
          const className = document.getElementById('auth-class').value.trim();
          const submitBtn = document.getElementById('auth-submit-btn');
          if (!username || !password) { showToast('Enter your username and password.'); return; }
          let payload;
          if (authMode === 'register') {
            if (!/^[a-z0-9_]{3,20}$/.test(username)) { showToast('Username must be 3-20 lowercase letters, numbers, or underscores.'); return; }
            if (fullName.length < 2 || fullName.length > 60) { showToast('Full name must be 2-60 characters.'); return; }
            if (className.length < 1 || className.length > 30) { showToast('Class must be 1-30 characters.'); return; }
            if (password.length < 6) { showToast('Password must be at least 6 characters long.'); return; }
            payload = { username, fullName, className, password };
          } else {
            payload = { username, password };
          }
          submitBtn.disabled = true;
          const originalBtnText = submitBtn.textContent;
          submitBtn.innerHTML = `<span class="spinner" style="display:inline-block;width:12px;height:12px;border:2px solid #fff;border-top-color:transparent;border-radius:50%;animation:spin 0.6s linear infinite;margin-right:6px;"></span> Please wait...`;
          const endpoint = authMode === 'login' ? `${API_BASE}/api/auth/login` : `${API_BASE}/api/auth/register`;
          try {
            const res = await fetchWithAuthTimeout(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
            const data = await res.json().catch(() => ({}));
            const outcome = classifyAuthOutcome({ ok: res.ok, status: res.status, data });
            if (!outcome.ok) { showToast(`⚠️ ${outcome.message}`); return; }
            localStorage.setItem(STORAGE_TOKEN_KEY, outcome.token);
            currentUser = outcome.username;
            localStorage.setItem(STORAGE_USER_KEY, currentUser);
            localStorage.setItem(VERIFIED_DEVICE_USER_KEY, currentUser);
            if (data.plan) { currentPlan = data.plan; localStorage.setItem(STORAGE_PRO_KEY, currentPlan); }
            hideLoginModal();
            await loadState();
            await triggerSaveAndSync();
            await loadFromServer();
            setTab('daily');
          } catch (err) {
            const netOutcome = classifyAuthOutcome({ error: err });
            showToast(`⚠️ ${netOutcome.message}`);
          } finally {
            submitBtn.disabled = false;
            submitBtn.textContent = originalBtnText;
          }
        }

        let googleClientInitialized = false;
        let googleTokenClient = null;

        async function handleGoogleSignIn() {
          // 1. Android Native Bridge Support
          if (window.AndroidBridge && (typeof window.AndroidBridge.signInWithGoogle === 'function' || typeof window.AndroidBridge.triggerGoogleSignIn === 'function')) {
            if (typeof window.AndroidBridge.signInWithGoogle === 'function') {
              window.AndroidBridge.signInWithGoogle();
            } else {
              window.AndroidBridge.triggerGoogleSignIn();
            }
            return;
          }

          try {
            // 2. Fetch public client configuration from server (GOOGLE_CLIENT_ID required)
            let clientId = '';
            try {
              const res = await fetchWithAuthTimeout(`${API_BASE}/api/config`);
              if (res.ok) {
                const config = await res.json().catch(() => ({}));
                if (config && config.googleClientId) clientId = config.googleClientId;
              }
            } catch (cfgErr) {
              console.warn('Could not fetch server config:', cfgErr);
            }

            if (!clientId) {
              showToast('⚠️ Google Sign-In is not configured on this server.');
              return;
            }

            if (typeof google === 'undefined' || !google.accounts || !google.accounts.id) {
              showToast('⚠️ Google service is loading. Please check your internet connection.');
              return;
            }

            // Initialize Google Identity Services (ID Token flow only — never OAuth2 access_token)
            if (!googleClientInitialized) {
              google.accounts.id.initialize({
                client_id: clientId,
                callback: handleGoogleCredentialResponse,
                auto_select: false
              });
              googleClientInitialized = true;
            }

            // Prompt GIS for a signed ID token
            google.accounts.id.prompt((notification) => {
              if (notification && (notification.isNotDisplayed() || notification.isSkippedMoment())) {
                showToast('ℹ️ Google One-Tap was dismissed or blocked by browser settings.');
              }
            });
          } catch (err) {
            console.error('Google Sign-In Error:', err);
            showToast('⚠️ Could not connect to Google Sign-In service.');
          }
        }

        async function sendVerifiedGoogleAuth(authPayload) {
          if (!authPayload || !authPayload.credential || typeof authPayload.credential !== 'string') {
            showToast('❌ A valid Google ID token is required.');
            return;
          }
          showToast('🔄 Signing in with Google...');

          try {
            const res = await fetchWithAuthTimeout(`${API_BASE}/api/auth/google`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ credential: authPayload.credential })
            });
            const data = await res.json().catch(() => ({}));
            const outcome = classifyAuthOutcome({ ok: res.ok && data.success !== false, status: res.status, data });
            if (outcome.ok) {
              localStorage.setItem(STORAGE_TOKEN_KEY, outcome.token);
              currentUser = outcome.username;
              localStorage.setItem(STORAGE_USER_KEY, currentUser);
              if (data.plan) {
                currentPlan = data.plan;
                localStorage.setItem(STORAGE_PRO_KEY, currentPlan);
              }
              showToast(`🎉 Welcome, ${outcome.username}!`);
              hideLoginModal();
              await loadState();
              await triggerSaveAndSync();
              await loadFromServer();
              setTab('daily');
              render();
              return;
            }
            showToast(`❌ ${outcome.message}`);
          } catch (err) {
            console.warn('Google auth network failure:', err);
            const netOutcome = classifyAuthOutcome({ error: err });
            showToast(`⚠️ ${netOutcome.message}`);
          }
        }

        async function handleGoogleCredentialResponse(response) {
          if (!response || !response.credential) {
            showToast('⚠️ Google sign-in was cancelled.');
            return;
          }
          await sendVerifiedGoogleAuth({ credential: response.credential });
        }

        // Android Native Bridge callback
        window.onAndroidGoogleSignInSuccess = async function (tokenOrEmail, name, idToken) {
          if (!idToken || typeof idToken !== 'string') {
            showToast('❌ Google sign-in did not return a verified ID token. Please try again.');
            return;
          }
          await sendVerifiedGoogleAuth({ credential: idToken });
        };

        function renderApp() {
          render();
        }

        function showLogoutModal() {
          const modal = document.getElementById('logout-warning-modal');
          if (modal) {
            modal.style.display = 'flex';
            modal.classList.add('active');
            modal.setAttribute('aria-hidden', 'false');
          }
        }

        function closeLogoutModal() {
          const modal = document.getElementById('logout-warning-modal');
          if (modal) {
            modal.style.display = 'none';
            modal.classList.remove('active');
            modal.setAttribute('aria-hidden', 'true');
          }
        }

        function handleLogout() {
          showLogoutModal();
        }

        async function executeLogout() {
          closeLogoutModal();

          const tokenToInvalidate = getAuthToken();

          // 1. Immediately purge all in-memory user & session state
          currentUser = null;
          currentPlan = 'free';
          userProfile = {};
          cachedFriends = [];
          cachedFriendRequests = [];
          friendSearchResults = [];
          friendSearchQuery = '';
          if (weeklyMeta && weeklyMeta.profileName) {
            weeklyMeta.profileName = '';
          }

          // 2. Immediately purge all storage keys for authentication & identity
          try {
            const keysToRemove = [
              STORAGE_TOKEN_KEY,
              STORAGE_USER_KEY,
              STORAGE_PROFILE_KEY,
              STORAGE_PRO_KEY,
              STORAGE_PENDING_SYNC_KEY,
              'currentUser',
              'habbittracker_user',
              'habbittracker_token',
              'habbittracker_profile',
              'habbittracker_profile_v1',
              'authToken',
              'token',
              'user'
            ];
            keysToRemove.forEach(k => localStorage.removeItem(k));
          } catch (_) {}

          // Sign out of Firebase Auth
          if (typeof firebase !== 'undefined' && firebase.auth) {
            try { firebase.auth().signOut(); } catch (_) { }
          }
          if (typeof google !== 'undefined' && google.accounts && google.accounts.id) {
            try { google.accounts.id.disableAutoSelect(); } catch (_) { }
          }

          // 4. Detach real-time Firestore listeners
          if (typeof firestoreUserUnsubscribe === 'function') {
            try { firestoreUserUnsubscribe(); } catch (_) { }
            firestoreUserUnsubscribe = null;
          }
          if (typeof firestoreChatUnsubscribe === 'function') {
            try { firestoreChatUnsubscribe(); } catch (_) { }
            firestoreChatUnsubscribe = null;
          }
          if (typeof firestoreNudgeUnsubscribe === 'function') {
            try { firestoreNudgeUnsubscribe(); } catch (_) { }
            firestoreNudgeUnsubscribe = null;
          }

          // 5. Non-blocking server-side session revocation
          if (tokenToInvalidate) {
            fetch(`${API_BASE}/api/auth/logout`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${tokenToInvalidate}`
              }
            }).catch(() => {});
          }

          syncStatus = 'synced';
          showToast('🔒 Logged out successfully! Heading to login page...');

          // 6. Immediate clean redirect to 1st page / login page
          window.location.replace('login.html');
        }

        // =============================================
        // ACCOUNT & DATA DELETION (Right to be Forgotten)
        // =============================================
        async function handleDeleteAccount() {
          if (!currentUser) return;
          const confirmFirst = confirm(`⚠️ DEACTIVATE ACCOUNT\n\nAre you sure you want to deactivate the account for "${currentUser}"?\n\nYour account will be deactivated and scheduled for permanent deletion in 30 days. You may recover it at any time within 30 days by logging back in.\n\nYour local habits will be kept intact so you can resume if you restore.`);
          if (!confirmFirst) return;

          const confirmSecond = prompt(`To confirm deactivation, please type your username (${currentUser}) below:`);
          if (!confirmSecond || confirmSecond.trim().toLowerCase() !== currentUser.toLowerCase()) {
            showToast('❌ Account deactivation cancelled: Username confirmation mismatch.');
            return;
          }

          const token = getAuthToken();
          if (token) {
            try {
              const res = await fetch(`${API_BASE}/api/user/account`, {
                method: 'DELETE',
                headers: {
                  'Content-Type': 'application/json',
                  'Authorization': `Bearer ${token}`
                }
              });
              const data = await res.json();
              if (!res.ok) {
                showToast('❌ ' + (data.error || 'Failed to deactivate account on server.'));
                return;
              }
              showToast('⏳ Account deactivated. Scheduled for permanent deletion in 30 days.');
            } catch (err) {
              console.error('Account deactivation network error:', err.message || 'Network error');
              showToast('⚠️ Server could not be reached.');
              return;
            }
          }

          // Do NOT clear IndexedDB or local habits on deactivation; just log out.
          await handleLogout();
        }

        // =============================================
        // THEME SWITCHER
        // =============================================
        let isThemeMenuOpen = false;

        function toggleThemeMenu(e) {
          if (e) e.stopPropagation();
          isThemeMenuOpen = !isThemeMenuOpen;
          const wrap = document.getElementById('topbar-theme-wrap');
          const menu = document.getElementById('topbar-theme-menu');
          if (menu) {
            menu.style.display = isThemeMenuOpen ? 'flex' : 'none';
          }
          if (wrap) {
            wrap.classList.toggle('open', isThemeMenuOpen);
          }
        }

        function closeThemeMenu() {
          if (!isThemeMenuOpen) return;
          isThemeMenuOpen = false;
          const wrap = document.getElementById('topbar-theme-wrap');
          const menu = document.getElementById('topbar-theme-menu');
          if (menu) menu.style.display = 'none';
          if (wrap) wrap.classList.remove('open');
        }

        function cycleNextTheme(e) {
          if (e) e.stopPropagation();
          const currentIdx = VISUAL_THEMES.findIndex(t => t.id === currentTheme);
          const nextIdx = (currentIdx + 1) % VISUAL_THEMES.length;
          const nextTheme = VISUAL_THEMES[nextIdx];
          setTheme(nextTheme.id);
        }

        function setTheme(themeId) {
          const nextId = migrateThemeId(themeId);
          currentTheme = nextId;
          try {
            localStorage.setItem(STORAGE_THEME_KEY, nextId);
          } catch (_) {}
          document.documentElement.setAttribute('data-theme', nextId);
          isThemeMenuOpen = false;
          render();
          const activeObj = VISUAL_THEMES.find(t => t.id === nextId);
          const sm = document.getElementById('settings-modal');
          if (sm && sm.classList.contains('open')) renderSettingsModalContent();
          showToast(`Theme applied: ${activeObj ? activeObj.name : nextId}`, 1500);
        }

        let lastSettingsOpener = null;

        function getFocusableElements(container) {
          if (!container || typeof container.querySelectorAll !== "function") return [];
          return Array.from(container.querySelectorAll(
            'button:not([disabled]), a[href], input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
          )).filter(el => el.offsetParent !== null || el === document.activeElement);
        }

        function trapDialogFocus(e, container) {
          if (e.key !== "Tab" || !container) return;
          const focusables = getFocusableElements(container);
          if (!focusables.length) return;
          const first = focusables[0];
          const last = focusables[focusables.length - 1];
          if (e.shiftKey) {
            if (document.activeElement === first || !container.contains(document.activeElement)) {
              e.preventDefault();
              last.focus();
            }
          } else if (document.activeElement === last || !container.contains(document.activeElement)) {
            e.preventDefault();
            first.focus();
          }
        }

        function syncBodyScrollLock() {
          if (typeof document === "undefined" || !document.body || !document.body.classList) return;
          const anyOpen = ["nav-drawer", "settings-modal", "messages-hub-modal", "help-modal"].some(id => {
            const el = document.getElementById(id);
            return Boolean(el && el.classList && el.classList.contains("open"));
          });
          document.body.classList.toggle("modal-open", anyOpen);
        }

        function renderSettingsModalContent() {
          const body = document.getElementById("settings-modal-body");
          if (!body) return;
          const syncText = localStorage.getItem("cloud_account_last_sync")
            ? "Synced: " + esc(localStorage.getItem("cloud_account_last_sync"))
            : "Cloud Sync: Ready";

          const themesHtml = VISUAL_THEMES.map(t => {
            const isActive = currentTheme === t.id;
            return `<button type="button" class="settings-theme-pill ${isActive ? 'active' : ''}" data-action="set-theme" data-theme-id="${t.id}" aria-pressed="${isActive}">
              <svg class="ui-icon ui-icon-sm" aria-hidden="true"><use href="assets/icons.svg#icon-${t.iconName}"></use></svg>
              <span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(t.name)}</span>
              ${isActive ? '<svg class="ui-icon ui-icon-sm" aria-hidden="true"><use href="assets/icons.svg#icon-pen-tick"></use></svg>' : ''}
            </button>`;
          }).join("");

          body.innerHTML = `
            <section class="settings-section" aria-label="Appearance">
              <h3 class="settings-section-title">Appearance</h3>
              <div class="settings-theme-grid">${themesHtml}</div>
            </section>
            <section class="settings-section" aria-label="Backup and Data">
              <h3 class="settings-section-title">${svgIcon('cloud', 'ui-icon-sm')} Backup &amp; Data (${syncText})</h3>
              <div class="settings-action-stack">
                <button type="button" class="settings-row-btn" data-action="backup-cloud">
                  <span class="settings-row-label">${svgIcon('cloud', 'ui-icon-sm')}<span>Backup to cloud account</span></span>${svgIcon('chevron-right', 'ui-icon-sm')}
                </button>
                <button type="button" class="settings-row-btn" data-action="restore-cloud">
                  <span class="settings-row-label">${svgIcon('download', 'ui-icon-sm')}<span>Restore from cloud account</span></span>${svgIcon('chevron-right', 'ui-icon-sm')}
                </button>
                <button type="button" class="settings-row-btn" data-action="export-backup">
                  <span class="settings-row-label">${svgIcon('download', 'ui-icon-sm')}<span>Export backup JSON</span></span>${svgIcon('chevron-right', 'ui-icon-sm')}
                </button>
                <button type="button" class="settings-row-btn" data-action="import-backup">
                  <span class="settings-row-label">${svgIcon('upload', 'ui-icon-sm')}<span>Import backup JSON</span></span>${svgIcon('chevron-right', 'ui-icon-sm')}
                </button>
                <button type="button" class="settings-row-btn danger" data-action="clear-all-data">
                  <span class="settings-row-label">${svgIcon('trash', 'ui-icon-sm')}<span>Clear all local habit data</span></span>${svgIcon('chevron-right', 'ui-icon-sm')}
                </button>
              </div>
            </section>
            <section class="settings-section" aria-label="Account and Privacy">
              <h3 class="settings-section-title">${svgIcon('lock', 'ui-icon-sm')} Account &amp; Privacy</h3>
              <div class="settings-action-stack">
                <button type="button" class="settings-row-btn" data-action="open-edit-profile-from-settings">
                  <span class="settings-row-label">${svgIcon('edit', 'ui-icon-sm')}<span>Edit profile</span></span>${svgIcon('chevron-right', 'ui-icon-sm')}
                </button>
                <button type="button" class="settings-row-btn" data-action="open-change-password-from-settings">
                  <span class="settings-row-label">${svgIcon('lock', 'ui-icon-sm')}<span>Change password</span></span>${svgIcon('chevron-right', 'ui-icon-sm')}
                </button>
                <button type="button" class="settings-row-btn" data-action="open-privacy-info">
                  <span class="settings-row-label">${svgIcon('shield', 'ui-icon-sm')}<span>Privacy &amp; data protection</span></span>${svgIcon('chevron-right', 'ui-icon-sm')}
                </button>
                <button type="button" class="settings-row-btn" data-action="handle-logout">
                  <span class="settings-row-label">${svgIcon('logout', 'ui-icon-sm')}<span>Log out (${esc(currentUser || "Guest")})</span></span>${svgIcon('chevron-right', 'ui-icon-sm')}
                </button>
                <button type="button" class="settings-row-btn danger" data-action="handle-delete-account">
                  <span class="settings-row-label">${svgIcon('trash', 'ui-icon-sm')}<span>Delete account &amp; all data</span></span>${svgIcon('chevron-right', 'ui-icon-sm')}
                </button>
              </div>
            </section>
            <section class="settings-section" aria-label="Alarms and Notifications">
              <h3 class="settings-section-title">${svgIcon('bell', 'ui-icon-sm')} Alarms &amp; Notifications</h3>
              <div class="settings-action-stack">
                <button type="button" class="settings-row-btn" data-action="open-ringtone-from-settings">
                  <span class="settings-row-label">${svgIcon('bell', 'ui-icon-sm')}<span>Alarms &amp; notifications (ringtone &amp; vibration)</span></span>
                  ${svgIcon('chevron-right', 'ui-icon-sm')}
                </button>
              </div>
            </section>
          `;
        }

        function openSettingsModal(openerEl) {
          lastSettingsOpener = openerEl || document.activeElement;
          const modal = document.getElementById("settings-modal");
          if (!modal) return;
          renderSettingsModalContent();
          modal.classList.add("open");
          modal.style.display = "flex";
          modal.setAttribute("aria-hidden", "false");
          const openerBtn = document.getElementById("topbar-settings-btn");
          if (openerBtn) openerBtn.setAttribute("aria-expanded", "true");
          if (typeof syncBodyScrollLock === "function") syncBodyScrollLock();
          if (typeof history !== "undefined" && history.pushState && (!history.state || history.state.sheet !== "settings")) {
            try { history.pushState({ tab: activeTab, sheet: "settings" }, "", window.location.href); } catch (_) {}
          }
          const closeBtn = document.getElementById("settings-modal-close-btn");
          if (closeBtn) closeBtn.focus();
        }

        function closeSettingsModal(restoreFocus = true) {
          const modal = document.getElementById("settings-modal");
          if (!modal) return;
          modal.classList.remove("open");
          modal.style.display = "none";
          modal.setAttribute("aria-hidden", "true");
          const openerBtn = document.getElementById("topbar-settings-btn");
          if (openerBtn) openerBtn.setAttribute("aria-expanded", "false");
          if (typeof syncBodyScrollLock === "function") syncBodyScrollLock();
          if (restoreFocus && lastSettingsOpener && typeof lastSettingsOpener.focus === "function") {
            lastSettingsOpener.focus();
          }
        }

        let lastMessagesOpener = null;

        function renderMessagesHubContent() {
          const body = document.getElementById('messages-hub-body');
          if (!body) return;

          if (!currentUser) {
            body.innerHTML = `<div class="empty" style="padding:24px 8px;">Sign in to message your habit partners.</div>`;
            return;
          }

          if (!cachedFriends || cachedFriends.length === 0) {
            body.innerHTML = `
              <div style="text-align:center;padding:24px 12px;display:flex;flex-direction:column;align-items:center;gap:12px;">
                <div style="font-size:36px;">💬</div>
                <div style="font-size:15px;font-weight:800;color:var(--ink);">No conversations yet</div>
                <div style="font-size:13px;color:var(--muted);line-height:1.5;max-width:300px;">Add a friend first to exchange encouragement messages and habit snapshots.</div>
                <button type="button" class="btn btn-primary" data-action="open-find-friends-from-hub" style="min-height:44px;padding:0 20px;border-radius:var(--radius-xl);font-weight:800;">
                  👥 Find Friends
                </button>
              </div>
            `;
            return;
          }

          body.innerHTML = cachedFriends.map(f => {
            const initial = (f.username || 'U').charAt(0).toUpperCase();
            const avatar = renderAvatarHtml(f.photo, f.username, 'width:100%;height:100%;object-fit:cover;', initial);
            const streak = Number(f.highestStreak) || 0;
            return `
              <button type="button" class="messages-hub-item" data-action="open-chat-from-hub" data-username="${esc(f.username)}">
                <div class="messages-hub-avatar">${avatar}</div>
                <div class="messages-hub-meta">
                  <div class="messages-hub-name">${esc(f.fullName || f.username)}</div>
                  <div class="messages-hub-sub">${(() => {
                    const conv = cachedConversationsMap[(f.username || "").toLowerCase()];
                    if (conv && conv.lastMessage && conv.lastMessage.text) {
                      return esc(conv.lastMessage.deletedForEveryone ? "🚫 This message was deleted" : conv.lastMessage.text);
                    }
                    return `@${esc(f.username)} • 🔥 ${streak}d streak`;
                  })()}</div>
                </div>
                ${(() => {
                  const conv = cachedConversationsMap[(f.username || "").toLowerCase()];
                  const u = conv ? (Number(conv.unreadCount) || 0) : 0;
                  return u > 0 ? `<span class="messages-hub-unread" aria-label="${u} unread">${u}</span>` : `<span style="font-size:13px;font-weight:800;color:var(--ember);white-space:nowrap;">Chat ›</span>`;
                })()}
              </button>
            `;
          }).join('');
        }

        function openMessagesHub(openerEl) {
          lastMessagesOpener = openerEl || document.activeElement;
          const modal = document.getElementById("messages-hub-modal");
          if (!modal) return;
          renderMessagesHubContent();
          modal.classList.add("open");
          modal.style.display = "flex";
          modal.setAttribute("aria-hidden", "false");
          const openerBtn = document.getElementById("topbar-messages-btn");
          if (openerBtn) openerBtn.setAttribute("aria-expanded", "true");
          if (typeof syncBodyScrollLock === "function") syncBodyScrollLock();
          if (typeof history !== "undefined" && history.pushState && (!history.state || history.state.sheet !== "messages")) {
            try { history.pushState({ tab: activeTab, sheet: "messages" }, "", window.location.href); } catch (_) {}
          }
          const closeBtn = document.getElementById("messages-hub-close-btn");
          if (closeBtn) closeBtn.focus();
          if (currentUser) {
            refreshConversationsSummary().catch(() => {});
            if (!cachedFriends || cachedFriends.length === 0) {
              loadFriendsList().then(() => {
                if (modal.classList.contains("open")) renderMessagesHubContent();
              }).catch(() => {});
            }
          }
        }

        function closeMessagesHub(restoreFocus = true) {
          const modal = document.getElementById("messages-hub-modal");
          if (!modal) return;
          modal.classList.remove("open");
          modal.style.display = "none";
          modal.setAttribute("aria-hidden", "true");
          const openerBtn = document.getElementById("topbar-messages-btn");
          if (openerBtn) openerBtn.setAttribute("aria-expanded", "false");
          if (typeof syncBodyScrollLock === "function") syncBodyScrollLock();
          if (restoreFocus && lastMessagesOpener && typeof lastMessagesOpener.focus === "function") {
            lastMessagesOpener.focus();
          }
        }

        let lastDrawerOpener = null;
        let lastHelpOpener = null;

        function renderNavDrawerContent() {
          const body = document.getElementById("nav-drawer-body");
          if (!body) return;
          const displayName = (userProfile && userProfile.fullName) ? userProfile.fullName : (currentUser || "Guest");
          const handleText = currentUser ? "@" + currentUser : "Not signed in";
          const initial = (displayName || "U").charAt(0).toUpperCase();
          const avatarHtml = (userProfile && userProfile.photo)
            ? renderAvatarHtml(userProfile.photo, displayName, "width:100%;height:100%;object-fit:cover;", initial)
            : esc(initial);
          const planLabel = isPro() ? String(currentPlan || "PRO").toUpperCase() : "FREE";
          const pendingReqCount = (cachedFriendRequests && cachedFriendRequests.length) ? cachedFriendRequests.length : 0;
          const bellTodayStr = fmtDate(new Date());
          const activeAlarmsCount = habits.filter(h => h.reminderTime && isScheduledFor(h, bellTodayStr) && !isDone(bellTodayStr, h.id)).length
            + taskList(bellTodayStr).filter(t => t.reminderTime && !t.done).length;

          body.innerHTML = `
            <button type="button" class="nav-drawer-profile" data-action="drawer-nav" data-tab="account">
              <div class="nav-drawer-avatar">${avatarHtml}</div>
              <div class="nav-drawer-profile-meta">
                <div class="nav-drawer-profile-name" id="nav-drawer-title">${esc(displayName)}</div>
                <div class="nav-drawer-profile-sub">
                  <span>${esc(handleText)}</span>
                  <span class="nav-drawer-plan">${esc(planLabel)}</span>
                </div>
              </div>
              <span aria-hidden="true" style="color:var(--muted);font-size:16px;">›</span>
            </button>
            <nav class="nav-drawer-group" aria-label="Primary drawer links">
              <button type="button" class="nav-drawer-item ${activeTab === 'account' ? 'active' : ''}" data-action="drawer-nav" data-tab="account">
                <span class="nav-drawer-item-left">${svgIcon('user', 'ui-icon-sm')}<span>Profile</span></span>
                ${svgIcon('chevron-right', 'ui-icon-sm')}
              </button>
              <button type="button" class="nav-drawer-item ${activeTab === 'friends' ? 'active' : ''}" data-action="drawer-nav" data-tab="friends">
                <span class="nav-drawer-item-left">${svgIcon('friends', 'ui-icon-sm')}<span>Friends &amp; Requests</span></span>
                ${pendingReqCount > 0 ? `<span class="nav-drawer-badge">${pendingReqCount}</span>` : svgIcon('chevron-right', 'ui-icon-sm')}
              </button>
              <button type="button" class="nav-drawer-item" data-action="drawer-nav" data-tab="leaderboard">
                <span class="nav-drawer-item-left">${svgIcon('trophy', 'ui-icon-sm')}<span>Leaderboard</span></span>
                ${svgIcon('chevron-right', 'ui-icon-sm')}
              </button>
              <button type="button" class="nav-drawer-item ${activeTab === 'history' ? 'active' : ''}" data-action="drawer-nav" data-tab="history">
                <span class="nav-drawer-item-left">${svgIcon('history', 'ui-icon-sm')}<span>History</span></span>
                ${svgIcon('chevron-right', 'ui-icon-sm')}
              </button>
            </nav>
            <div class="nav-drawer-divider" role="separator"></div>
            <div class="nav-drawer-group">
              <button type="button" class="nav-drawer-item" data-action="drawer-open-alarms">
                <span class="nav-drawer-item-left">${svgIcon('bell', 'ui-icon-sm')}<span>Alarms &amp; Notifications</span></span>
                ${activeAlarmsCount > 0 ? `<span class="nav-drawer-badge">${activeAlarmsCount}</span>` : svgIcon('chevron-right', 'ui-icon-sm')}
              </button>
              <button type="button" class="nav-drawer-item" data-action="drawer-open-upcoming">
                <span class="nav-drawer-item-left">${svgIcon('sparkles', 'ui-icon-sm')}<span>Challenges, AI Coach &amp; Upgrade</span></span>
                ${svgIcon('chevron-right', 'ui-icon-sm')}
              </button>
            </div>
            <div class="nav-drawer-divider" role="separator"></div>
            <div class="nav-drawer-group">
              <button type="button" class="nav-drawer-item" data-action="drawer-open-help">
                <span class="nav-drawer-item-left">${svgIcon('help', 'ui-icon-sm')}<span>Help</span></span>
                ${svgIcon('chevron-right', 'ui-icon-sm')}
              </button>
              <a class="nav-drawer-item" href="privacy-policy.html" target="_blank" rel="noopener noreferrer">
                <span class="nav-drawer-item-left">${svgIcon('shield', 'ui-icon-sm')}<span>Privacy Policy</span></span>
                ${svgIcon('chevron-right', 'ui-icon-sm')}
              </a>
            </div>
            <div class="nav-drawer-footer">
              <button type="button" class="nav-drawer-item logout" data-action="drawer-logout">
                <span class="nav-drawer-item-left">${svgIcon('logout', 'ui-icon-sm')}<span>Log out</span></span>
                ${svgIcon('chevron-right', 'ui-icon-sm')}
              </button>
            </div>
          `;
        }

        function openNavDrawer(openerEl) {
          lastDrawerOpener = openerEl || document.getElementById("topbar-menu-btn") || document.activeElement;
          const drawer = document.getElementById("nav-drawer");
          if (!drawer) return;
          renderNavDrawerContent();
          drawer.classList.add("open");
          drawer.setAttribute("aria-hidden", "false");
          const menuBtn = document.getElementById("topbar-menu-btn");
          if (menuBtn) menuBtn.setAttribute("aria-expanded", "true");
          if (typeof document !== "undefined" && document.body && document.body.classList) {
            document.body.classList.add("drawer-open");
          }
          if (typeof syncBodyScrollLock === "function") syncBodyScrollLock();
          if (typeof history !== "undefined" && history.pushState && (!history.state || history.state.sheet !== "drawer")) {
            try { history.pushState({ tab: activeTab, sheet: "drawer" }, "", window.location.href); } catch (_) {}
          }
          const closeBtn = document.getElementById("nav-drawer-close-btn");
          if (closeBtn) closeBtn.focus();
        }

        function closeNavDrawer(restoreFocus = true) {
          const drawer = document.getElementById("nav-drawer");
          if (!drawer) return;
          drawer.classList.remove("open");
          drawer.setAttribute("aria-hidden", "true");
          const menuBtn = document.getElementById("topbar-menu-btn");
          if (menuBtn) menuBtn.setAttribute("aria-expanded", "false");
          if (typeof document !== "undefined" && document.body && document.body.classList) {
            document.body.classList.remove("drawer-open");
          }
          if (typeof syncBodyScrollLock === "function") syncBodyScrollLock();
          if (restoreFocus && lastDrawerOpener && typeof lastDrawerOpener.focus === "function") {
            lastDrawerOpener.focus();
          }
        }

        function openHelpModal(openerEl) {
          lastHelpOpener = openerEl || document.activeElement;
          const modal = document.getElementById("help-modal");
          if (!modal) return;
          modal.classList.add("open");
          modal.style.display = "flex";
          modal.setAttribute("aria-hidden", "false");
          if (typeof syncBodyScrollLock === "function") syncBodyScrollLock();
          const closeBtn = document.getElementById("help-modal-close-btn");
          if (closeBtn) closeBtn.focus();
        }

        function closeHelpModal(restoreFocus = true) {
          const modal = document.getElementById("help-modal");
          if (!modal) return;
          modal.classList.remove("open");
          modal.style.display = "none";
          modal.setAttribute("aria-hidden", "true");
          if (typeof syncBodyScrollLock === "function") syncBodyScrollLock();
          if (restoreFocus && lastHelpOpener && typeof lastHelpOpener.focus === "function") {
            lastHelpOpener.focus();
          }
        }

        // =============================================
        // DATE HELPERS
        // =============================================
        function pad(n) { return n.toString().padStart(2, '0'); }
        function fmtDate(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
        function cloneDate(d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate()); }
        function esc(s) {
          return (s || '').toString().replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&#39;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        }

        function safeAvatarSrc(url) {
          if (!url || typeof url !== 'string') return '';
          const trimmed = url.trim();
          if (/^https:\/\/[^\s"'<>\\]+$/i.test(trimmed)) return trimmed;
          if (/^data:image\/(?:jpe?g|png|webp|gif);base64,[A-Za-z0-9+/=\r\n]+$/i.test(trimmed)) return trimmed;
          return '';
        }

        function renderAvatarHtml(photoUrl, altText, extraStyle = '', fallbackChar = 'U') {
          const safeSrc = safeAvatarSrc(photoUrl);
          const safeAlt = esc(altText || 'Avatar');
          const styleAttr = extraStyle ? ` style="${extraStyle}"` : '';
          if (safeSrc) {
            return `<img src="${esc(safeSrc)}"${styleAttr} alt="${safeAlt}" />`;
          }
          return esc((fallbackChar || 'U').charAt(0).toUpperCase());
        }

        function getWeekDates(anchor) {
          const d = cloneDate(anchor);
          const dow = (d.getDay() + 6) % 7;
          const mon = new Date(d); mon.setDate(d.getDate() - dow);
          const arr = [];
          for (let i = 0; i < 7; i++) { const x = new Date(mon); x.setDate(mon.getDate() + i); arr.push(x); }
          return arr;
        }

        function getMonthDates(anchor) {
          const y = anchor.getFullYear(), m = anchor.getMonth();
          const days = new Date(y, m + 1, 0).getDate();
          const arr = [];
          for (let i = 1; i <= days; i++) arr.push(new Date(y, m, i));
          return arr;
        }

        // =============================================
        // DEFAULT HABITS
        // =============================================
        function defaultHabits() {
          return [];
        }

        // ============================================= 
        // SCHEDULING
        // =============================================
        function dayNameOf(dateStr) { const d = new Date(dateStr + 'T00:00:00'); return DAY_NAMES[(d.getDay() + 6) % 7]; }
        function isScheduledFor(habit, dateStr) { if (!habit.days || habit.days.length === 0) return true; return habit.days.includes(dayNameOf(dateStr)); }
        function scheduledHabits(dateStr) { return habits.filter(h => isScheduledFor(h, dateStr)); }

        function toggleHabitDay(habitId, day) {
          const h = habits.find(h => h.id === habitId);
          if (!h) return;
          let arr = (h.days && h.days.length) ? h.days.slice() : DAY_NAMES.slice();
          if (arr.includes(day)) arr = arr.filter(d => d !== day); else arr.push(day);
          h.days = (arr.length === 7) ? null : arr;
          saveHabits(); render();
        }

        function dayChips(h) {
          const active = (h.days && h.days.length) ? h.days : DAY_NAMES.slice();
          return DAY_NAMES.map(d => {
            const on = active.includes(d);
            return `<div class="day-chip ${on ? 'active' : ''}" role="checkbox" aria-checked="${on}" aria-label="${esc(d)}" data-action="toggle-habit-day" data-habit-id="${esc(h.id)}" data-date="${esc(d)}">${esc(d)}</div>`;
          }).join('');
        }

        // =============================================
        // COMPLETION LOGIC
        // =============================================
        function isDone(dateStr, habitId) { return !!(completions[dateStr] && completions[dateStr][habitId]); }

        async function toggle(dateStr, habitId) {
          const habit = habits.find(h => h.id === habitId);
          if (habit) { const status = getHabitStatus(dateStr, habit); if (status === 'missed' || status === 'not_scheduled') return; }
          if (!completions[dateStr]) completions[dateStr] = {};
          const prevVal = !!completions[dateStr][habitId];
          const newVal = !prevVal;
          const prevPct = getCombinedPct(dateStr);

          // Optimistic update
          completions[dateStr][habitId] = newVal;
          logHistory(dateStr, habitId, newVal ? 'completed' : null);
          const newPct = getCombinedPct(dateStr);
          const goalPct = weeklyMeta.goalPercent ?? 90;
          if (prevPct < goalPct && newPct >= goalPct) fireConfetti();
          render();

          // Background save & sync
          const syncResult = await saveCompletions();
          if (syncResult && syncResult.status && syncResult.status >= 400 && syncResult.status !== 401) {
            // Rollback if non-auth server error
            completions[dateStr][habitId] = prevVal;
            logHistory(dateStr, habitId, prevVal ? 'completed' : null);
            showToast('⚠️ Sync failed. Reverted completion state.');
            render();
          }
        }

        function dayPercent(dateStr) {
          const list = scheduledHabits(dateStr);
          if (!list.length) return 0;
          const done = list.filter(h => isDone(dateStr, h.id)).length;
          return Math.round((done / list.length) * 100);
        }

        function getCombinedPct(dateStr) {
          const todaysHabits = scheduledHabits(dateStr);
          const habitDone = todaysHabits.filter(h => isDone(dateStr, h.id)).length;
          const tList = taskList(dateStr);
          const taskDone = tList.filter(t => t.done).length;
          const total = todaysHabits.length + tList.length;
          const done = habitDone + taskDone;
          return total ? Math.round((done / total) * 100) : 0;
        }

        function getStreak(habit, todayStr) {
          let streak = 0;
          const completedToday = isDone(todayStr, habit.id);
          const offset = completedToday ? 0 : -1;
          let check = new Date(todayStr + 'T00:00:00');
          check.setDate(check.getDate() + offset);
          let lookbackLimit = 730; // Max 2 years lookback to prevent infinite loop on empty/corrupted schedules
          while (lookbackLimit-- > 0) {
            const ds = fmtDate(check);
            if (isScheduledFor(habit, ds)) { if (isDone(ds, habit.id)) streak++; else break; }
            check.setDate(check.getDate() - 1);
            if (streak > 365) break;
          }
          return streak;
        }

        function fireConfetti() {
          const canvas = document.getElementById('confetti-canvas');
          if (!canvas) return;
          const ctx = canvas.getContext('2d');
          canvas.width = window.innerWidth; canvas.height = window.innerHeight;
          const colors = ['#FF5A36', '#1FC2B0', '#FFC145', '#0EA5E9', '#E63960', '#FBF3EA'];
          let particles = [];
          for (let i = 0; i < 150; i++) {
            particles.push({ x: canvas.width / 2, y: canvas.height + 20, vx: (Math.random() - 0.5) * 15, vy: -Math.random() * 20 - 10, r: Math.random() * 6 + 4, color: colors[Math.floor(Math.random() * colors.length)], rotation: Math.random() * 360, rotSpeed: (Math.random() - 0.5) * 10 });
          }
          (function update() {
            ctx.clearRect(0, 0, canvas.width, canvas.height);
            let alive = false;
            particles.forEach(p => {
              p.x += p.vx; p.y += p.vy; p.vy += 0.5; p.vx *= 0.98; p.rotation += p.rotSpeed;
              if (p.y < canvas.height + 30 && p.x > -50 && p.x < canvas.width + 50) { alive = true; ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rotation * Math.PI / 180); ctx.fillStyle = p.color; ctx.fillRect(-p.r, -p.r, p.r * 2, p.r * 1.5); ctx.restore(); }
            });
            if (alive) requestAnimationFrame(update);
            else ctx.clearRect(0, 0, canvas.width, canvas.height);
          })();
        }

        function habitWeekPercent(habitId, dates) {
          const habit = habits.find(h => h.id === habitId);
          let done = 0, total = 0;
          dates.forEach(d => { const ds = fmtDate(d); if (!habit || isScheduledFor(habit, ds)) { total++; if (isDone(ds, habitId)) done++; } });
          return total ? Math.round((done / total) * 100) : 0;
        }

        // =============================================
        // HABIT STATUS
        // =============================================
        function nowTimeStr() { const d = new Date(); return pad(d.getHours()) + ':' + pad(d.getMinutes()); }

        function getHabitStatus(dateStr, habit) {
          if (!isScheduledFor(habit, dateStr)) return 'not_scheduled';
          if (isDone(dateStr, habit.id)) return 'completed';
          const todayStr = fmtDate(new Date());
          if (dateStr < todayStr) return 'missed';
          if (dateStr > todayStr) return 'available';
          if (!habit.reminderTime) return 'available';
          const [rh, rm] = habit.reminderTime.split(':').map(Number);
          const schedMin = rh * 60 + rm;
          const now = new Date();
          const curMin = now.getHours() * 60 + now.getMinutes();
          const diff = curMin - schedMin;
          if (diff > 30) return 'missed';
          if (diff < 0) return 'upcoming';
          return 'available';
        }

        // =============================================
        // ALARM & RINGTONE CUSTOMIZER ENGINE
        // =============================================
        const HT_AUDIO_DB_NAME = 'HabbitTrackerAudioDB';
        const HT_AUDIO_STORE_NAME = 'custom_ringtones';
        const STORAGE_RINGTONE_KEY = 'ht_ringtone_settings';
        const STORAGE_VIBRATION_KEY = 'ht_alarm_vibration';

        let currentRingtoneSettings = {
          type: 'preset', // 'preset' | 'custom'
          preset: 'ember', // 'ember', 'zen', 'cyber', 'energize', 'cascade'
          customMeta: null // { fileName, duration, startOffset }
        };
        let isAlarmVibrationEnabled = true;

        // Active Alarm & Audio Runtime State
        let activeAlarmAudio = null;
        let activeSynthCtx = null;
        let activeSynthInterval = null;
        let activeAlarmTimeout = null;
        let activeAlarmCountdownInterval = null;
        let activeAlarmVibrationInterval = null;
        let isPreviewActive = false;
        let previewCountdownTimer = null;
        let loadedCustomAudioBlob = null;
        let loadedCustomAudioUrl = null;
        let pendingUploadBlob = null;
        let pendingUploadMeta = null;

        // Initialize Settings from LocalStorage
        try {
          const savedRingtone = localStorage.getItem(STORAGE_RINGTONE_KEY);
          if (savedRingtone) {
            currentRingtoneSettings = JSON.parse(savedRingtone);
          }
          const savedVibe = localStorage.getItem(STORAGE_VIBRATION_KEY);
          if (savedVibe !== null) {
            isAlarmVibrationEnabled = savedVibe !== 'false';
          }
        } catch (e) {
          console.warn('Error reading ringtone settings', e);
        }

        // =============================================
        // INDEXEDDB AUDIO STORAGE HELPER
        // =============================================
        function openAudioDB() {
          return new Promise((resolve, reject) => {
            if (!('indexedDB' in window)) {
              reject(new Error('IndexedDB not supported'));
              return;
            }
            const req = indexedDB.open(HT_AUDIO_DB_NAME, 1);
            req.onupgradeneeded = (e) => {
              const db = e.target.result;
              if (!db.objectStoreNames.contains(HT_AUDIO_STORE_NAME)) {
                db.createObjectStore(HT_AUDIO_STORE_NAME, { keyPath: 'id' });
              }
            };
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
          });
        }

        async function idbSaveCustomAudio(blob, meta) {
          try {
            const db = await openAudioDB();
            return new Promise((resolve, reject) => {
              const tx = db.transaction(HT_AUDIO_STORE_NAME, 'readwrite');
              const store = tx.objectStore(HT_AUDIO_STORE_NAME);
              store.put({
                id: 'active_custom_ringtone',
                blob: blob,
                fileName: meta.fileName,
                duration: meta.duration,
                startOffset: meta.startOffset || 0,
                updatedAt: Date.now()
              });
              tx.oncomplete = () => resolve(true);
              tx.onerror = () => reject(tx.error);
            });
          } catch (e) {
            console.error('Failed to save audio to IndexedDB:', e);
            return false;
          }
        }

        async function idbLoadCustomAudio() {
          try {
            const db = await openAudioDB();
            return new Promise((resolve, reject) => {
              const tx = db.transaction(HT_AUDIO_STORE_NAME, 'readonly');
              const store = tx.objectStore(HT_AUDIO_STORE_NAME);
              const req = store.get('active_custom_ringtone');
              req.onsuccess = () => resolve(req.result || null);
              req.onerror = () => reject(req.error);
            });
          } catch (e) {
            console.warn('IndexedDB load audio error:', e);
            return null;
          }
        }

        async function idbDeleteCustomAudio() {
          try {
            const db = await openAudioDB();
            return new Promise((resolve, reject) => {
              const tx = db.transaction(HT_AUDIO_STORE_NAME, 'readwrite');
              const store = tx.objectStore(HT_AUDIO_STORE_NAME);
              store.delete('active_custom_ringtone');
              tx.oncomplete = () => resolve(true);
              tx.onerror = () => reject(tx.error);
            });
          } catch (e) {
            console.warn('IndexedDB delete audio error:', e);
            return false;
          }
        }

        // =============================================
        // 30-SECOND SYNTHESIZER PRESETS (WEB AUDIO API)
        // =============================================
        const PRESET_MELODIES = {
          ember: [
            { f: 523.25, d: 0.28 }, { f: 659.25, d: 0.28 }, { f: 783.99, d: 0.32 },
            { f: 880.00, d: 0.32 }, { f: 1046.50, d: 0.55 }, { f: 783.99, d: 0.4 }
          ],
          zen: [
            { f: 261.63, d: 1.2 }, { f: 392.00, d: 1.4 }, { f: 523.25, d: 1.6 }, { f: 659.25, d: 2.0 }
          ],
          cyber: [
            { f: 440.00, d: 0.16 }, { f: 554.37, d: 0.16 }, { f: 659.25, d: 0.18 },
            { f: 880.00, d: 0.22 }, { f: 1108.73, d: 0.32 }, { f: 880.00, d: 0.2 }
          ],
          energize: [
            { f: 587.33, d: 0.22 }, { f: 739.99, d: 0.22 }, { f: 880.00, d: 0.25 },
            { f: 987.77, d: 0.25 }, { f: 1174.66, d: 0.45 }, { f: 880.00, d: 0.3 }
          ],
          cascade: [
            { f: 392.00, d: 0.32 }, { f: 493.88, d: 0.32 }, { f: 587.33, d: 0.35 },
            { f: 659.25, d: 0.35 }, { f: 783.99, d: 0.65 }
          ]
        };

        function playSynthesizerPreset(presetName = 'ember', maxDurationSec = 30) {
          try {
            const Ctx = window.AudioContext || window.webkitAudioContext;
            if (!Ctx) return null;
            const ctx = new Ctx();
            activeSynthCtx = ctx;

            const notes = PRESET_MELODIES[presetName] || PRESET_MELODIES.ember;
            const totalLoopTime = notes.reduce((sum, n) => sum + n.d, 0) + (presetName === 'zen' ? 1.0 : 0.4);

            function scheduleLoop(startTime) {
              if (!activeSynthCtx || activeSynthCtx.state === 'closed') return;
              let t = startTime;
              notes.forEach(note => {
                try {
                  const osc = ctx.createOscillator();
                  const gain = ctx.createGain();
                  osc.type = presetName === 'zen' ? 'sine' : (presetName === 'cyber' ? 'sawtooth' : 'triangle');
                  osc.frequency.setValueAtTime(note.f, t);

                  gain.gain.setValueAtTime(0.001, t);
                  gain.gain.exponentialRampToValueAtTime(0.24, t + 0.04);
                  gain.gain.exponentialRampToValueAtTime(0.001, t + note.d);

                  osc.connect(gain);
                  gain.connect(ctx.destination);

                  osc.start(t);
                  osc.stop(t + note.d + 0.05);
                } catch (err) { }
                t += note.d;
              });
            }

            const startTime = ctx.currentTime + 0.05;
            const loops = Math.ceil(maxDurationSec / totalLoopTime) + 1;
            for (let i = 0; i < loops; i++) {
              scheduleLoop(startTime + (i * totalLoopTime));
            }

            return ctx;
          } catch (e) {
            console.warn('Synthesizer playback error:', e);
            return null;
          }
        }

        function stopSynthesizerPreset() {
          if (activeSynthCtx) {
            try {
              activeSynthCtx.close();
            } catch (e) { }
            activeSynthCtx = null;
          }
        }

        // =============================================
        // ACTIVE 30-SECOND ALARM CONTROLLER
        // =============================================
        function formatRingtoneTime(sec) {
          if (isNaN(sec) || sec < 0) return '00:00';
          const m = Math.floor(sec / 60);
          const s = Math.floor(sec % 60);
          return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
        }

        async function playAlarmSound(alarmTitle = 'Habit Reminder') {
          // 1. Clear any active alarm session first
          stopActiveAlarm();

          // 2. Show the Sticky Active Ringing Banner at top
          const banner = document.getElementById('active-ringing-alarm-banner');
          const bannerTitle = document.getElementById('active-alarm-title');
          const countdownText = document.getElementById('active-alarm-countdown-text');
          const progressBar = document.getElementById('active-alarm-progress-bar');

          if (banner) {
            if (bannerTitle) bannerTitle.textContent = alarmTitle;
            if (countdownText) countdownText.textContent = 'Auto-stopping in 30s...';
            if (progressBar) {
              progressBar.style.transition = 'none';
              progressBar.style.width = '100%';
              setTimeout(() => {
                if (progressBar) {
                  progressBar.style.transition = 'width 30s linear';
                  progressBar.style.width = '0%';
                }
              }, 50);
            }
            banner.style.display = 'block';
          }

          // 3. Vibration Controller (Repeating 30s pulse if enabled)
          if (isAlarmVibrationEnabled && 'vibrate' in navigator) {
            try {
              navigator.vibrate([450, 180, 450, 180, 700]);
              activeAlarmVibrationInterval = setInterval(() => {
                navigator.vibrate([450, 180, 450, 180, 700]);
              }, 2200);
            } catch (ve) {
              console.warn('Vibration failed', ve);
            }
          }

          // 4. Play Ringtone: Custom Audio or Preset Chime
          let isAudioHandled = false;
          if (currentRingtoneSettings.type === 'custom') {
            try {
              let blob = loadedCustomAudioBlob;
              if (!blob) {
                const rec = await idbLoadCustomAudio();
                if (rec && rec.blob) {
                  blob = rec.blob;
                  loadedCustomAudioBlob = blob;
                  loadedCustomAudioUrl = URL.createObjectURL(blob);
                }
              }

              if (blob) {
                if (!loadedCustomAudioUrl) {
                  loadedCustomAudioUrl = URL.createObjectURL(blob);
                }
                const audio = new Audio(loadedCustomAudioUrl);
                activeAlarmAudio = audio;

                const startOffset = (currentRingtoneSettings.customMeta && currentRingtoneSettings.customMeta.startOffset) || 0;
                const seekToOffset = () => {
                  try { audio.currentTime = startOffset; } catch (e) { }
                };
                if (audio.readyState >= 1) {
                  seekToOffset();
                } else {
                  audio.addEventListener('loadedmetadata', seekToOffset, { once: true });
                }

                // Handle loop or cut within 30s window and update live waveform playhead
                audio.ontimeupdate = () => {
                  const playhead = document.getElementById('waveform-playhead-line');
                  const safeDuration = Math.max(1, (currentRingtoneSettings.customMeta && currentRingtoneSettings.customMeta.duration) || 30);
                  if (playhead) {
                    const pct = Math.min(100, Math.max(0, (audio.currentTime / safeDuration) * 100));
                    playhead.style.left = `${pct}%`;
                    playhead.style.display = 'block';
                  }
                  if (audio.currentTime >= startOffset + 30) {
                    audio.currentTime = startOffset;
                  }
                };

                const playPromise = audio.play();
                if (playPromise !== undefined) {
                  playPromise.catch(err => {
                    console.warn('Custom audio playback blocked, falling back to preset chime:', err);
                    playSynthesizerPreset(currentRingtoneSettings.preset || 'ember', 30);
                  });
                }
                isAudioHandled = true;
              }
            } catch (err) {
              console.warn('Custom audio load error, fallback to synth:', err);
            }
          }

          if (!isAudioHandled) {
            playSynthesizerPreset(currentRingtoneSettings.preset || 'ember', 30);
          }

          // 5. 30-Second Countdown & Auto-Stop Timeout
          let secondsLeft = 30;
          activeAlarmCountdownInterval = setInterval(() => {
            secondsLeft--;
            if (countdownText) {
              countdownText.textContent = `Auto-stopping in ${secondsLeft}s...`;
            }
            if (secondsLeft <= 0) {
              stopActiveAlarm();
            }
          }, 1000);

          activeAlarmTimeout = setTimeout(() => {
            stopActiveAlarm();
          }, 30000);
        }

        function stopActiveAlarm() {
          // Stop audio
          if (activeAlarmAudio) {
            try {
              activeAlarmAudio.pause();
              activeAlarmAudio.currentTime = 0;
            } catch (e) { }
            activeAlarmAudio = null;
          }
          stopSynthesizerPreset();

          // Stop vibration
          if (activeAlarmVibrationInterval) {
            clearInterval(activeAlarmVibrationInterval);
            activeAlarmVibrationInterval = null;
          }
          if ('vibrate' in navigator) {
            try { navigator.vibrate(0); } catch (e) { }
          }

          // Clear timers
          if (activeAlarmCountdownInterval) {
            clearInterval(activeAlarmCountdownInterval);
            activeAlarmCountdownInterval = null;
          }
          if (activeAlarmTimeout) {
            clearTimeout(activeAlarmTimeout);
            activeAlarmTimeout = null;
          }

          // Hide banner
          const banner = document.getElementById('active-ringing-alarm-banner');
          if (banner) banner.style.display = 'none';

          const playhead = document.getElementById('waveform-playhead-line');
          if (playhead) playhead.style.display = 'none';

          // Reset preview button in modal if active
          resetPreviewButtonUI();
        }

        function showAlarmBanner(name) {
          playAlarmSound(name);
        }

        function showToast(message, duration = 5000) {
          const el = document.createElement('div');
          el.className = 'alarm-toast';
          el.setAttribute('role', 'alert');
          el.setAttribute('aria-live', 'assertive');
          el.textContent = message;
          document.body.appendChild(el);
          setTimeout(() => {
            el.style.opacity = '0';
            el.style.transition = 'opacity .3s ease';
            setTimeout(() => el.remove(), 350);
          }, duration);
        }

        // =============================================
        // ALARM MODAL & INSTAGRAM-STYLE CONTROLS
        // =============================================
        async function handleBellClick() {
          // 1. Prime AudioContext on user touch/click gesture
          try {
            const Ctx = window.AudioContext || window.webkitAudioContext;
            if (Ctx) {
              const dummyCtx = new Ctx();
              dummyCtx.resume();
            }
          } catch (e) { }

          // 2. Open Ringtone & Alarm Settings Modal
          await openRingtoneSettingsModal();
        }

        async function openRingtoneSettingsModal() {
          const modal = document.getElementById('ringtone-settings-modal');
          if (!modal) return;

          // Open modal immediately so user sees instant response
          modal.classList.add('active');
          modal.setAttribute('aria-hidden', 'false');

          try {
            // Populate Today's Alarms Overview
            const todayStr = fmtDate(new Date());
            const activeHabitAlarms = habits.filter(h => h.reminderTime && isScheduledFor(h, todayStr) && !isDone(todayStr, h.id));
            const activeTaskAlarms = taskList(todayStr).filter(t => t.reminderTime && !t.done);
            const totalActive = activeHabitAlarms.length + activeTaskAlarms.length;

            const notifTitle = document.getElementById('modal-notif-status-title');
            const notifDesc = document.getElementById('modal-notif-status-desc');
            const reqNotifBtn = document.getElementById('modal-req-notif-btn');

            if (notifTitle && notifDesc) {
              if (totalActive > 0) {
                const alarmSchedule = [...activeHabitAlarms, ...activeTaskAlarms]
                  .map(x => `${x.name} at ${formatLogTime(x.reminderTime)}`)
                  .join(', ');
                notifTitle.textContent = `🔔 ${totalActive} Alarm${totalActive === 1 ? '' : 's'} Scheduled Today`;
                notifDesc.textContent = alarmSchedule;
              } else {
                notifTitle.textContent = '🔔 No Alarms Left for Today';
                notifDesc.textContent = 'Set reminder time on any habit or task card using ⏰ icon.';
              }
            }

            if (reqNotifBtn) {
              if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
                reqNotifBtn.style.display = 'block';
              } else {
                reqNotifBtn.style.display = 'none';
              }
            }

            // Restore Vibration Switch
            const vibeToggle = document.getElementById('alarm-vibration-toggle');
            if (vibeToggle) vibeToggle.checked = isAlarmVibrationEnabled;

            // Restore Current Ringtone Selection (Preset or Custom)
            syncRingtoneModalUI();

            // If custom ringtone is saved, load its metadata & waveform
            if (currentRingtoneSettings.type === 'custom') {
              if (!loadedCustomAudioBlob) {
                try {
                  const rec = await idbLoadCustomAudio();
                  if (rec && rec.blob) {
                    loadedCustomAudioBlob = rec.blob;
                    loadedCustomAudioUrl = URL.createObjectURL(rec.blob);
                    if (!currentRingtoneSettings.customMeta) {
                      currentRingtoneSettings.customMeta = {
                        fileName: rec.fileName || 'Custom Ringtone.mp3',
                        duration: rec.duration || 30,
                        startOffset: rec.startOffset || 0
                      };
                    }
                  }
                } catch (e) { }
              }
              if (currentRingtoneSettings.customMeta) {
                const meta = currentRingtoneSettings.customMeta;
                renderInstaWaveform(meta.duration || 30, meta.startOffset || 0, meta.fileName || 'Custom Ringtone.mp3');
              }
            }
          } catch (err) {
            console.error('Error in openRingtoneSettingsModal:', err);
          }
        }

        function closeRingtoneSettingsModal() {
          stopActiveAlarm();
          const modal = document.getElementById('ringtone-settings-modal');
          if (modal) {
            modal.classList.remove('active');
            modal.setAttribute('aria-hidden', 'true');
          }
        }

        function syncRingtoneModalUI() {
          // Deselect all presets
          document.querySelectorAll('.ringtone-preset-card').forEach(card => card.classList.remove('selected'));

          const badge = document.getElementById('current-ringtone-badge');
          const instaSelector = document.getElementById('insta-audio-selector');

          if (currentRingtoneSettings.type === 'custom' && currentRingtoneSettings.customMeta) {
            if (badge) badge.textContent = `Custom: ${currentRingtoneSettings.customMeta.fileName || 'My Audio'}`;
            if (instaSelector) instaSelector.style.display = 'block';
          } else {
            const pName = currentRingtoneSettings.preset || 'ember';
            const card = document.getElementById(`preset-card-${pName}`);
            if (card) card.classList.add('selected');
            if (badge) badge.textContent = `Preset: ${pName.charAt(0).toUpperCase() + pName.slice(1)}`;
            if (instaSelector) instaSelector.style.display = 'none';
          }
        }

        function selectRingtonePreset(presetName) {
          stopActiveAlarm();
          currentRingtoneSettings.type = 'preset';
          currentRingtoneSettings.preset = presetName;
          syncRingtoneModalUI();
        }

        function previewPresetInline(presetName) {
          stopActiveAlarm();
          playSynthesizerPreset(presetName, 4); // Quick 4-second audition
        }

        // =============================================
        // INSTAGRAM STORY 30S AUDIO TRIMMER & UPLOADER
        // =============================================
        function handleCustomAudioFileSelected(event) {
          const file = event.target.files && event.target.files[0];
          if (!file) return;

          // Check if audio file
          if (!file.type.startsWith('audio/') && !file.name.match(/\.(mp3|wav|ogg|m4a|aac|flac|webm)$/i)) {
            showToast('⚠️ Please select a valid audio file (MP3, WAV, AAC, M4A, etc.)');
            return;
          }

          const fileUrl = URL.createObjectURL(file);
          const tempAudio = new Audio(fileUrl);

          showToast('⏳ Reading audio track duration...');

          const onMetaLoaded = () => {
            let duration = tempAudio.duration;
            if (!duration || !isFinite(duration) || isNaN(duration)) {
              duration = (tempAudio.seekable && tempAudio.seekable.length > 0) ? tempAudio.seekable.end(tempAudio.seekable.length - 1) : 180;
            }
            duration = Math.max(1, duration);

            pendingUploadBlob = file;
            pendingUploadMeta = {
              fileName: file.name,
              duration: duration,
              startOffset: 0
            };

            currentRingtoneSettings.type = 'custom';
            currentRingtoneSettings.customMeta = pendingUploadMeta;
            loadedCustomAudioBlob = file;
            loadedCustomAudioUrl = fileUrl;

            syncRingtoneModalUI();
            renderInstaWaveform(duration, 0, file.name);
            showToast(`🎵 Loaded "${file.name}" (${formatRingtoneTime(duration)} total). Slide to pick 30s!`, 4000);
          };

          tempAudio.addEventListener('loadedmetadata', onMetaLoaded, { once: true });
          tempAudio.addEventListener('canplaythrough', () => {
            if (!pendingUploadMeta) onMetaLoaded();
          }, { once: true });

          tempAudio.addEventListener('error', () => {
            showToast('❌ Failed to parse audio format. Please try another audio file.');
          });
        }

        function setupInstaWaveformDragging() {
          const container = document.getElementById('insta-waveform-container');
          if (!container || container.dataset.dragBound) return;
          container.dataset.dragBound = 'true';

          function seekFromClientX(clientX) {
            const rect = container.getBoundingClientRect();
            if (rect.width <= 0) return;
            const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
            const duration = (currentRingtoneSettings.customMeta && currentRingtoneSettings.customMeta.duration) || 30;
            const maxOffset = Math.max(0, duration - 30);
            const newOffset = Math.round(ratio * maxOffset * 2) / 2;
            const slider = document.getElementById('insta-range-slider');
            if (slider) slider.value = newOffset;
            onInstaSliderInput(newOffset);
          }

          let isDragging = false;
          container.addEventListener('mousedown', (e) => {
            isDragging = true;
            seekFromClientX(e.clientX);
          });
          window.addEventListener('mousemove', (e) => {
            if (isDragging) seekFromClientX(e.clientX);
          });
          window.addEventListener('mouseup', () => {
            isDragging = false;
          });

          container.addEventListener('touchstart', (e) => {
            if (e.touches.length === 1) seekFromClientX(e.touches[0].clientX);
          }, { passive: true });
          container.addEventListener('touchmove', (e) => {
            if (e.touches.length === 1) seekFromClientX(e.touches[0].clientX);
          }, { passive: true });
        }

        function renderInstaWaveform(duration, startOffset = 0, fileName = 'Audio Track') {
          const instaContainer = document.getElementById('insta-audio-selector');
          const fileNameEl = document.getElementById('custom-audio-filename');
          const durationTagEl = document.getElementById('custom-audio-duration-tag');
          const slider = document.getElementById('insta-range-slider');
          const timeRangeEl = document.getElementById('insta-window-time-range');
          const highlightWindow = document.getElementById('waveform-highlight-window');
          const barsContainer = document.getElementById('insta-waveform-bars');
          const startLabel = document.getElementById('insta-slider-start-label');
          const endLabel = document.getElementById('insta-slider-end-label');

          if (!instaContainer) return;
          instaContainer.style.display = 'block';

          if (fileNameEl) fileNameEl.textContent = fileName;
          if (durationTagEl) durationTagEl.textContent = `Total: ${formatRingtoneTime(duration)}`;

          // Generate simulated audio waveform bars
          if (barsContainer && barsContainer.children.length === 0) {
            barsContainer.innerHTML = '';
            for (let i = 0; i < 48; i++) {
              const bar = document.createElement('div');
              bar.className = 'insta-waveform-bar';
              // Organic wave curve height
              const h = Math.round(18 + Math.sin(i * 0.45) * 16 + Math.cos(i * 0.9) * 14 + (Math.random() * 12));
              bar.style.height = `${Math.min(62, Math.max(10, h))}px`;
              barsContainer.appendChild(bar);
            }
          }

          // Slider & 30s selection window math (Instagram-Story style)
          const maxSliderValue = Math.max(0, Math.floor(duration - 30));
          if (slider) {
            slider.min = 0;
            slider.max = maxSliderValue;
            slider.step = 0.5;
            slider.value = Math.min(startOffset, maxSliderValue);
          }

          if (startLabel) startLabel.textContent = '00:00';
          if (endLabel) endLabel.textContent = formatRingtoneTime(duration);

          updateInstaWindowPosition(startOffset, duration);
          setupInstaWaveformDragging();
        }

        function onInstaSliderInput(val) {
          const offset = parseFloat(val) || 0;
          if (currentRingtoneSettings.customMeta) {
            currentRingtoneSettings.customMeta.startOffset = offset;
            if (pendingUploadMeta) pendingUploadMeta.startOffset = offset;
          }
          const duration = (currentRingtoneSettings.customMeta && currentRingtoneSettings.customMeta.duration) || 30;
          updateInstaWindowPosition(offset, duration);

          // Live audio scrubbing: If currently previewing, jump to offset immediately
          if (activeAlarmAudio && !activeAlarmAudio.paused) {
            try {
              activeAlarmAudio.currentTime = offset;
            } catch (e) { }
          }
        }

        function updateInstaWindowPosition(startOffset, totalDuration) {
          const highlightWindow = document.getElementById('waveform-highlight-window');
          const timeRangeEl = document.getElementById('insta-window-time-range');

          const safeDuration = Math.max(1, totalDuration);
          const windowWidthPct = safeDuration > 30 ? (30 / safeDuration) * 100 : 100;
          const leftOffsetPct = safeDuration > 30 ? (startOffset / safeDuration) * 100 : 0;

          if (highlightWindow) {
            highlightWindow.style.width = `${Math.min(100, Math.max(6, windowWidthPct))}%`;
            highlightWindow.style.left = `${Math.min(100 - windowWidthPct, Math.max(0, leftOffsetPct))}%`;
          }

          if (timeRangeEl) {
            const endSec = Math.min(safeDuration, startOffset + 30);
            timeRangeEl.textContent = `${formatRingtoneTime(startOffset)} - ${formatRingtoneTime(endSec)} (30s Ringtone)`;
          }
        }

        async function removeCustomRingtone() {
          stopActiveAlarm();
          await idbDeleteCustomAudio();
          loadedCustomAudioBlob = null;
          loadedCustomAudioUrl = null;
          pendingUploadBlob = null;
          pendingUploadMeta = null;

          currentRingtoneSettings.type = 'preset';
          currentRingtoneSettings.preset = 'ember';
          currentRingtoneSettings.customMeta = null;

          localStorage.setItem(STORAGE_RINGTONE_KEY, JSON.stringify(currentRingtoneSettings));
          syncRingtoneModalUI();
          showToast('🗑️ Custom ringtone removed. Reverted to Ember Dawn chime.');
        }

        function handleVibrationToggleChange(checked) {
          isAlarmVibrationEnabled = checked;
          localStorage.setItem(STORAGE_VIBRATION_KEY, checked ? 'true' : 'false');
          if (checked) {
            testVibration();
          }
        }

        function testVibration() {
          if ('vibrate' in navigator) {
            try {
              navigator.vibrate([250, 120, 350, 120, 500]);
              showToast('📳 Device vibration pulse tested!');
            } catch (e) {
              showToast('⚠️ Vibration not supported on this device/browser.');
            }
          } else {
            showToast('⚠️ Vibration API not supported on this device.');
          }
        }

        // =============================================
        // PREVIEW 30-SECOND BUTTON
        // =============================================
        function toggleRingtonePreview() {
          if (isPreviewActive) {
            stopActiveAlarm();
            return;
          }

          isPreviewActive = true;
          const previewBtn = document.getElementById('modal-preview-btn');
          const previewIcon = document.getElementById('modal-preview-icon');
          const previewText = document.getElementById('modal-preview-text');

          if (previewBtn) {
            previewBtn.style.background = 'rgba(255, 90, 54, 0.25)';
            previewBtn.style.borderColor = 'var(--ember)';
          }
          if (previewIcon) previewIcon.textContent = '⏹';
          if (previewText) previewText.textContent = 'Stop (30s)';

          playAlarmSound('🎵 Ringtone Preview (30s)');

          let remaining = 30;
          previewCountdownTimer = setInterval(() => {
            remaining--;
            if (previewText) previewText.textContent = `Stop (${remaining}s)`;
            if (remaining <= 0) {
              resetPreviewButtonUI();
            }
          }, 1000);
        }

        function resetPreviewButtonUI() {
          isPreviewActive = false;
          if (previewCountdownTimer) {
            clearInterval(previewCountdownTimer);
            previewCountdownTimer = null;
          }
          const previewBtn = document.getElementById('modal-preview-btn');
          const previewIcon = document.getElementById('modal-preview-icon');
          const previewText = document.getElementById('modal-preview-text');

          if (previewBtn) {
            previewBtn.style.background = 'rgba(255, 255, 255, 0.08)';
            previewBtn.style.borderColor = 'rgba(255, 255, 255, 0.14)';
          }
          if (previewIcon) previewIcon.textContent = '▶';
          if (previewText) previewText.textContent = 'Preview 30s Alarm';
        }

        async function saveRingtoneSettings() {
          // If a custom audio file was selected, persist to IndexedDB
          if (pendingUploadBlob && pendingUploadMeta) {
            await idbSaveCustomAudio(pendingUploadBlob, pendingUploadMeta);
            loadedCustomAudioBlob = pendingUploadBlob;
            pendingUploadBlob = null;
            pendingUploadMeta = null;
          }

          localStorage.setItem(STORAGE_RINGTONE_KEY, JSON.stringify(currentRingtoneSettings));
          localStorage.setItem(STORAGE_VIBRATION_KEY, isAlarmVibrationEnabled ? 'true' : 'false');

          stopActiveAlarm();
          closeRingtoneSettingsModal();

          const label = currentRingtoneSettings.type === 'custom'
            ? `Custom song (${currentRingtoneSettings.customMeta ? currentRingtoneSettings.customMeta.fileName : 'Audio'})`
            : `${currentRingtoneSettings.preset.toUpperCase()} chime`;
          showToast(`✅ Saved! Alarm will ring with ${label} for 30s ${isAlarmVibrationEnabled ? 'with vibration' : ''}.`);
          render();
        }

        async function requestNotifPermission() {
          if (typeof Notification === 'undefined') {
            showToast('⚠️ Notifications are not supported in this browser environment.');
            notifPermission = 'unsupported';
            render();
            return;
          }
          if (Notification.permission === 'denied') {
            showToast('⚠️ Notifications are blocked in your browser site settings. Click the lock/settings icon in your address bar to allow them.', 5000);
            notifPermission = 'denied';
            render();
            return;
          }
          try {
            let perm = Notification.permission;
            if (Notification.requestPermission) {
              const res = Notification.requestPermission((p) => {
                if (p) {
                  notifPermission = p;
                  render();
                }
              });
              if (res && typeof res.then === 'function') {
                perm = await res;
              } else {
                perm = Notification.permission;
              }
            }
            notifPermission = perm || Notification.permission;
            if (notifPermission === 'granted') {
              showToast('🔔 Push Notifications enabled successfully!');
              try {
                new Notification('HabbitTracker', {
                  body: '🎉 Habit reminders are now enabled!',
                  icon: 'icon-192.png'
                });
              } catch (_) {}
              const reqBtn = document.getElementById('modal-req-notif-btn');
              if (reqBtn) reqBtn.style.display = 'none';
            } else if (notifPermission === 'denied') {
              showToast('⚠️ Notification permission was denied.');
            }
          } catch (e) {
            console.warn('Error requesting notifications:', e);
            showToast('⚠️ Could not request notification permission.');
          } finally {
            render();
          }
        }

        async function requestModalNotificationPerm() {
          return requestNotifPermission();
        }

        function dismissNotifBanner() {
          try { sessionStorage.setItem('dismiss_notif_banner', 'true'); } catch (_) {}
          const banner = document.getElementById('reminder-notif-banner');
          if (banner) banner.style.display = 'none';
        }

        function logHistory(dateStr, habitId, status) {
          if (!habitHistory[habitId]) habitHistory[habitId] = [];
          habitHistory[habitId] = habitHistory[habitId].filter(e => e.date !== dateStr);
          if (status) {
            const now = new Date();
            habitHistory[habitId].push({
              date: dateStr,
              time: now.toISOString(),
              realTimeStr: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true }),
              status
            });
          }
          saveHabitHistory();
        }

        function formatLogTime(timeStr) {
          if (!timeStr) return '';
          if (/\b(AM|PM)\b/i.test(timeStr)) return timeStr;
          try {
            const d = new Date(timeStr);
            if (!isNaN(d.getTime())) {
              return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true });
            }
          } catch (_) {}
          if (/^\d{1,2}:\d{2}/.test(timeStr)) {
            const parts = timeStr.split(':');
            let h = parseInt(parts[0], 10);
            const m = parts[1].slice(0, 2);
            const ampm = h >= 12 ? 'PM' : 'AM';
            h = h % 12 || 12;
            return `${pad(h)}:${m} ${ampm}`;
          }
          return timeStr;
        }

        function backfillMissedHistory() {
          const todayStr = fmtDate(new Date()); let changed = false;
          habits.forEach(h => {
            if (!h.reminderTime) return;
            for (let i = 1; i <= 60; i++) {
              const d = new Date(); d.setDate(d.getDate() - i);
              const ds = fmtDate(d);
              if (ds >= todayStr || !isScheduledFor(h, ds) || isDone(ds, h.id)) continue;
              const exists = (habitHistory[h.id] || []).some(e => e.date === ds);
              if (!exists) { if (!habitHistory[h.id]) habitHistory[h.id] = []; habitHistory[h.id].push({ date: ds, time: ds + 'T23:59:00.000Z', status: 'missed' }); changed = true; }
            }
          });
          if (changed) saveHabitHistory();
        }

        function allTimeStats(habitId) {
          const habit = habits.find(h => h.id === habitId);
          if (!habit) return { done: 0, total: 0, pct: 0, entries: [] };

          if (!Array.isArray(habitHistory[habitId])) habitHistory[habitId] = [];
          let hist = habitHistory[habitId];

          // 1. Auto-sync completions from completions[ds][habitId] so past completions are never lost
          let changed = false;
          Object.keys(completions).forEach(ds => {
            if (completions[ds] && completions[ds][habitId]) {
              const idx = hist.findIndex(e => e.date === ds);
              if (idx === -1) {
                const now = new Date();
                hist.push({
                  date: ds,
                  time: now.toISOString(),
                  realTimeStr: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true }),
                  status: 'completed'
                });
                changed = true;
              } else if (hist[idx].status !== 'completed') {
                hist[idx].status = 'completed';
                changed = true;
              }
            }
          });

          // 2. Ensure past 7 days (1 full week) are always present in history for this habit
          const todayObj = new Date();
          const todayStr = fmtDate(todayObj);
          for (let i = 0; i < 7; i++) {
            const d = new Date();
            d.setDate(todayObj.getDate() - i);
            const ds = fmtDate(d);
            if (isScheduledFor(habit, ds)) {
              const done = isDone(ds, habit.id);
              const idx = hist.findIndex(e => e.date === ds);
              if (idx === -1) {
                if (done) {
                  const now = new Date();
                  hist.push({
                    date: ds,
                    time: now.toISOString(),
                    realTimeStr: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true }),
                    status: 'completed'
                  });
                  changed = true;
                } else if (ds < todayStr) {
                  hist.push({
                    date: ds,
                    time: ds + 'T23:59:00.000Z',
                    realTimeStr: 'Missed',
                    status: 'missed'
                  });
                  changed = true;
                }
              } else if (done && hist[idx].status !== 'completed') {
                hist[idx].status = 'completed';
                changed = true;
              }
            }
          }

          if (changed) saveHabitHistory();

          // Sort descending by date and time (newest first)
          const sortedEntries = hist.slice().sort((a, b) => {
            if (a.date !== b.date) return a.date < b.date ? 1 : -1;
            const timeA = a.time || '';
            const timeB = b.time || '';
            return timeA < timeB ? 1 : (timeA > timeB ? -1 : 0);
          });

          const done = sortedEntries.filter(e => e.status === 'completed').length;
          const total = sortedEntries.length;
          return { done, total, pct: total ? Math.round((done / total) * 100) : 0, entries: sortedEntries };
        }

        function checkAlarms() {
          const todayStr = fmtDate(new Date()), nowStr = nowTimeStr();
          let anyFired = false;
          habits.forEach(h => {
            if (!h.reminderTime || !isScheduledFor(h, todayStr) || isDone(todayStr, h.id)) return;
            const ringKey = todayStr + '|' + h.id + '|ring';
            if (nowStr >= h.reminderTime && !firedAlarms.has(ringKey)) {
              firedAlarms.add(ringKey); anyFired = true;
              playAlarmSound('Habit: ' + h.name);
              if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
                try { new Notification('🔔 Habit Reminder', { body: h.name + ' — Time\'s up!', icon: 'icon-192.png' }); } catch (e) { }
              }
            }
            const status = getHabitStatus(todayStr, h);
            const missKey = todayStr + '|' + h.id + '|missedlog';
            if (status === 'missed' && !firedAlarms.has(missKey)) {
              firedAlarms.add(missKey);
              const exists = (habitHistory[h.id] || []).some(e => e.date === todayStr);
              if (!exists) { if (!habitHistory[h.id]) habitHistory[h.id] = []; habitHistory[h.id].push({ date: todayStr, time: new Date().toISOString(), status: 'missed' }); saveHabitHistory(); }
              anyFired = true;
            }
          });

          // Check Today's Tasks
          const todayTasks = taskList(todayStr);
          todayTasks.forEach(t => {
            if (!t.reminderTime || t.done) return;
            const taskRingKey = todayStr + '|task|' + t.id + '|ring';
            if (nowStr >= t.reminderTime && !firedAlarms.has(taskRingKey)) {
              firedAlarms.add(taskRingKey); anyFired = true;
              playAlarmSound('Task: ' + t.name);
              if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
                try { new Notification('🔔 Task Reminder', { body: t.name + ' — Time\'s up!', icon: 'icon-192.png' }); } catch (e) { }
              }
            }
          });

          if (anyFired) render();
        }

        // =============================================
        // EXPORT / IMPORT
        // =============================================
        function exportData() {
          const data = {
            version: '2.0',
            app: 'HabbitTracker',
            username: currentUser || 'local_user',
            exportedAt: new Date().toISOString(),
            habits,
            completions,
            dailyTasks,
            weeklyMeta,
            habitHistory,
            activeChallenges
          };
          saveDailySnapshot();
          const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = 'HabbitTracker-Backup-' + fmtDate(new Date()) + '.json';
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          URL.revokeObjectURL(url);
          showToast('📥 Backup JSON downloaded successfully!', 3500);
        }

        function importData() {
          if (!confirm('Importing a backup will replace your current habits and completions on this device. Do you want to proceed?')) return;
          const input = document.createElement('input');
          input.type = 'file';
          input.accept = '.json,application/json';
          input.onchange = e => {
            const file = e.target.files[0];
            if (!file) return;
            const reader = new FileReader();
            reader.onload = ev => {
              try {
                const stripUnsafeKeys = (obj) => {
                  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return {};
                  const out = {};
                  for (const k of Object.keys(obj)) {
                    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
                    out[k] = obj[k];
                  }
                  return out;
                };
                const stripControlText = (val, maxLen = 100) => String(val || '')
                  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u202A-\u202E\u2066-\u2069]/g, '')
                  .slice(0, maxLen);

                const data = JSON.parse(ev.target.result);
                if (!data || typeof data !== 'object' || !Array.isArray(data.habits)) {
                  throw new Error('Backup JSON must include a valid habits array.');
                }
                // Sanitize and construct clean habit objects (no raw object spread or unsafe IDs)
                habits = data.habits.slice(0, 500).filter(h => h && typeof h === 'object').map(h => {
                  const safeId = (typeof h.id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(h.id))
                    ? h.id
                    : 'h_' + Date.now() + '_' + Math.random().toString(36).substring(2, 7);
                  const cleanDays = Array.isArray(h.days)
                    ? h.days.filter(d => typeof d === 'string').map(d => stripControlText(d, 16)).slice(0, 14)
                    : null;
                  const cleanTime = (typeof h.reminderTime === 'string' && /^\d{2}:\d{2}$/.test(h.reminderTime))
                    ? h.reminderTime
                    : null;
                  return {
                    id: safeId,
                    name: typeof h.name === 'string' ? (stripControlText(h.name, 100) || 'Untitled Habit') : 'Untitled Habit',
                    reminderTime: cleanTime,
                    days: cleanDays && cleanDays.length ? cleanDays : null
                  };
                });
                if (data.completions && typeof data.completions === 'object' && !Array.isArray(data.completions)) {
                  const cleanComp = {};
                  for (const ds of Object.keys(stripUnsafeKeys(data.completions))) {
                    if (/^\d{4}-\d{2}-\d{2}$/.test(ds)) {
                      const dayMap = stripUnsafeKeys(data.completions[ds]);
                      cleanComp[ds] = {};
                      for (const hid of Object.keys(dayMap)) {
                        cleanComp[ds][hid] = Boolean(dayMap[hid]);
                      }
                    }
                  }
                  completions = cleanComp;
                }
                if (data.dailyTasks && typeof data.dailyTasks === 'object' && !Array.isArray(data.dailyTasks)) {
                  const sanitizedDailyTasks = {};
                  Object.keys(stripUnsafeKeys(data.dailyTasks)).forEach(dateKey => {
                    const list = data.dailyTasks[dateKey];
                    if (typeof dateKey === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateKey) && Array.isArray(list)) {
                      sanitizedDailyTasks[dateKey] = list
                        .slice(0, 100)
                        .filter(t => t && typeof t === 'object')
                        .map(t => ({
                          id: (typeof t.id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(t.id))
                            ? t.id
                            : 't_' + Date.now() + '_' + Math.random().toString(36).substring(2, 7),
                          name: typeof t.name === 'string' ? stripControlText(t.name, 200) : 'Untitled Task',
                          done: Boolean(t.done)
                        }));
                    }
                  });
                  dailyTasks = sanitizedDailyTasks;
                } else {
                  dailyTasks = {};
                }
                if (data.weeklyMeta && typeof data.weeklyMeta === 'object' && !Array.isArray(data.weeklyMeta)) {
                  weeklyMeta = stripUnsafeKeys(data.weeklyMeta);
                }
                if (data.habitHistory && typeof data.habitHistory === 'object' && !Array.isArray(data.habitHistory)) {
                  const cleanHist = {};
                  for (const hid of Object.keys(stripUnsafeKeys(data.habitHistory))) {
                    if (/^[a-zA-Z0-9_-]{1,64}$/.test(hid) && Array.isArray(data.habitHistory[hid])) {
                      cleanHist[hid] = data.habitHistory[hid]
                        .slice(0, 400)
                        .filter(e => e && typeof e === 'object')
                        .map(e => ({
                          date: typeof e.date === 'string' ? stripControlText(e.date, 32) : '',
                          time: typeof e.time === 'string' ? stripControlText(e.time, 64) : '',
                          realTimeStr: typeof e.realTimeStr === 'string' ? stripControlText(e.realTimeStr, 32) : '',
                          status: e.status === 'completed' ? 'completed' : 'missed'
                        }));
                    }
                  }
                  habitHistory = cleanHist;
                }
                if (Array.isArray(data.activeChallenges)) activeChallenges = data.activeChallenges;

                saveDailySnapshot();
                triggerSaveAndSync();
                showToast(`✅ Successfully restored ${habits.length} habits!`, 3500);
                render();
              } catch (err) {
                showToast(`❌ Restore failed: ${err.message || 'Invalid JSON file'}`, 5000);
              }
            };
            reader.readAsText(file);
          };
          document.body.appendChild(input);
          input.click();
          document.body.removeChild(input);
        }

        // =============================================
        // STATS
        // =============================================
        function getBestStreak() {
          const ts = fmtDate(new Date()); let best = 0;
          habits.forEach(h => { const s = getStreak(h, ts); if (s > best) best = s; });
          return best;
        }

        function getLast7DaysPct() {
          const arr = [];
          for (let i = 6; i >= 0; i--) { const d = new Date(); d.setDate(d.getDate() - i); arr.push(dayPercent(fmtDate(d))); }
          return arr;
        }

        function getWeekTotalDone() {
          let total = 0;
          getWeekDates(new Date()).forEach(d => { const ds = fmtDate(d); total += scheduledHabits(ds).filter(h => isDone(ds, h.id)).length; });
          return total;
        }

        function getAllTimeDone() {
          let total = 0;
          Object.values(completions).forEach(dayMap => { total += Object.values(dayMap).filter(Boolean).length; });
          return total;
        }

        function renderStatsBar() {
          const bestStreak = getBestStreak();
          const weekDone = getWeekTotalDone();
          const allDone = getAllTimeDone();
          const last7 = getLast7DaysPct();
          const sparkBars = last7.map(pct => `<div class="sparkline-bar"><b style="height:${pct}%"></b></div>`).join('');

          return `<div class="card section glance-compact-card">
    <div class="glance-head">
      <span class="glance-title">Today's summary</span>
      <span class="glance-sub">Last 7 days</span>
    </div>
    <div class="stats-grid">
      <div class="stat-card"><div class="stat-card-value tally-stat">${renderTallyMarksSvg(bestStreak)}</div><div class="stat-card-label">Best streak</div></div>
      <div class="stat-card"><div class="stat-card-value accent">${weekDone}</div><div class="stat-card-label">This week</div></div>
      <div class="stat-card"><div class="stat-card-value">${allDone}</div><div class="stat-card-label">All time</div></div>
    </div>
    <div class="sparkline" title="Last 7 days progress" role="img" aria-label="Last 7 days sparkline">${sparkBars}</div>
  </div>`;
        }

        // =============================================
        // DAILY TASK HELPERS
        // =============================================
        function taskList(dateStr) { return dailyTasks[dateStr] || []; }
        function taskPercent(dateStr) { const list = taskList(dateStr); if (!list.length) return 0; return Math.round((list.filter(t => t.done).length / list.length) * 100); }

        function toggleTask(dateStr, taskId) {
          const list = taskList(dateStr), t = list.find(t => t.id === taskId);
          if (t) { const prevPct = getCombinedPct(dateStr); t.done = !t.done; saveDailyTasks(); const newPct = getCombinedPct(dateStr); const goalPct = weeklyMeta.goalPercent ?? 90; if (prevPct < goalPct && newPct >= goalPct) fireConfetti(); }
          render();
        }

        function addTaskFor(dateStr, inputId) {
          const input = document.getElementById(inputId);
          if (!input) return;
          const name = input.value.trim();
          if (!name) {
            showToast('⚠️ Please enter a task name.');
            return;
          }
          if (name.length > 80) {
            showToast('⚠️ Task name must be 80 characters or fewer.');
            return;
          }
          if (/[\u0000-\u001F\u007F]/.test(name)) {
            showToast('⚠️ Task name contains invalid characters.');
            return;
          }
          if (!dailyTasks[dateStr]) dailyTasks[dateStr] = [];
          dailyTasks[dateStr].push({ id: 't' + Date.now() + Math.floor(Math.random() * 1000), name, done: false, reminderTime: null });
          saveDailyTasks(); input.value = ''; render();
        }

        function deleteTask(dateStr, taskId) { dailyTasks[dateStr] = taskList(dateStr).filter(t => t.id !== taskId); saveDailyTasks(); render(); }
        function startTaskEdit(dateStr, taskId) { editingTaskKey = dateStr + '|' + taskId; render(); setTimeout(() => { const el = document.getElementById('edit-task-' + dateStr + '-' + taskId); if (el) { el.focus(); el.select(); } }, 0); }
        function commitTaskEdit(dateStr, taskId) {
          const el = document.getElementById('edit-task-' + dateStr + '-' + taskId);
          if (!el) return;
          const val = el.value.trim();
          if (!val) {
            showToast('⚠️ Task name cannot be empty.');
            return;
          }
          if (val.length > 80) {
            showToast('⚠️ Task name must be 80 characters or fewer.');
            return;
          }
          const t = taskList(dateStr).find(t => t.id === taskId);
          if (t) { t.name = val; saveDailyTasks(); }
          editingTaskKey = null; render();
        }

        let metaDebounceTimer = null;
        function updateMeta(field, val) {
          if (field === 'goalPercent') {
            weeklyMeta[field] = Math.max(0, Math.min(100, parseInt(val) || 0));
          } else {
            weeklyMeta[field] = (val || '').toString().slice(0, 100);
          }
          localStorage.setItem(STORAGE_META_KEY, JSON.stringify(weeklyMeta));
          if (metaDebounceTimer) clearTimeout(metaDebounceTimer);
          metaDebounceTimer = setTimeout(async () => {
            await saveWeeklyMeta();
          }, 500);
        }
        function clearWeeklyMeta() {
          weeklyMeta = { focus: '', reward: '', affirmation: '', profileName: currentUser || '', goalPercent: 90 };
          saveWeeklyMeta();
          render();
        }

        // =============================================
        // ICONS
        // =============================================
        function donutSVG(pct, size, stroke, showLabel, goalPct) {
          const r = ((size - stroke) / 2), c = 2 * Math.PI * r, offset = c - (pct / 100) * c;
          let goalTick = '';
          if (goalPct !== undefined) {
            const goalAngle = (goalPct / 100) * 360 - 90;
            const angleRad = goalAngle * Math.PI / 180;
            const cx = size / 2, cy = size / 2;
            const innerR = r - stroke / 2 - 2;
            const outerR = r + stroke / 2 + 2;
            const x1 = cx + innerR * Math.cos(angleRad), y1 = cy + innerR * Math.sin(angleRad);
            const x2 = cx + outerR * Math.cos(angleRad), y2 = cy + outerR * Math.sin(angleRad);
            goalTick = `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="var(--ink)" stroke-width="2" />`;
          }
          return `<svg class="donut" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" role="img" aria-label="${pct}% completed">
    <circle cx="${size / 2}" cy="${size / 2}" r="${r}" stroke="var(--track)" stroke-width="${stroke}"/>
    <circle cx="${size / 2}" cy="${size / 2}" r="${r}" stroke="var(--accent)" stroke-width="${stroke}"
      stroke-dasharray="${c}" stroke-dashoffset="${offset}"
      transform="rotate(-90 ${size / 2} ${size / 2})" style="transition:stroke-dashoffset .3s ease"/>
    ${goalTick}
    ${showLabel ? `<text x="50%" y="52%" text-anchor="middle" dominant-baseline="middle" class="donut-pct" style="font-size:${size * 0.22}px">${pct}%</text>` : ''}
  </svg>`;
        }
        function checkIcon() { return `<svg class="ui-icon ui-icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.5 12.8l4.6 4.7L19.5 6.5"/></svg>`; }
        function pencilIcon() { return svgIcon('edit', 'ui-icon-sm'); }
        function trashIcon() { return svgIcon('trash', 'ui-icon-sm'); }
        function chevLeft() { return svgIcon('chevron-left', 'ui-icon-sm'); }
        function chevRight() { return svgIcon('chevron-right', 'ui-icon-sm'); }
        function bellIcon() { return svgIcon('bell', 'ui-icon-sm'); }
        function downloadIcon() { return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="14" height="14"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>`; }
        function uploadIcon() { return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="14" height="14"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>`; }
        function keyIcon() { return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" width="13" height="13"><circle cx="7.5" cy="15.5" r="5.5"/><path d="m21 2-9.6 9.6M15.5 7.5l3 3M18.5 4.5l3 3"/></svg>`; }
        function logoutIcon() { return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" width="14" height="14"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/></svg>`; }
        function aiIcon() { return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="16" height="16"><circle cx="12" cy="12" r="3"/><path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83"/></svg>`; }
        function shareIcon() { return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="14" height="14"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg>`; }

        function editProfileName() {
          const val = prompt('Enter your name:', weeklyMeta.profileName || currentUser || '');
          if (val !== null) { weeklyMeta.profileName = val.trim(); saveWeeklyMeta(); render(); }
        }

        // =============================================
        // TABS & WHATSAPP-STYLE NAVIGATION
        // =============================================
        function updateTabIndicator(tabName = activeTab, smooth = true) {
          const container = document.getElementById('main-tabs');
          const activeKey = (tabName === 'leaderboard') ? 'friends' : tabName;
          const activeTabEl = document.getElementById(`tab-${activeKey}`);
          const indicator = document.getElementById('main-tab-indicator');
          if (!container || !indicator) return;
          if (!activeTabEl) {
            indicator.style.opacity = '0';
            return;
          }
          indicator.style.opacity = '';

          const left = activeTabEl.offsetLeft;
          const width = activeTabEl.offsetWidth;

          if (!smooth) {
            indicator.style.transition = 'none';
          } else {
            indicator.style.transition = 'transform 0.32s cubic-bezier(0.22, 1, 0.36, 1), width 0.32s cubic-bezier(0.22, 1, 0.36, 1)';
          }

          indicator.style.transform = `translateX(${left}px)`;
          indicator.style.width = `${width}px`;
          indicator.classList.add('ready');

          // Smoothly auto-center active tab ribbon in viewport on mobile
          if (container.scrollWidth > container.clientWidth) {
            const scrollTarget = left - (container.clientWidth / 2) + (width / 2);
            container.scrollTo({ left: Math.max(0, scrollTarget), behavior: smooth ? 'smooth' : 'auto' });
          }
        }

        // WhatsApp-style smooth swipe navigation across main tabs
        let swipeTouchStartX = 0;
        let swipeTouchStartY = 0;
        let swipeTouchEndX = 0;
        let swipeTouchEndY = 0;
        let isSwipeGestureActive = false;

        function setupSwipeNavigation() {
          const main = document.getElementById('main-content');
          if (!main || main.dataset.swipeBound) return;
          main.dataset.swipeBound = 'true';

          main.addEventListener('touchstart', (e) => {
            if (e.touches.length !== 1) return;
            const target = e.target;
            // Exclude interactive elements, heatmaps, tables, scrollable horizontal carousels, and chips
            if (target.closest('input, textarea, select, button, .table-responsive, .heatmap-container, .heatmap-grid, .heatmap-cell, .week-scroll, .upcoming-hub-tabs, .ai-chips-scroll, .leaderboard-container, .leaderboard-table, table, [data-no-swipe], a, label, audio, video, dialog')) {
              isSwipeGestureActive = false;
              return;
            }

            // Dynamically check if touch began inside any horizontally scrollable container
            let curr = target;
            while (curr && curr !== main && curr !== document.body) {
              if (curr.scrollWidth > curr.clientWidth + 6) {
                const ox = window.getComputedStyle(curr).overflowX;
                if (ox === 'auto' || ox === 'scroll') {
                  isSwipeGestureActive = false;
                  return;
                }
              }
              curr = curr.parentElement;
            }

            swipeTouchStartX = e.touches[0].clientX;
            swipeTouchStartY = e.touches[0].clientY;
            swipeTouchEndX = swipeTouchStartX;
            swipeTouchEndY = swipeTouchStartY;
            isSwipeGestureActive = true;
          }, { passive: true });

          main.addEventListener('touchmove', (e) => {
            if (!isSwipeGestureActive || e.touches.length !== 1) return;
            swipeTouchEndX = e.touches[0].clientX;
            swipeTouchEndY = e.touches[0].clientY;
            const diffX = Math.abs(swipeTouchEndX - swipeTouchStartX);
            const diffY = Math.abs(swipeTouchEndY - swipeTouchStartY);
            // If movement is predominantly vertical, immediately disarm swipe so page scrolls freely
            if (diffY > diffX && diffY > 8) {
              isSwipeGestureActive = false;
            }
          }, { passive: true });

          main.addEventListener('touchend', (e) => {
            if (!isSwipeGestureActive) return;
            isSwipeGestureActive = false;
            const diffX = swipeTouchEndX - swipeTouchStartX;
            const diffY = swipeTouchEndY - swipeTouchStartY;

            // Swipe threshold: 50px horizontally & predominantly horizontal
            if (Math.abs(diffX) >= 50 && Math.abs(diffX) > Math.abs(diffY) * 1.5) {
              const TAB_ORDER = ['daily', 'weekly', 'monthly', 'friends', 'account'];
              const curIdx = TAB_ORDER.indexOf(activeTab);
              if (diffX < 0) {
                // Swiped Left -> Advance to next tab
                if (curIdx >= 0 && curIdx < TAB_ORDER.length - 1) {
                  setTab(TAB_ORDER[curIdx + 1]);
                }
              } else {
                // Swiped Right -> Back to previous tab
                if (curIdx > 0) {
                  setTab(TAB_ORDER[curIdx - 1]);
                }
              }
            }
          }, { passive: true });
        }

        window.addEventListener('resize', () => {
          updateTabIndicator(activeTab, false);
        });
        window.addEventListener('orientationchange', () => {
          setTimeout(() => updateTabIndicator(activeTab, false), 120);
        });

        function renderTabs() {
          const pendingReqCount = (cachedFriendRequests && cachedFriendRequests.length) ? cachedFriendRequests.length : 0;
          return `<nav class="tabs" id="main-tabs" role="tablist" aria-label="Main Navigation">
    <div class="tab-indicator-glide" id="main-tab-indicator"></div>
    ${NAV_TABS.map(t => {
      const label = (t.id === 'account' && !currentUser) ? 'Login' : t.label;
      const icon = (t.id === 'account' && !currentUser) ? svgIcon('lock') : t.icon;
      const badge = (t.id === 'friends' && pendingReqCount > 0)
        ? `<span class="tab-badge" aria-label="${pendingReqCount} friend requests">${pendingReqCount}</span>`
        : '';
      const isSelected = activeTab === t.id;
      return `<button type="button" class="tab ${isSelected ? 'active' : ''}" role="tab" aria-selected="${isSelected}" id="tab-${t.id}" data-action="set-tab" data-tab="${t.id}">
        <span class="tab-icon" aria-hidden="true">${icon}</span>
        <span class="tab-label">${label}</span>
        ${badge}
      </button>`;
    }).join('')}
  </nav>`;
        }

        // =============================================
        // PROFILE UI HEADER
        // =============================================
        function renderTopbarActions(totalActiveAlarmsToday = 0) {
          const alarmBadge = totalActiveAlarmsToday > 0
            ? `<span class="topbar-icon-badge" aria-hidden="true">${totalActiveAlarmsToday}</span>`
            : '';
          const msgAria = cachedUnreadConversations > 0
            ? `Messages (${cachedUnreadConversations} ${cachedUnreadConversations === 1 ? 'conversation' : 'conversations'} with unread messages)`
            : 'Messages';
          return `
            <button type="button" class="topbar-icon-btn" id="topbar-messages-btn" data-action="open-messages-hub" aria-label="${esc(msgAria)}" aria-expanded="false" aria-controls="messages-hub-modal" title="Messages">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path>
              </svg>
              ${(cachedUnreadConversations > 0) ? `<span class="topbar-icon-badge" id="topbar-messages-unread-badge" aria-label="${cachedUnreadConversations} conversations with unread messages">${cachedUnreadConversations}</span>` : ""}
            </button>
            <button type="button" class="topbar-icon-btn" id="topbar-settings-btn" data-action="open-settings-modal" aria-label="Settings" aria-expanded="false" aria-controls="settings-modal" title="Settings">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <circle cx="12" cy="12" r="3"></circle>
                <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"></path>
              </svg>
              ${alarmBadge}
            </button>
          `;
        }

        function renderProfileHeader() {
          const proBadge = isPro() ? `<span class="pro-badge-brand">⭐ ${esc(currentPlan.toUpperCase())}</span>` : '';
          const activeThemeObj = VISUAL_THEMES.find(t => t.id === currentTheme) || VISUAL_THEMES[0];

          const themeSwitcherHtml = `
      <div class="topbar-theme-wrap ${isThemeMenuOpen ? 'open' : ''}" id="topbar-theme-wrap">
        <button class="topbar-theme-btn" data-action="toggle-theme-menu" title="Theme: ${esc(activeThemeObj.name)} (Click to switch)" aria-label="Visual Theme Switcher" aria-haspopup="true">
          <svg class="ui-icon ui-icon-sm" aria-hidden="true"><use href="assets/icons.svg#icon-${activeThemeObj.iconName}"></use></svg>
          <span class="topbar-theme-dot" style="background:${activeThemeObj.accent};"></span>
          <span class="topbar-theme-name">${esc(activeThemeObj.name)}</span>
          <svg class="topbar-theme-arrow" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>
        </button>
        <div class="topbar-theme-menu" id="topbar-theme-menu" style="display:${isThemeMenuOpen ? 'flex' : 'none'};" >
          <div class="theme-menu-header">
            <span class="theme-menu-title">Appearance</span>
            <button class="theme-menu-cycle-btn" data-action="cycle-next-theme" title="Cycle to next palette">Next</button>
          </div>
          ${VISUAL_THEMES.map(t => {
            const isActive = currentTheme === t.id;
            return `
              <button class="theme-menu-item ${isActive ? 'active' : ''}" data-action="set-theme" data-theme-id="${t.id}" style="--item-accent:${t.accent};">
                <div class="theme-menu-swatch" style="background:${t.bg};border-color:${isActive ? t.accent : 'var(--control-edge)'};">
                  <svg class="ui-icon ui-icon-sm" aria-hidden="true"><use href="assets/icons.svg#icon-${t.iconName}"></use></svg>
                </div>
                <div class="theme-menu-text">
                  <div class="theme-menu-name">
                    <span>${esc(t.name)}</span>
                    ${isActive ? `<span class="theme-menu-badge" style="color:${t.accent};background:${t.accent}22;border:1px solid ${t.accent}44;">Active</span>` : ''}
                  </div>
                  <div class="theme-menu-desc">${esc(t.desc)}</div>
                </div>
              </button>
            `;
          }).join('')}
        </div>
      </div>
    `;

          if (currentUser) {
            const initial = (currentUser || 'U').charAt(0).toUpperCase();
            const avatarContent = renderAvatarHtml(userProfile && userProfile.photo, 'Avatar', '', initial);

            return `
      ${proBadge}
      ${themeSwitcherHtml}
      <button class="topbar-user-pill" data-action="set-tab" data-tab="account" title="Open Account Dashboard: ${esc(currentUser)}">
        <span class="topbar-avatar">${avatarContent}</span>
        <span class="topbar-username">${esc(currentUser)}</span>
      </button>
    `;
          }
          return `
      ${proBadge}
      ${themeSwitcherHtml}
      <button class="topbar-user-pill" data-action="set-tab" data-tab="account" style="padding:4px 14px 4px 6px;" aria-label="Login or Sign-up">
        <span class="topbar-avatar" style="background:rgba(255,255,255,0.08);box-shadow:none;">🔐</span>
        <span class="topbar-username" style="font-size:12px;">Login</span>
      </button>
    `;
        }

        // =============================================
        // FREEMIUM HELPER
        // =============================================
        function isHabitLocked(index) {
          return false;
        }

        // =============================================
        // DAILY RENDER
        // =============================================
        function renderDaily() {
          const dateStr = fmtDate(dailyDate);
          const isToday = fmtDate(new Date()) === dateStr;
          const tList = taskList(dateStr);
          const todaysHabits = scheduledHabits(dateStr);
          const habitDone = todaysHabits.filter(h => isDone(dateStr, h.id)).length;
          const taskDoneCount = tList.filter(t => t.done).length;
          const combinedTotal = todaysHabits.length + tList.length;
          const combinedDone = habitDone + taskDoneCount;
          const combinedPct = combinedTotal ? Math.round((combinedDone / combinedTotal) * 100) : 0;

          // Habit rows
          const habitRows = habits.length ? habits.map((h, index) => {
            const done = isDone(dateStr, h.id);
            const status = getHabitStatus(dateStr, h);
            const locked = status === 'missed' || status === 'not_scheduled';
            const editing = editingHabitId === h.id;

            if (editing) {
              return `<div class="habit-row" style="flex-direction:column;align-items:stretch;" role="listitem">
        <div style="display:flex;gap:8px;">
          <input id="edit-input-${esc(h.id)}" value="${esc(h.name)}" aria-label="Edit habit name"
            style="flex:1;border:1px solid var(--line);border-radius:8px;padding:7px 9px;font-size:14px;font-family:var(--sans);background:rgba(15,23,42,0.5);color:var(--ink);" />
          <input type="time" id="edit-time-${esc(h.id)}" class="time-input" value="${esc(h.reminderTime || '')}" aria-label="Reminder time" title="Reminder time"/>
          <button class="icon-btn" data-action="save-habit-edit" data-habit-id="${esc(h.id)}" aria-label="Save" title="Save">${checkIcon()}</button>
          <button class="icon-btn" data-action="cancel-habit-edit" aria-label="Cancel" title="Cancel">✕</button>
        </div>
        <div class="day-chips-row" role="group" aria-label="Weekly schedule">${dayChips(h)}</div>
      </div>`;
            }

            let stateBadge = '';
            if (status === 'not_scheduled') stateBadge = `<span class="missed-badge" style="color:var(--muted);" aria-label="Not scheduled today">Not today</span>`;
            else if (status === 'upcoming') stateBadge = `<span class="missed-badge" style="color:var(--muted);" aria-label="Not time yet">Upcoming</span>`;
            else if (status === 'missed') stateBadge = `<span class="missed-badge" aria-label="Time passed">Missed</span>`;

            const daysLabel = (h.days && h.days.length) ? `<span class="days-badge">${h.days.map(esc).join(', ')}</span>` : '';
            const streak = getStreak(h, dateStr);
            const streakBadge = streak >= 2 ? `<span class="streak-badge" title="Streak: ${streak} days" aria-label="${streak}-day streak">${streak}d</span>` : '';

            const alarmBadge = h.reminderTime ? `<span class="reminder-badge" data-action="open-alarm" data-type="habit" data-id="${esc(h.id)}" title="Alarm set for ${esc(formatLogTime(h.reminderTime))}. Click to edit">${svgIcon('bell', 'ui-icon-sm')} ${esc(formatLogTime(h.reminderTime))}</span>` : '';
            const alarmBtn = `<button class="icon-btn ${h.reminderTime ? 'alarm-active' : ''}" data-action="open-alarm" data-type="habit" data-id="${esc(h.id)}"
        aria-label="${esc(h.name)} Alarm ${h.reminderTime ? '(' + esc(formatLogTime(h.reminderTime)) + ')' : ''}" title="${h.reminderTime ? 'Alarm set for ' + esc(formatLogTime(h.reminderTime)) : 'Set Alarm'}">${bellIcon()}</button>`;

            let checkboxEl;
            if (status === 'missed') {
              checkboxEl = `<div class="lock-icon" title="Missed — 30 minute time limit passed" aria-label="Locked" role="img">${svgIcon('lock', 'ui-icon-sm')}</div>`;
            } else {
              checkboxEl = `<div class="chk ${done ? 'done' : ''} ${status === 'not_scheduled' ? 'missed' : ''}"
        role="checkbox" aria-checked="${done}" aria-label="${esc(h.name)}${done ? ' (Done)' : ''}"
        data-action="${locked ? '' : 'toggle-habit'}" data-date="${esc(dateStr)}" data-habit-id="${esc(h.id)}">${done ? checkIcon() : ''}</div>`;
            }

            return `<div class="habit-row ${done ? 'done' : ''} ${status === 'missed' ? 'locked-row' : ''}" role="listitem">
      <div class="khata-margin-cell">${checkboxEl}</div>
      <div class="habit-name ${done ? 'done' : ''}">
        <span class="habit-title-text">${esc(h.name)}</span>
        ${done ? '<span class="sr-only">Done</span>' : ''}
        <div class="habit-meta-row">${alarmBadge}${daysLabel}${streakBadge}${stateBadge}</div>
      </div>
      <div class="row-actions">
        ${alarmBtn}
        <button class="icon-btn" data-action="edit-habit" data-habit-id="${esc(h.id)}" aria-label="${esc(h.name)} Edit" title="Edit">${pencilIcon()}</button>
        <button class="icon-btn" data-action="delete-habit" data-habit-id="${esc(h.id)}" aria-label="${esc(h.name)} Delete" title="Delete">${trashIcon()}</button>
      </div>
    </div>`;
          }).join('') : `
    <div class="empty-state-box">
      <div class="empty-state-icon">${svgIcon('daily')}</div>
      <div class="empty-state-title">No habits for today</div>
      <div class="empty-state-desc">Write a habit below and tap <strong>+ Add</strong> to begin.</div>
    </div>`;

          // Add habit input row
          const addHabitSection = `<div class="add-row">
      <input id="new-habit-input" placeholder="Add new habit..." aria-label="New habit name"
        data-keydown-action="add-habit-enter" />
      <button class="add-btn" data-action="add-habit" aria-label="Add Habit">+ Add</button>
    </div>`;

          // Task rows
          const taskRows = tList.length ? tList.map(t => {
            if (editingTaskKey === (dateStr + '|' + t.id)) {
              return `<div class="habit-row" role="listitem">
        <input id="edit-task-${esc(dateStr)}-${esc(t.id)}" value="${esc(t.name)}" aria-label="Task Edit"
          style="flex:1;border:1px solid var(--line);border-radius:8px;padding:7px 9px;font-size:14px;font-family:var(--sans);background:rgba(15,23,42,0.5);color:var(--ink);"/>
        <div class="row-actions">
          <button class="icon-btn" data-action="save-task-edit" data-date="${esc(dateStr)}" data-task-id="${esc(t.id)}" aria-label="Save" title="Save">${checkIcon()}</button>
          <button class="icon-btn" data-action="cancel-task-edit" aria-label="Cancel" title="Cancel">✕</button>
        </div>
      </div>`;
            }
            const taskAlarmBadge = t.reminderTime ? `<span class="reminder-badge" data-action="open-alarm" data-type="task" data-id="${esc(t.id)}" data-date="${esc(dateStr)}" title="Alarm set for ${esc(formatLogTime(t.reminderTime))}. Click to edit">${svgIcon('bell', 'ui-icon-sm')} ${esc(formatLogTime(t.reminderTime))}</span>` : '';
            const taskAlarmBtn = `<button class="icon-btn ${t.reminderTime ? 'alarm-active' : ''}"
              data-action="open-alarm" data-type="task" data-id="${esc(t.id)}" data-date="${esc(dateStr)}"
              aria-label="${esc(t.name)} Alarm ${t.reminderTime ? '(' + esc(formatLogTime(t.reminderTime)) + ')' : ''}"
              title="${t.reminderTime ? 'Alarm set for ' + esc(formatLogTime(t.reminderTime)) : 'Set Alarm'}">${bellIcon()}</button>`;

            return `<div class="habit-row ${t.done ? 'done' : ''}" role="listitem">
      <div class="khata-margin-cell"><div class="chk ${t.done ? 'done' : ''}" role="checkbox" aria-checked="${t.done}" aria-label="${esc(t.name)}${t.done ? ' (Done)' : ''}"
        data-action="toggle-task" data-date="${esc(dateStr)}" data-task-id="${esc(t.id)}">${t.done ? checkIcon() : ''}</div></div>
      <div class="habit-name ${t.done ? 'done' : ''}">
        <span class="habit-title-text">${esc(t.name)}</span>
        ${t.done ? '<span class="sr-only">Done</span>' : ''}
        ${taskAlarmBadge}
      </div>
      <div class="row-actions">
        ${taskAlarmBtn}
        <button class="icon-btn" data-action="edit-task" data-date="${esc(dateStr)}" data-task-id="${esc(t.id)}" aria-label="${esc(t.name)} Edit" title="Edit">${pencilIcon()}</button>
        <button class="icon-btn" data-action="delete-task" data-date="${esc(dateStr)}" data-task-id="${esc(t.id)}" aria-label="${esc(t.name)} Delete" title="Delete">${trashIcon()}</button>
      </div>
    </div>`;
          }).join('') : `
    <div class="empty-state-box empty-state-compact">
      <div class="empty-state-title">No extra tasks for today</div>
      <div class="empty-state-desc">Add one-off tasks alongside your daily habits.</div>
    </div>`;

          const notifBanner = (notifPermission === 'default' && !sessionStorage.getItem('dismiss_notif_banner')) ? `
    <div class="notif-banner" id="reminder-notif-banner" role="alert">
      <span>${svgIcon('bell', 'ui-icon-sm')} Please allow reminder notifications.</span>
      <div style="display:flex;align-items:center;gap:8px;">
        <button class="notif-banner-btn" data-action="request-notif-perm" aria-label="Enable notifications">Enable</button>
        <button class="icon-btn" data-action="dismiss-notif-banner" aria-label="Dismiss banner" title="Dismiss">${svgIcon('close', 'ui-icon-sm')}</button>
      </div>
    </div>` : '';

          const progressWidget = `
    <div class="habits-today-progress" title="Today's Progress: ${combinedDone} of ${combinedTotal} completed (${combinedPct}%)">
      <div class="habits-progress-donut">
        ${donutSVG(combinedPct, 34, 4, false)}
        <span class="habits-progress-donut-text">${combinedPct}%</span>
      </div>
      <div class="habits-progress-details">
        <span class="habits-progress-title">Today's Progress</span>
        <span class="habits-progress-stat"><b>${combinedDone}</b>/${combinedTotal} Done</span>
      </div>
    </div>`;

          return `
  ${isToday ? renderStatsBar() : ''}
  ${notifBanner}
  <div class="card section date-nav-card">
    <div class="nav-row">
      <div class="nav-btn" role="button" aria-label="Previous day" tabindex="0"
        data-action="shift-day" data-delta="-1" data-keydown-action="shift-day" data-delta="-1">${chevLeft()}</div>
      <div class="nav-title">
        <span style="font-size:10px;font-weight:800;letter-spacing:0.1em;color:var(--muted);display:block;margin-bottom:2px;">${isToday ? 'TODAY' : DAY_NAMES[(dailyDate.getDay() + 6) % 7].toUpperCase()}</span>
        <b>${dailyDate.getDate()} ${MONTH_NAMES[dailyDate.getMonth()]} ${dailyDate.getFullYear()}</b>
      </div>
      <div class="nav-btn" role="button" aria-label="Next day" tabindex="0"
        data-action="shift-day" data-delta="1" data-keydown-action="shift-day" data-delta="1">${chevRight()}</div>
    </div>
  </div>
  <div class="card section khata-habits-card">
    <div class="khata-margin" aria-hidden="true"></div>
    <div class="habits-header-row">
      <div class="habits-header-left">
        <h2 class="stitle" style="margin:0;">Daily Habits</h2>
        <span class="habits-count-badge">${todaysHabits.length}</span>
      </div>
      ${progressWidget}
    </div>
    <div class="habits-progress-track-bar">
      <div class="habits-progress-fill-bar" style="width:${combinedPct}%"></div>
    </div>
    <div class="khata-list" role="list">${habitRows}</div>
    ${addHabitSection}
  </div>
  <div class="card section khata-habits-card">
    <div class="khata-margin" aria-hidden="true"></div>
    <div class="habits-header-row" style="margin-bottom:8px;">
      <h2 class="stitle" style="margin:0;">Extra Tasks</h2>
      ${tList.length > 0 ? `<span class="habits-count-badge">${tList.filter(t => t.done).length}/${tList.length}</span>` : ''}
    </div>
    <div class="khata-list" role="list">${taskRows}</div>
    <div class="add-row">
      <input id="new-task-input-daily" placeholder="Add extra task for today..." aria-label="New task name"
        data-keydown-action="add-task-enter" data-date="${dateStr}" data-input-id="new-task-input-daily" />
      <button class="add-btn" data-action="add-task" data-date="${dateStr}" data-input-id="new-task-input-daily" aria-label="Add Task">+ Add</button>
    </div>
  </div>`;
        }

        // =============================================
        // AI COACH RENDER
        // =============================================
        let aiCoachConversation = [];
        let isAICoachThinking = false;

        function renderAICoachMessages() {
          if (!aiCoachConversation || aiCoachConversation.length === 0) {
            aiCoachConversation = [
              {
                role: 'coach',
                text: `👋 **Welcome to your Gemini AI Habit Coach!**\n\nI analyze your consistency, provide routine optimization strategies, and troubleshoot habits using behavioral psychology (Atomic Habits, Tiny Habits).\n\nAsk me anything below, or click any of the quick prompts above to get started!`,
                source: 'gemini-coach'
              }
            ];
          }

          return aiCoachConversation.map(msg => {
            const isUser = msg.role === 'user';
            const formattedText = formatAICoachText(msg.text);
            return `
        <div class="ai-msg ${isUser ? 'user' : 'coach'}">
          <div class="ai-msg-bubble">
            ${formattedText}
          </div>
          <div class="ai-msg-source">
            ${isUser ? 'You' : (msg.source && msg.source !== 'offline-coach-engine' ? '✨ Gemini AI' : '🤖 Behavioral Coach')}
          </div>
        </div>`;
          }).join('');
        }

        function formatAICoachText(text) {
          if (!text) return '';
          let safe = esc(text);
          safe = safe.replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>');
          safe = safe.replace(/•\s+(.*?)(?=\n|$)/g, '<div style="display:flex;gap:8px;margin:3px 0;"><span style="color:var(--tide);">•</span><span>$1</span></div>');
          const paragraphs = safe.split('\n\n').map(p => `<p>${p.replace(/\n/g, '<br/>')}</p>`).join('');
          return paragraphs;
        }

        function joinGeminiWaitlist() {
          localStorage.setItem('habittracker_gemini_waitlist', 'true');
          showToast('🎉 You have joined the Gemini AI Coach VIP Early Access list!', 4000);
          if (typeof fireConfetti === 'function') fireConfetti();
          const coachPanel = document.getElementById('upcoming-panel-coach');
          if (coachPanel && coachPanel.style.display !== 'none') {
            coachPanel.innerHTML = renderAICoach();
          }
          render();
        }

        function renderAICoach() {
          const suggSlice = AI_SUGGESTIONS.slice(aiSuggestionIndex, aiSuggestionIndex + 3);
          const suggHtml = suggSlice.map(s => {
            const isAlreadyAdded = habits.some(h => 
              h.name.toLowerCase() === s.habit.toLowerCase() || 
              h.name.toLowerCase() === s.title.toLowerCase()
            );
            return `
      <div class="ai-suggestion-card ${isAlreadyAdded ? 'is-added' : ''}">
        <div class="ai-suggestion-body">
          <div class="ai-suggestion-badge-row">
            <span class="ai-suggestion-category">${s.category}</span>
            ${isAlreadyAdded ? '<span class="ai-suggestion-added-tag"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg> Added</span>' : ''}
          </div>
          <div class="ai-suggestion-title">${s.title}</div>
          <div class="ai-suggestion-desc">${s.desc}</div>
        </div>
        <div class="ai-suggestion-action">
          <button 
            class="ai-add-btn ${isAlreadyAdded ? 'added' : ''}" 
            data-action="${isAlreadyAdded ? 'ai-already-added' : 'ai-add-habit'}" data-title="${esc(s.title)}" data-habit="${esc(s.habit)}"
            aria-label="${isAlreadyAdded ? 'Already added' : 'Add ' + esc(s.title)}"
          >
            ${isAlreadyAdded ? `
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>
              <span>Added</span>
            ` : `
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>
              <span>Add Habit</span>
            `}
          </button>
        </div>
      </div>`;
          }).join('');

          const totalDone = getAllTimeDone();
          const bestStreak = getBestStreak();
          const consistency = habits.length ? Math.round(getLast7DaysPct().reduce((a, b) => a + b, 0) / 7) : 0;

          const insights = [];
          if (bestStreak >= 7) insights.push({ icon: '🔥', text: `Impressive! Your <strong>${bestStreak}-day streak</strong> shows excellent consistency. Maintain momentum!` });
          if (consistency < 50) insights.push({ icon: '💡', text: `Your 7-day average is <strong>${consistency}%</strong>. Try habit stacking — pair new habits with existing ones to boost adherence.` });
          if (consistency >= 80) insights.push({ icon: '🏆', text: `Outstanding <strong>${consistency}% weekly consistency</strong>! You're in the top 10% of habit builders.` });
          if (habits.length < 3) insights.push({ icon: '📈', text: `You have <strong>${habits.length} habits</strong>. Research shows 3-5 focused habits yield better results than trying to do everything.` });
          if (totalDone > 50) insights.push({ icon: '🎯', text: `You've completed <strong>${totalDone} habits</strong> all-time! You're building a strong foundation for lasting change.` });
          insights.push({ icon: '🌅', text: `Best time to build habits: <strong>Within 2 hours of waking</strong>. Morning habits have 60% higher completion rates.` });

          const insightHtml = insights.slice(0, 3).map(i => `
      <div class="ai-insight-card">
        <div class="ai-insight-icon">${i.icon}</div>
        <div class="ai-insight-text">${i.text}</div>
      </div>`).join('');

          const isWaitlisted = localStorage.getItem('habittracker_gemini_waitlist') === 'true';

          return `
      <!-- Flagship Upcoming Feature Showcase -->
      <div class="ai-upcoming-showcase">
        <div class="ai-upcoming-badge-row">
          <span class="ai-upcoming-badge">✨ UPCOMING FEATURE • PHASE 2 ROADMAP</span>
          <span class="ai-upcoming-version">Coming in V2.0</span>
        </div>

        <div class="ai-upcoming-hero">
          <div class="ai-coach-avatar" style="width:54px;height:54px;font-size:28px;">🤖</div>
          <div style="flex:1;">
            <h2 class="ai-upcoming-title">Gemini 2.5 Flash AI Habit Coach</h2>
            <p class="ai-upcoming-subtitle">An intelligent behavioral psychologist and daily routine architect built directly into your habit tracker.</p>
          </div>
        </div>

        <!-- Planned Capabilities Grid -->
        <div class="ai-upcoming-grid">
          <div class="ai-upcoming-feature-card">
            <div class="ai-uf-header">
              <span class="ai-uf-icon">🧠</span>
              <span class="ai-uf-tag">Context Aware</span>
            </div>
            <div class="ai-uf-title">Routine Friction Diagnostics</div>
            <div class="ai-uf-desc">Learns your peak completion hours and pinpoints exact friction triggers behind missed habits.</div>
          </div>

          <div class="ai-upcoming-feature-card">
            <div class="ai-uf-header">
              <span class="ai-uf-icon">⚡</span>
              <span class="ai-uf-tag">Atomic Habits</span>
            </div>
            <div class="ai-uf-title">Automated Habit Stacking</div>
            <div class="ai-uf-desc">Intelligently pairs challenging new routines with established anchor habits for 3x higher stickiness.</div>
          </div>

          <div class="ai-upcoming-feature-card">
            <div class="ai-uf-header">
              <span class="ai-uf-icon">🎙️</span>
              <span class="ai-uf-tag">Voice & Text</span>
            </div>
            <div class="ai-uf-title">Conversational Check-ins</div>
            <div class="ai-uf-desc">Log habits using natural language: "Ran 3km and drank 2L water" automatically checks them off.</div>
          </div>

          <div class="ai-upcoming-feature-card">
            <div class="ai-uf-header">
              <span class="ai-uf-icon">🛡️</span>
              <span class="ai-uf-tag">Psychology</span>
            </div>
            <div class="ai-uf-title">Never Miss Twice Protocol</div>
            <div class="ai-uf-desc">Dynamic cognitive reset strategies prevent streak drops from spiraling into abandoned habits.</div>
          </div>
        </div>

        <!-- Sneak Peek Interactive Demo Card -->
        <div class="ai-sneak-peek">
          <div class="ai-sneak-peek-header">
            <span>💬 SNEAK PEEK: LIVE INTERACTION DEMO</span>
            <span style="font-family:var(--mono);font-size:10px;color:var(--muted);">Simulated Model Preview</span>
          </div>
          <div class="ai-preview-msg user">
            <div class="ai-preview-bubble">I keep skipping my evening reading habit at 10 PM. What should I change?</div>
          </div>
          <div class="ai-preview-msg coach">
            <div class="ai-preview-avatar">🤖</div>
            <div class="ai-preview-bubble">
              <p>💡 <strong>Friction Reduction Strategy:</strong> At 10:00 PM decision fatigue is highest. Try the <em>2-Minute Anchor Shift</em>:</p>
              <div style="margin:6px 0;display:flex;gap:6px;align-items:flex-start;"><span style="color:var(--tide);">•</span><span>Place your book open on your pillow when you make your bed in the morning.</span></div>
              <div style="margin:6px 0;display:flex;gap:6px;align-items:flex-start;"><span style="color:var(--tide);">•</span><span>Anchor reading to immediately after dinner tea rather than right before sleep.</span></div>
            </div>
          </div>
        </div>

        <!-- VIP Waitlist Action -->
        <div class="ai-waitlist-box">
          ${isWaitlisted ? `
            <div class="ai-waitlist-status">
              <span style="font-size:22px;">✅</span>
              <div>
                <div style="font-weight:800;color:var(--tide);font-size:14px;">You're on the VIP Early Access Waitlist!</div>
                <div style="font-size:12px;color:var(--muted);margin-top:2px;">You will receive priority beta access when Gemini AI Coach launches in V2.0.</div>
              </div>
            </div>
          ` : `
            <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:12px;">
              <div>
                <div style="font-weight:800;color:var(--ink);font-size:14px;">Be the first to try Gemini AI Coach</div>
                <div style="font-size:12px;color:var(--muted);margin-top:2px;">Get VIP early beta access and personalized habit formation blueprints.</div>
              </div>
              <button class="ai-waitlist-btn" data-action="join-gemini-waitlist">
                <span>🔔 Join VIP Waitlist</span>
                <span>✨</span>
              </button>
            </div>
          `}
        </div>
      </div>

      <!-- Smart AI Insights -->
      <div class="card section">
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px;">
          <h2 class="stitle" style="margin:0;">Instant Behavioral Insights (Offline)</h2>
          <span style="font-family:var(--mono);font-size:10px;color:var(--tide);background:rgba(73,220,201,0.1);padding:2px 8px;border-radius:10px;">Active Now</span>
        </div>
        <div class="ai-coach-panel">${insightHtml}</div>
      </div>

      <!-- Recommended Habits -->
      <div class="card section">
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:14px;">
          <h2 class="stitle" style="margin:0;">Recommended Habits</h2>
          <span style="font-family:var(--mono);font-size:10px;color:var(--muted);">Evidence-based suggestions</span>
        </div>
        <div class="ai-coach-panel">${suggHtml}</div>
        <button class="ai-refresh-btn" data-action="refresh-ai-suggestions">
          🔄 Get New Suggestions
        </button>
      </div>`;
        }

        function addHabitFromAI(habitName) {
          if (habits.some(h => h.name.toLowerCase() === habitName.toLowerCase())) { 
            showToast('✅ This habit is already in your tracker!', 3000); 
            return; 
          }
          habits.push({ id: 'h' + Date.now(), name: habitName, reminderTime: null, days: null });
          saveHabits();
          showToast(`✅ Added "${habitName}" to your habits!`, 3000);
          if (typeof fireConfetti === 'function') fireConfetti();
          const coachPanel = document.getElementById('upcoming-panel-coach');
          if (coachPanel && coachPanel.style.display !== 'none') {
            coachPanel.innerHTML = renderAICoach();
          }
          render();
        }

        function refreshAISuggestions() {
          aiSuggestionIndex = (aiSuggestionIndex + 3) % AI_SUGGESTIONS.length;
          const coachPanel = document.getElementById('upcoming-panel-coach');
          if (coachPanel && coachPanel.style.display !== 'none') {
            coachPanel.innerHTML = renderAICoach();
          }
          render();
        }

        // =============================================
        // CHALLENGE PACKS RENDER
        // =============================================
        function renderChallenges() {
          const challengeCards = CHALLENGE_PACKS.map(pack => {
            const isActive = activeChallenges.some(c => c.id === pack.id);
            const needsPro = pack.price > 0 && !isPro();
            let btnHtml;
            if (isActive) {
              const ac = activeChallenges.find(c => c.id === pack.id);
              const daysLeft = ac ? Math.max(0, pack.days - Math.floor((Date.now() - ac.startedAt) / (1000 * 60 * 60 * 24))) : 0;
              btnHtml = `<button class="challenge-start-btn" style="background:rgba(245,158,11,0.15);color:var(--gold);border:1px solid rgba(245,158,11,0.3);">🔥 ${daysLeft} days left</button>`;
            } else if (needsPro) {
              btnHtml = `<button class="challenge-start-btn locked" data-action="switch-upcoming-tab" data-tab="pro" style="background:rgba(255,255,255,0.06);color:var(--muted);border:1px solid var(--line);">💎 Pro Required</button>`;
            } else {
              btnHtml = `<button class="challenge-start-btn" data-action="start-challenge" data-challenge-id="${pack.id}">▶ Start Challenge</button>`;
            }

            return `<div class="challenge-card ${pack.category}">
      <div class="challenge-emoji">${pack.emoji}</div>
      <div class="challenge-title">${pack.title}</div>
      <div class="challenge-meta">${pack.days} days · ${pack.habits.length} habits/day</div>
      <div><span class="challenge-price-badge ${pack.priceClass}">${pack.priceDisplay}</span></div>
      <div class="challenge-tags">${pack.tags.map(t => `<span class="challenge-tag">${t}</span>`).join('')}</div>
      ${btnHtml}
    </div>`;
          }).join('');

          const activeBars = activeChallenges.length ? `
    <div class="active-challenges-bar">
      <h2 class="stitle" style="margin-bottom:10px;">Active Challenges</h2>
      ${activeChallenges.map(ac => {
            const pack = CHALLENGE_PACKS.find(p => p.id === ac.id);
            if (!pack) return '';
            const daysPassed = Math.floor((Date.now() - ac.startedAt) / (1000 * 60 * 60 * 24));
            const progress = Math.min(100, Math.round((daysPassed / pack.days) * 100));
            return `<div class="active-challenge-item">
          <span style="font-size:18px;">${pack.emoji}</span>
          <div style="flex:1;">
            <div style="font-size:13px;font-weight:700;color:var(--ink);margin-bottom:4px;">${pack.title}</div>
            <div class="active-challenge-progress"><b style="width:${progress}%"></b></div>
          </div>
          <span style="font-family:var(--mono);font-size:11px;color:var(--accent);font-weight:700;">${progress}%</span>
          <button class="icon-btn" data-action="stop-challenge" data-challenge-id="${ac.id}" title="Stop challenge">${trashIcon()}</button>
        </div>`;
          }).join('')}
    </div>` : '';

          return `
    ${activeBars}
    <div class="card section">
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:16px;">
        <h2 class="stitle" style="margin:0;">Challenge Packs</h2>
        ${!isPro() ? `<button class="pro-upgrade-btn" data-action="switch-upcoming-tab" data-tab="pro" style="font-size:12px;padding:7px 14px;">💎 Pro Features</button>` : '<span style="font-family:var(--mono);font-size:10px;color:var(--accent);">✓ All unlocked</span>'}
      </div>
      <div class="challenge-grid">${challengeCards}</div>
    </div>`;
        }

        async function startChallenge(packId) {
          const pack = CHALLENGE_PACKS.find(p => p.id === packId);
          if (!pack) return;
          if (pack.price > 0 && !isPro()) {
            switchUpcomingTab('pro');
            return;
          }
          if (activeChallenges.some(c => (typeof c === 'string' ? c === packId : c.id === packId))) {
            showToast('⚠️ Challenge already active!', 3000);
            return;
          }

          const token = getAuthToken();
          if (token && currentUser) {
            try {
              const res = await apiFetch(`/api/challenges/start`, {
                method: 'POST',
                body: JSON.stringify({ challengeId: packId })
              });
              const data = await res.json();
              if (!res.ok) {
                if (res.status === 403) {
                  switchUpcomingTab('pro');
                  showToast(`🔒 ${data.error || 'Pro plan required.'}`);
                } else {
                  showToast(`⚠️ ${data.error || 'Could not start challenge.'}`);
                }
                return;
              }
            } catch (err) {
              console.warn('Challenge start running in offline fallback mode');
            }
          }

          activeChallenges.push({ id: packId, startedAt: Date.now() });
          localStorage.setItem(STORAGE_ACTIVE_CHALL_KEY, JSON.stringify(activeChallenges));
          // Auto-add challenge habits
          pack.habits.forEach(hName => {
            if (!habits.some(h => h.name === hName)) {
              habits.push({ id: 'h' + Date.now() + Math.random().toString(36).substring(2, 6), name: hName, reminderTime: null, days: null });
            }
          });
          await saveHabits();
          showToast(`🏆 "${pack.title}" started! Habits added automatically.`, 4000);
          const challengesPanel = document.getElementById('upcoming-panel-challenges');
          if (challengesPanel && challengesPanel.style.display !== 'none') {
            challengesPanel.innerHTML = renderChallenges();
          }
          render();
        }

        async function stopChallenge(packId) {
          if (!confirm('Stop this challenge?')) return;
          activeChallenges = activeChallenges.filter(c => (typeof c === 'string' ? c !== packId : c.id !== packId));
          localStorage.setItem(STORAGE_ACTIVE_CHALL_KEY, JSON.stringify(activeChallenges));
          await triggerSaveAndSync();
          const challengesPanel = document.getElementById('upcoming-panel-challenges');
          if (challengesPanel && challengesPanel.style.display !== 'none') {
            challengesPanel.innerHTML = renderChallenges();
          }
          render();
        }

        // =============================================
        // HEATMAP ANALYTICS RENDER (CODEFORCES STYLE)
        // =============================================
        window.showHeatmapDetail = function(friendlyDate, doneCount, totalCount, pct) {
          if (doneCount > 0) {
            showToast(`🔥 ${friendlyDate}: ${doneCount} of ${totalCount} habit${totalCount > 1 ? 's' : ''} completed (${pct}%)`);
          } else {
            showToast(`📅 ${friendlyDate}: No habits completed`);
          }
        };

        function renderAnalytics() {
          if (habits.length === 0) {
            return `<div class="card section" id="profile-progress-section" style="scroll-margin-top:24px;">
      <div class="empty-state-box" style="padding:48px 16px;">
        <div class="empty-state-icon">📊</div>
        <div class="empty-state-title">No Habit Analytics Yet</div>
        <div class="empty-state-desc">Your 53-week activity calendar, consistency streaks, and peak performance days will appear here once you begin logging habits.</div>
        <button class="empty-state-btn" data-action="set-tab" data-tab="daily">⚡ Start Your First Habit</button>
      </div>
    </div>`;
          }

          // Build 53-week calendar aligned from Monday to Sunday (Codeforces / GitHub style)
          const today = new Date();
          const todayMidnight = new Date(today.getFullYear(), today.getMonth(), today.getDate());
          const todayDow = (today.getDay() + 6) % 7; // 0=Mon, ..., 6=Sun
          const endOfWeek = new Date(today.getFullYear(), today.getMonth(), today.getDate() + (6 - todayDow));
          const startDate = new Date(endOfWeek.getFullYear(), endOfWeek.getMonth(), endOfWeek.getDate() - (53 * 7) + 1);

          const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
          const monthSlots = [];
          let lastLabeledMonth = -1;
          let lastLabeledWeek = -99;

          let yearTotalDone = 0;
          let activeDays = 0;
          const dayRecords = [];
          const weeks = [];

          for (let w = 0; w < 53; w++) {
            const weekStart = new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate() + w * 7);

            // Check month label for this week
            let monthToLabel = null;
            for (let d = 0; d < 7; d++) {
              const cur = new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate() + d);
              if (cur.getDate() === 1) {
                monthToLabel = cur.getMonth();
                break;
              }
            }
            if (w === 0 && monthToLabel === null) {
              const daysInMonth = new Date(weekStart.getFullYear(), weekStart.getMonth() + 1, 0).getDate();
              if (daysInMonth - weekStart.getDate() >= 14) {
                monthToLabel = weekStart.getMonth();
              }
            }

            if (monthToLabel !== null && monthToLabel !== lastLabeledMonth && (w - lastLabeledWeek) >= 3) {
              monthSlots.push(months[monthToLabel]);
              lastLabeledMonth = monthToLabel;
              lastLabeledWeek = w;
            } else {
              monthSlots.push('');
            }

            // Build 7 days in this week column (Mon..Sun)
            const weekDays = [];
            for (let d = 0; d < 7; d++) {
              const cur = new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate() + d);
              const isFuture = cur > todayMidnight;
              const ds = fmtDate(cur);
              const friendlyDate = cur.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

              if (isFuture) {
                weekDays.push({ isFuture: true, ds, friendlyDate });
              } else {
                const dayCompletions = (completions[ds] && typeof completions[ds] === 'object') ? Object.values(completions[ds]).filter(Boolean).length : 0;
                const list = scheduledHabits(ds);
                const scheduledDone = list.filter(h => isDone(ds, h.id)).length;
                const doneCount = Math.max(dayCompletions, scheduledDone);
                const totalCount = Math.max(list.length, doneCount);
                const pct = totalCount > 0 ? Math.round((doneCount / totalCount) * 100) : (doneCount > 0 ? 100 : 0);

                let level = 0;
                if (doneCount > 0) {
                  if (pct < 34) level = 1;
                  else if (pct < 67) level = 2;
                  else if (pct < 100) level = 3;
                  else level = 4;
                }

                yearTotalDone += doneCount;
                if (doneCount > 0) activeDays++;

                const rec = { isFuture: false, ds, friendlyDate, doneCount, totalCount, pct, level, cur };
                weekDays.push(rec);
                dayRecords.push(rec);
              }
            }
            weeks.push(weekDays);
          }

          // Longest streak and current streak in the year
          let longestStreak = 0;
          let runStreak = 0;
          for (let i = 0; i < dayRecords.length; i++) {
            if (dayRecords[i].doneCount > 0) {
              runStreak++;
              if (runStreak > longestStreak) longestStreak = runStreak;
            } else {
              runStreak = 0;
            }
          }

          let currentStreak = 0;
          let startIdx = dayRecords.length - 1;
          if (dayRecords[startIdx] && dayRecords[startIdx].doneCount === 0 && dayRecords.length > 1) {
            startIdx = dayRecords.length - 2;
          }
          for (let i = startIdx; i >= 0; i--) {
            if (dayRecords[i].doneCount > 0) currentStreak++;
            else break;
          }

          // Month header HTML
          const monthHeaderHtml = monthSlots.map(m => `
            <div style="width:12px;margin-right:3.5px;position:relative;flex-shrink:0;">
              ${m ? `<span style="position:absolute;left:0;top:0;white-space:nowrap;font-weight:700;color:var(--muted);font-size:9.5px;">${m}</span>` : ''}
            </div>
          `).join('');

          // 53 Columns HTML
          const heatmapHtml = weeks.map(week => `
            <div class="heatmap-col">
              ${week.map(day => {
                if (day.isFuture) {
                  return `<div class="heatmap-cell" style="opacity:0;pointer-events:none;"></div>`;
                }
                const label = day.doneCount > 0 
                  ? `${day.doneCount} habit${day.doneCount > 1 ? 's' : ''} completed on ${day.friendlyDate} (${day.pct}%)` 
                  : `No habits completed on ${day.friendlyDate}`;
                return `<div class="heatmap-cell level-${day.level}" 
                  title="${label}" 
                  aria-label="${label}" 
                  data-action="show-heatmap-detail" data-friendly-date="${day.friendlyDate}" data-done-count="${day.doneCount}" data-total-count="${day.totalCount}" data-pct="${day.pct}"></div>`;
              }).join('')}
            </div>
          `).join('');

          // Auto-scroll to latest week after render
          setTimeout(() => {
            const el = document.getElementById('profile-heatmap-container');
            if (el) el.scrollLeft = el.scrollWidth;
          }, 60);

          // Accurate Performance Insights & Weekly Consistency Pattern
          // 1. Identify active tracking days so 52 past inactive weeks do not dilute averages
          let earliestActiveDate = null;
          for (let i = 0; i < dayRecords.length; i++) {
            if (dayRecords[i].doneCount > 0 || (dayRecords[i].totalCount > 0 && dayRecords[i].pct > 0)) {
              earliestActiveDate = dayRecords[i].cur;
              break;
            }
          }
          if (!earliestActiveDate) {
            const fallbackDate = new Date();
            fallbackDate.setDate(fallbackDate.getDate() - 14);
            earliestActiveDate = fallbackDate;
          }
          const sixtyDaysAgo = new Date();
          sixtyDaysAgo.setDate(sixtyDaysAgo.getDate() - 60);
          const effectiveStartDate = earliestActiveDate > sixtyDaysAgo ? earliestActiveDate : sixtyDaysAgo;
          const activeTrackedRecords = dayRecords.filter(d => d.cur >= effectiveStartDate);

          // Compute average completion rate per day of week (Mon..Sun)
          const dayAverages = DAY_NAMES.map(dayName => {
            const dayDates = activeTrackedRecords.filter(d => DAY_NAMES[(d.cur.getDay() + 6) % 7] === dayName);
            const meaningfulDays = dayDates.filter(d => d.totalCount > 0 || d.doneCount > 0);
            const targetDays = meaningfulDays.length > 0 ? meaningfulDays : dayDates;
            const avg = targetDays.length ? Math.round(targetDays.reduce((s, d) => s + d.pct, 0) / targetDays.length) : 0;
            return { day: dayName, avg, count: targetDays.length };
          });

          // Determine Best Day and Needs Work Day
          const bestDay = dayAverages.reduce((a, b) => b.avg > a.avg ? b : a, dayAverages[0]);
          const worstDay = dayAverages.reduce((a, b) => b.avg < a.avg ? b : a, dayAverages[0]);

          // Overall 30-day vs 7-day comparison
          const last7Pcts = getLast7DaysPct();
          const last7Avg = last7Pcts.length ? last7Pcts.reduce((a, b) => a + b, 0) / last7Pcts.length : 0;
          const last30 = [];
          for (let i = 29; i >= 0; i--) { const d = new Date(); d.setDate(d.getDate() - i); last30.push(dayPercent(fmtDate(d))); }
          const last30Avg = last30.reduce((a, b) => a + b, 0) / 30;
          const trendDiff = Math.round(last7Avg) - Math.round(last30Avg);
          const trend = trendDiff > 2 ? '📈 Improving' : trendDiff < -2 ? '📉 Declining' : '➡️ Stable';

          return `
    <div class="card section" id="profile-progress-section" data-no-swipe="true" style="scroll-margin-top:24px;">
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px;">
        <h2 class="stitle" style="margin:0;display:flex;align-items:center;gap:8px;">
          <span>📊</span> Habit Activity Calendar
        </h2>
        <span style="font-family:var(--mono);font-size:10.5px;color:var(--muted);background:rgba(255,255,255,0.04);padding:3px 8px;border-radius:6px;border:1px solid rgba(255,255,255,0.08);">Last 53 Weeks</span>
      </div>

      <!-- Codeforces-style Activity Summary Bar -->
      <div class="cf-summary-bar">
        <div><span class="cf-stat-val">${yearTotalDone}</span> habits completed in the last year</div>
        <div style="opacity:0.35;">•</div>
        <div><span class="cf-stat-accent">${activeDays}</span> active days</div>
        <div style="opacity:0.35;">•</div>
        <div>Longest streak: <span class="cf-stat-gold">${longestStreak} days</span></div>
        <div style="opacity:0.35;">•</div>
        <div>Current streak: <span class="cf-stat-accent">${currentStreak} days</span></div>
      </div>

      <!-- Scrollable Calendar Area -->
      <div class="heatmap-container" id="profile-heatmap-container" data-no-swipe="true">
        <div style="width:max-content;padding:4px 2px;">
          <!-- Months Header Row -->
          <div style="display:flex;margin-left:28px;margin-bottom:6px;height:14px;position:relative;pointer-events:none;">
            ${monthHeaderHtml}
          </div>

          <!-- Calendar Body: Left Weekdays + 53 Columns Grid -->
          <div style="display:flex;gap:6px;align-items:flex-start;">
            <!-- Weekday Labels (Mon, Wed, Fri) aligned to cells -->
            <div style="display:flex;flex-direction:column;gap:3.5px;width:22px;font-family:var(--mono);font-size:9px;color:var(--muted);text-align:right;user-select:none;padding-top:1px;">
              <div style="height:12px;line-height:12px;">Mon</div>
              <div style="height:12px;line-height:12px;"></div>
              <div style="height:12px;line-height:12px;">Wed</div>
              <div style="height:12px;line-height:12px;"></div>
              <div style="height:12px;line-height:12px;">Fri</div>
              <div style="height:12px;line-height:12px;"></div>
              <div style="height:12px;line-height:12px;">Sun</div>
            </div>

            <!-- Heatmap Grid -->
            <div class="heatmap-grid">
              ${heatmapHtml}
            </div>
          </div>
        </div>
      </div>

      <!-- Legend & Tip -->
      <div class="heatmap-legend" style="display:flex;justify-content:space-between;align-items:center;margin-top:10px;font-family:var(--mono);font-size:10px;color:var(--muted);">
        <div style="font-size:10px;color:var(--muted);display:flex;align-items:center;gap:4px;">
          <span>💡</span> Tap any square to view details
        </div>
        <div style="display:flex;align-items:center;gap:6px;">
          <span>Less</span>
          <div class="heatmap-legend-cells">
            <div class="heatmap-cell level-0" style="width:12px;height:12px;border-radius:2.5px;"></div>
            <div class="heatmap-cell level-1" style="width:12px;height:12px;border-radius:2.5px;"></div>
            <div class="heatmap-cell level-2" style="width:12px;height:12px;border-radius:2.5px;"></div>
            <div class="heatmap-cell level-3" style="width:12px;height:12px;border-radius:2.5px;"></div>
            <div class="heatmap-cell level-4" style="width:12px;height:12px;border-radius:2.5px;"></div>
          </div>
          <span>More</span>
        </div>
      </div>
    </div>
    <div class="card section">
      <h2 class="stitle">Performance Insights</h2>
      <div class="insight-grid">
        <div class="insight-card">
          <div class="insight-card-label">Best Day</div>
          <div class="insight-card-value" style="color:var(--accent);">🏆 ${bestDay.day}</div>
          <div class="insight-card-sub">Avg ${bestDay.avg}% completion</div>
        </div>
        <div class="insight-card">
          <div class="insight-card-label">Needs Work</div>
          <div class="insight-card-value" style="color:var(--danger);">⚠️ ${worstDay.day}</div>
          <div class="insight-card-sub">Avg ${worstDay.avg}% completion</div>
        </div>
        <div class="insight-card">
          <div class="insight-card-label">Trend (7-day)</div>
          <div class="insight-card-value" style="font-size:14px;">${trend}</div>
          <div class="insight-card-sub">${Math.round(last7Avg)}% vs ${Math.round(last30Avg)}% (30d)</div>
        </div>
        <div class="insight-card">
          <div class="insight-card-label">Total Completed</div>
          <div class="insight-card-value" style="color:var(--violet);">${getAllTimeDone()}</div>
          <div class="insight-card-sub">All-time habits done</div>
        </div>
      </div>
      <div style="margin-top:16px;">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
          <div style="font-family:var(--mono);font-size:10.5px;color:var(--muted);text-transform:uppercase;letter-spacing:0.04em;">Weekly Consistency Pattern</div>
          <div style="font-size:11px;color:var(--muted);font-family:var(--mono);">Best: <b style="color:var(--gold);">${bestDay.day} (${bestDay.avg}%)</b></div>
        </div>
        <div style="display:flex;gap:6px;align-items:flex-end;height:84px;background:rgba(255,255,255,0.02);padding:10px 8px 6px;border-radius:12px;border:1px solid rgba(255,255,255,0.05);">
          ${dayAverages.map(d => {
            const isBest = d.day === bestDay.day && d.avg > 0;
            const barHeightPct = Math.max(d.avg, d.avg > 0 ? 8 : 4);
            const bgGrad = isBest
              ? 'linear-gradient(to top, var(--ember), #fbbf24)'
              : d.avg > 0
                ? 'linear-gradient(to top, var(--accent), #34d399)'
                : 'rgba(255,255,255,0.12)';
            return `<div style="flex:1;display:flex;flex-direction:column;align-items:center;height:100%;gap:4px;" title="${d.day}: ${d.avg}% avg completion">
              <div style="font-family:var(--mono);font-size:8.5px;color:${isBest ? 'var(--gold)' : 'var(--muted)'};font-weight:${isBest ? '800' : '600'};height:12px;line-height:12px;">${d.avg}%</div>
              <div style="flex:1;width:100%;max-width:32px;display:flex;align-items:flex-end;background:rgba(255,255,255,0.04);border-radius:4px;overflow:hidden;padding:1px;">
                <div style="width:100%;background:${bgGrad};border-radius:3px;height:${barHeightPct}%;transition:height 0.4s cubic-bezier(0.4,0,0.2,1);box-shadow:${isBest ? '0 0 10px rgba(251,191,36,0.35)' : 'none'};"></div>
              </div>
              <div style="font-family:var(--mono);font-size:8.5px;color:${isBest ? 'var(--ink)' : 'var(--muted)'};font-weight:${isBest ? '800' : '500'};">${d.day}${isBest ? '⭐' : ''}</div>
            </div>`;
          }).join('')}
        </div>
      </div>
    </div>`;
        }

        // =============================================
        // PRO PAGE (Share + Themes + Referral)
        // =============================================
        function renderProPage() {
          const bestStreak = getBestStreak();
          const allDone = getAllTimeDone();
          const topHabits = habits.slice(0, 3).map(h => h.name);

          // Share card preview
          const shareCard = `
    <div class="card section">
      <h2 class="stitle">Share Your Streak</h2>
      <div class="share-card-preview" id="share-preview">
        <div class="share-card-logo">HabbitTracker</div>
        <div class="share-card-streak">${bestStreak}</div>
        <div class="share-card-label">🔥 Day Streak</div>
        <div class="share-card-habits">
          ${topHabits.map(h => `<span class="share-habit-pill">${esc(h)}</span>`).join('')}
        </div>
        <div style="margin-top:12px;font-family:var(--mono);font-size:10px;color:rgba(255,255,255,0.4);">${allDone} habits completed all-time</div>
      </div>
      <div class="share-actions">
        <button class="share-btn copy" data-action="copy-streak-text">📋 Copy Text</button>
        <button class="share-btn whatsapp" data-action="share-whatsapp">💬 Share</button>
        ${isPro() ? `<button class="share-btn referral" data-action="scroll-to" data-scroll-target="referral-section">🎁 Referral</button>` : ''}
      </div>
    </div>`;

          // Referral section
          const referralSection = `
    <div class="card section" id="referral-section">
      <h2 class="stitle">Referral Program <span style="font-size:10px;color:var(--ember);font-weight:700;">● Upcoming</span></h2>
      <div style="text-align:center;padding:24px 16px;">
        <div style="font-size:40px;margin-bottom:10px;">🎁</div>
        <div style="font-size:16px;font-weight:800;color:var(--ink);margin-bottom:6px;">Invite Friends & Earn Rewards (Upcoming)</div>
        <div style="font-size:13px;color:var(--muted);max-width:340px;margin:0 auto 16px;line-height:1.5;">Our referral system is currently in development. You will soon be able to invite friends and earn free premium features and badges!</div>
        <button class="pro-upgrade-btn" data-action="show-pricing-modal" style="display:inline-flex;align-items:center;gap:6px;margin:0 auto;">🚀 View Upcoming Roadmap</button>
      </div>
    </div>`;

          // Plan status
          const planStatus = `
    <div class="card section">
      <h2 class="stitle">Application Edition</h2>
      <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:12px;">
        <div>
          <div style="font-size:17px;font-weight:800;color:var(--ink);">HabbitTracker Standard Edition</div>
          <div style="font-size:12.5px;color:var(--muted);margin-top:4px;">Core tracking active • Premium AI & Analytics Tier (Upcoming)</div>
        </div>
        <button class="pro-upgrade-btn" data-action="show-pricing-modal" style="display:inline-flex;align-items:center;gap:6px;">🚀 Upcoming Roadmap</button>
      </div>
    </div>`;

          return `${planStatus}${shareCard}${referralSection}`;
        }

        function copyStreakText() {
          const bestStreak = getBestStreak();
          const allDone = getAllTimeDone();
          const text = `🔥 I'm on a ${bestStreak}-day habit streak!\n📊 ${allDone} habits completed all-time.\n\nBuilding better habits with HabbitTracker. Join me! 💪`;
          navigator.clipboard.writeText(text).then(() => showToast('📋 Copied to clipboard!', 2000)).catch(() => showToast('Copy manually from the text.'));
        }

        function shareWhatsApp() {
          const bestStreak = getBestStreak();
          const text = encodeURIComponent(`🔥 I'm on a ${bestStreak}-day habit streak with HabbitTracker! Building better habits every day. 💪`);
          window.open(`https://wa.me/?text=${text}`, '_blank');
        }

        function copyReferralCode() {
          navigator.clipboard.writeText(referralCode).then(() => showToast('✅ Referral code copied!', 2000)).catch(() => { });
        }

        // =============================================
        // ACCOUNT & LOGIN DASHBOARD
        // =============================================
        function togglePasswordVisibility(inputId, btn) {
          const input = document.getElementById(inputId);
          if (!input) return;
          if (input.type === 'password') {
            input.type = 'text';
            btn.innerHTML = `<svg style="width:18px;height:18px;" fill="none" stroke="currentColor" stroke-width="1.8" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l18 18" /></svg>`;
            btn.style.color = 'var(--ember)';
            btn.title = 'Hide Password';
          } else {
            input.type = 'password';
            btn.innerHTML = `<svg style="width:18px;height:18px;" fill="none" stroke="currentColor" stroke-width="1.8" viewBox="0 0 24 24"><path d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" stroke-linecap="round" stroke-linejoin="round"></path><path d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" stroke-linecap="round" stroke-linejoin="round"></path></svg>`;
            btn.style.color = 'var(--muted)';
            btn.title = 'Show Password';
          }
        }

        async function triggerManualSync() {
          await syncWithGoogleDrive();
        }

        // =============================================
        // USER PROFILE EDITING LOGIC
        // =============================================
        let tempAvatarPhoto = null;

        async function loadUserProfile() {
          const token = getAuthToken();
          if (!token || !currentUser || token.startsWith('offline_')) return;
          try {
            const res = await fetch(`${API_BASE}/api/user/profile`, {
              headers: { 'Authorization': `Bearer ${token}` }
            });
            if (res.ok) {
              const data = await res.json();
              if (data && data.success) {
                // Merge safely so server empty/null values never overwrite existing valid local data
                userProfile = {
                  fullName: (data.fullName !== undefined && data.fullName !== null && data.fullName !== '') ? data.fullName : (userProfile.fullName || ''),
                  className: (data.className !== undefined && data.className !== null && data.className !== '') ? data.className : (userProfile.className || ''),
                  email: (data.email !== undefined && data.email !== null && data.email !== '') ? data.email : (userProfile.email || ''),
                  bloodGroup: (data.bloodGroup !== undefined && data.bloodGroup !== null && data.bloodGroup !== '') ? data.bloodGroup : (userProfile.bloodGroup || ''),
                  photo: (data.photo !== undefined && data.photo !== null && data.photo !== '') ? data.photo : (userProfile.photo || '')
                };
                localStorage.setItem(STORAGE_PROFILE_KEY, JSON.stringify(userProfile));
                localStorage.setItem('habbittracker_profile', JSON.stringify(userProfile));
                if (data.username && data.username !== currentUser) {
                  currentUser = data.username;
                  localStorage.setItem(STORAGE_USER_KEY, currentUser);
                  localStorage.setItem('currentUser', currentUser);
                }
                if (weeklyMeta && userProfile.fullName) {
                  weeklyMeta.profileName = userProfile.fullName;
                  localStorage.setItem(STORAGE_META_KEY, JSON.stringify(weeklyMeta));
                }
              }
            }
          } catch (err) {
            console.warn('Could not load user profile from server:', err);
          }
        }

        function openEditProfileModal() {
          if (!currentUser) {
            showLoginModal();
            return;
          }
          const modal = document.getElementById('edit-profile-modal');
          if (!modal) return;

          // Always ensure latest saved profile is loaded from localStorage
          try {
            const savedProf = JSON.parse(localStorage.getItem(STORAGE_PROFILE_KEY) || localStorage.getItem('habbittracker_profile') || '{}');
            if (savedProf && typeof savedProf === 'object') {
              userProfile = Object.assign({}, userProfile, savedProf);
            }
          } catch (_) {}

          const nameEl = document.getElementById('edit-profile-fullname');
          const userEl = document.getElementById('edit-profile-username');
          const emailEl = document.getElementById('edit-profile-email');
          const classEl = document.getElementById('edit-profile-class');
          const bloodEl = document.getElementById('edit-profile-blood');
          const currPassEl = document.getElementById('edit-profile-current-pass');
          const newPassEl = document.getElementById('edit-profile-new-pass');

          if (nameEl) nameEl.value = userProfile.fullName || (weeklyMeta && weeklyMeta.profileName) || '';
          if (userEl) userEl.value = currentUser || '';
          if (emailEl) emailEl.value = userProfile.email || '';
          if (classEl) classEl.value = userProfile.className || '';
          if (bloodEl) bloodEl.value = userProfile.bloodGroup || '';
          if (currPassEl) currPassEl.value = '';
          if (newPassEl) newPassEl.value = '';

          tempAvatarPhoto = null;
          updateAvatarPreviewDisplay(userProfile.photo);

          modal.classList.add('active');
          modal.setAttribute('aria-hidden', 'false');
        }

        function closeEditProfileModal() {
          const modal = document.getElementById('edit-profile-modal');
          if (!modal) return;
          modal.classList.remove('active');
          modal.setAttribute('aria-hidden', 'true');
        }

        function updateAvatarPreviewDisplay(photoUrl) {
          const previewEl = document.getElementById('edit-avatar-preview');
          if (!previewEl) return;
          previewEl.innerHTML = '';
          const safeSrc = safeAvatarSrc(photoUrl);
          if (safeSrc) {
            const img = document.createElement('img');
            img.src = safeSrc;
            img.style.cssText = 'width:100%;height:100%;object-fit:cover;border-radius:50%;';
            img.alt = 'Avatar';
            previewEl.appendChild(img);
          } else {
            previewEl.textContent = (currentUser || 'U').charAt(0).toUpperCase();
          }
        }

        function handleProfilePhotoSelect(event) {
          const file = event.target.files && event.target.files[0];
          if (!file) return;
          if (!/^image\/(?:png|jpeg|jpg|webp)$/i.test(file.type || '')) {
            showToast('⚠️ Only PNG, JPEG, or WebP images are supported for avatars.');
            return;
          }
          if (file.size > 12 * 1024 * 1024) {
            showToast('⚠️ Image size exceeds 12MB. Please choose a smaller photo.');
            return;
          }
          const reader = new FileReader();
          reader.onload = function (e) {
            const img = new Image();
            img.onload = function () {
              try {
                const canvas = document.createElement('canvas');
                const maxDim = 320;
                canvas.width = maxDim;
                canvas.height = maxDim;
                const ctx = canvas.getContext('2d');
                const minSide = Math.min(img.width, img.height);
                const startX = (img.width - minSide) / 2;
                const startY = (img.height - minSide) / 2;
                ctx.drawImage(img, startX, startY, minSide, minSide, 0, 0, maxDim, maxDim);
                tempAvatarPhoto = canvas.toDataURL('image/jpeg', 0.86);
                updateAvatarPreviewDisplay(tempAvatarPhoto);
              } catch (err) {
                showToast('⚠️ Could not process image safely. Please try a different photo.');
              }
            };
            img.onerror = function () {
              showToast('⚠️ Invalid or unsupported image file. Please choose a PNG, JPEG, or WebP photo.');
            };
            img.src = e.target.result;
          };
          reader.readAsDataURL(file);
        }

        function removeProfilePhoto() {
          tempAvatarPhoto = '';
          updateAvatarPreviewDisplay('');
        }

        async function handleEditProfileSubmit(e) {
          if (e) e.preventDefault();
          const token = getAuthToken();
          if (!currentUser) {
            showToast('⚠️ Please log in to edit your profile.');
            return;
          }

          const nameEl = document.getElementById('edit-profile-fullname');
          const userEl = document.getElementById('edit-profile-username');
          const emailEl = document.getElementById('edit-profile-email');
          const classEl = document.getElementById('edit-profile-class');
          const bloodEl = document.getElementById('edit-profile-blood');
          const currPassEl = document.getElementById('edit-profile-current-pass');
          const newPassEl = document.getElementById('edit-profile-new-pass');
          const saveBtn = document.getElementById('edit-profile-save-btn');

          const fullName = nameEl ? nameEl.value.trim() : '';
          const newUsername = userEl ? userEl.value.trim().toLowerCase() : '';
          const newEmail = emailEl ? emailEl.value.trim() : '';
          const className = classEl ? classEl.value.trim() : '';
          const bloodGroup = bloodEl ? bloodEl.value.trim() : '';
          const currentPassword = currPassEl ? currPassEl.value.trim() : '';
          const newPassword = newPassEl ? newPassEl.value.trim() : '';

          // Frontend Validations
          if (!newUsername) {
            showToast('⚠️ Username cannot be empty.');
            return;
          }
          const usernameRegex = /^[a-z0-9_]{3,20}$/;
          if (!usernameRegex.test(newUsername)) {
            showToast('⚠️ Username must be 3-20 lowercase letters, numbers, or underscores.');
            return;
          }

          if (newEmail && (!newEmail.includes('@') || !newEmail.includes('.'))) {
            showToast('⚠️ Please enter a valid email address.');
            return;
          }

          if (newPassword && newPassword.length < 6) {
            showToast('⚠️ New password must be at least 6 characters long.');
            return;
          }

          // 1. Immediately update Local-First state so user changes never fail or get lost
          userProfile = {
            fullName: fullName,
            className: className,
            email: newEmail,
            bloodGroup: bloodGroup,
            photo: (tempAvatarPhoto !== null) ? tempAvatarPhoto : (userProfile.photo || '')
          };
          localStorage.setItem(STORAGE_PROFILE_KEY, JSON.stringify(userProfile));
          localStorage.setItem('habbittracker_profile', JSON.stringify(userProfile));

          if (newUsername) {
            currentUser = newUsername;
            localStorage.setItem(STORAGE_USER_KEY, currentUser);
            localStorage.setItem('currentUser', currentUser);
          }
          if (weeklyMeta) {
            weeklyMeta.profileName = userProfile.fullName || currentUser;
            localStorage.setItem(STORAGE_META_KEY, JSON.stringify(weeklyMeta));
          }

          // Trigger Firestore user sync if available
          if (typeof firestoreSyncUserData === 'function') {
            firestoreSyncUserData().catch(console.error);
          }

          // Construct payload cleanly - only send password fields if user actually entered a new password
          const payload = {
            fullName,
            className,
            username: newUsername,
            email: newEmail,
            bloodGroup
          };
          if (tempAvatarPhoto !== null) {
            payload.photo = tempAvatarPhoto;
          }
          if (newPassword && newPassword.length >= 6) {
            payload.newPassword = newPassword;
            if (currentPassword) {
              payload.currentPassword = currentPassword;
            }
          }

          if (saveBtn) {
            saveBtn.disabled = true;
            saveBtn.innerHTML = `<span class="spinner" style="display:inline-block;width:12px;height:12px;border:2px solid #fff;border-top-color:transparent;border-radius:50%;animation:spin 0.6s linear infinite;margin-right:6px;"></span> Saving...`;
          }

          // 2. Gracefully attempt backend sync if auth token is present
          let backendError = null;
          if (token && !token.startsWith('offline_')) {
            try {
              const controller = new AbortController();
              const timeoutId = setTimeout(() => controller.abort(), 4500);

              const res = await fetch(`${API_BASE}/api/user/profile`, {
                method: 'PUT',
                headers: {
                  'Content-Type': 'application/json',
                  'Authorization': `Bearer ${token}`
                },
                body: JSON.stringify(payload),
                signal: controller.signal
              });
              clearTimeout(timeoutId);

              const data = await res.json().catch(() => ({}));
              if (res.ok && data && data.success) {
                if (data.user) {
                  userProfile.fullName = data.user.fullName !== undefined ? data.user.fullName : userProfile.fullName;
                  userProfile.className = data.user.className !== undefined ? data.user.className : userProfile.className;
                  userProfile.email = data.user.email !== undefined ? data.user.email : userProfile.email;
                  userProfile.bloodGroup = data.user.bloodGroup !== undefined ? data.user.bloodGroup : userProfile.bloodGroup;
                  userProfile.photo = data.user.photo !== undefined ? data.user.photo : userProfile.photo;
                  localStorage.setItem(STORAGE_PROFILE_KEY, JSON.stringify(userProfile));
                  localStorage.setItem('habbittracker_profile', JSON.stringify(userProfile));
                  if (data.user.username) {
                    currentUser = data.user.username;
                    localStorage.setItem(STORAGE_USER_KEY, currentUser);
                    localStorage.setItem('currentUser', currentUser);
                  }
                  if (data.token) {
                    token = data.token;
                    localStorage.setItem('habbittracker_token', data.token);
                    localStorage.setItem(STORAGE_TOKEN_KEY, data.token);
                  }
                }
              } else {
                backendError = (data && data.error) ? data.error : 'Server could not update profile.';
              }
            } catch (netErr) {
              console.warn('Profile saved locally; remote sync deferred or offline:', netErr);
            }
          }

          if (saveBtn) {
            saveBtn.disabled = false;
            saveBtn.innerHTML = 'Save Changes';
          }

          if (backendError) {
            showToast(`⚠️ Saved on device, but server note: ${backendError}`);
          } else {
            showToast('🎉 Profile updated successfully!');
          }
          closeEditProfileModal();
          render();
        }

        // =============================================
        // FRIENDS & SOCIAL LOGIC (STRICT PRIVACY)
        // =============================================
        let cachedFriends = [];
        let cachedFriendRequests = [];
        let cachedOutgoingRequests = new Set();
        let cachedOutgoingRequestsList = [];
        let cachedLeaderboard = [];
        let isSocialLoading = false;
        let socialLoadError = null;
        let leaderboardLoadError = null;
        let friendSearchResults = [];
        let friendSearchQuery = '';
        let friendSearchDebounceTimer = null;
        let isSearchingFriends = false;
        let friendSearchError = null;

        let activeChatFriend = null;
        let lastRenderedChatKey = '';
        let directChatInterval = null;
        let msgLongPressTimer = null;
        let msgLongPressStart = null;
        let isPointerDownOnMsgAction = false;
        let pointerDownClearTimer = null;
        let deferredChatRenderNeeded = false;

        function clearMsgLongPress() {
          if (msgLongPressTimer) {
            clearTimeout(msgLongPressTimer);
            msgLongPressTimer = null;
          }
          msgLongPressStart = null;
        }

        // Right-click, pointerdown guard, & long-press (touch) message action menu listeners
        document.addEventListener("contextmenu", (e) => {
          const row = e.target && e.target.closest ? e.target.closest(".chat-msg-row[data-msg-id]") : null;
          if (!row) return;
          const mid = row.getAttribute("data-msg-id");
          const msg = activeChatMessages.find(m => m && m.id === mid);
          if (!msg || msg.deletedForEveryone) return;
          e.preventDefault();
          openMessageActionMenu(mid, row.querySelector(".chat-msg-more-btn") || row);
        });

        document.addEventListener("pointerdown", (e) => {
          const moreBtn = e.target && e.target.closest ? e.target.closest(".chat-msg-more-btn") : null;
          if (!moreBtn) return;
          isPointerDownOnMsgAction = true;
          if (pointerDownClearTimer) clearTimeout(pointerDownClearTimer);
          pointerDownClearTimer = setTimeout(() => {
            isPointerDownOnMsgAction = false;
            pointerDownClearTimer = null;
            if (deferredChatRenderNeeded && activeChatFriend) {
              deferredChatRenderNeeded = false;
              renderDirectMessages(activeChatMessages);
            }
          }, 450);
        }, true);

        const finishMsgPointer = () => {
          if (!isPointerDownOnMsgAction) return;
          setTimeout(() => {
            isPointerDownOnMsgAction = false;
            if (pointerDownClearTimer) { clearTimeout(pointerDownClearTimer); pointerDownClearTimer = null; }
            if (deferredChatRenderNeeded && activeChatFriend) {
              deferredChatRenderNeeded = false;
              renderDirectMessages(activeChatMessages);
            }
          }, 80);
        };
        document.addEventListener("pointerup", finishMsgPointer, true);
        document.addEventListener("pointercancel", finishMsgPointer, true);

        document.addEventListener("touchstart", (e) => {
          if (e.target && e.target.closest && e.target.closest(".chat-msg-more-btn, .chat-reaction-chip, button, a, input")) {
            clearMsgLongPress();
            return;
          }
          const row = e.target && e.target.closest ? e.target.closest(".chat-msg-row[data-msg-id]") : null;
          if (!row) return;
          const t = e.touches && e.touches[0];
          msgLongPressStart = t ? { x: t.clientX, y: t.clientY } : null;
          const mid = row.getAttribute("data-msg-id");
          clearMsgLongPress();
          msgLongPressTimer = setTimeout(() => {
            msgLongPressTimer = null;
            msgLongPressStart = null;
            openMessageActionMenu(mid, row.querySelector(".chat-msg-more-btn") || row);
          }, 500);
        }, { passive: true });
        document.addEventListener("touchend", clearMsgLongPress, { passive: true });
        document.addEventListener("touchcancel", clearMsgLongPress, { passive: true });
        document.addEventListener("touchmove", (e) => {
          if (!msgLongPressTimer) return;
          const t = e.touches && e.touches[0];
          if (!t || !msgLongPressStart || Math.hypot(t.clientX - msgLongPressStart.x, t.clientY - msgLongPressStart.y) > 8) {
            clearMsgLongPress();
          }
        }, { passive: true });

        function updateFriendsBadge() {
          const count = Array.isArray(cachedFriendRequests) ? cachedFriendRequests.length : 0;
          const badgeEl = document.getElementById('profile-friends-incoming-badge');
          if (badgeEl) {
            badgeEl.textContent = count;
            badgeEl.style.display = count > 0 ? 'inline-block' : 'none';
          }
          const sectionBadgeEl = document.getElementById('section-friends-incoming-badge');
          if (sectionBadgeEl) {
            sectionBadgeEl.textContent = `${count} incoming`;
            sectionBadgeEl.style.display = count > 0 ? 'inline-block' : 'none';
          }
        }

        async function loadSocialData(silent = false) {
          const token = getAuthToken();
          if (!currentUser || !token) return;
          isSocialLoading = true;
          socialLoadError = null;
          leaderboardLoadError = null;
          if (!silent && (activeTab === 'account' || activeTab === 'friends')) {
            render();
          }
          try {
            const [fRes, reqRes, lRes] = await Promise.allSettled([
              apiFetch('/api/friends'),
              apiFetch('/api/friends/requests'),
              apiFetch('/api/leaderboard'),
              refreshConversationsSummary()
            ]);

            if (fRes.status === 'fulfilled' && fRes.value.ok) {
              const data = await fRes.value.json().catch(() => ({}));
              cachedFriends = Array.isArray(data.friends) ? data.friends : [];
              socialLoadError = null;
            } else {
              socialLoadError = 'Unable to load friends list. Please check your connection and try again.';
            }

            if (reqRes.status === 'fulfilled' && reqRes.value.ok) {
              const reqData = await reqRes.value.json().catch(() => ({}));
              cachedFriendRequests = Array.isArray(reqData.incoming) ? reqData.incoming : (Array.isArray(reqData.requests) ? reqData.requests : []);
              const outList = Array.isArray(reqData.outgoing) ? reqData.outgoing : [];
              cachedOutgoingRequests = new Set(outList.map(u => (u.username || '').toLowerCase()));
              cachedOutgoingRequestsList = outList;
              updateFriendsBadge();
            }

            if (lRes.status === 'fulfilled' && lRes.value.ok) {
              const lData = await lRes.value.json().catch(() => ({}));
              cachedLeaderboard = Array.isArray(lData.leaderboard) ? lData.leaderboard : [];
              leaderboardLoadError = null;
            } else {
              leaderboardLoadError = 'Unable to load leaderboard. Please check your connection and try again.';
            }

            if (!silent && (activeTab === 'account' || activeTab === 'friends')) {
              render();
            }
          } catch (err) {
            socialLoadError = 'Connection failed. Please check your network.';
            leaderboardLoadError = 'Connection failed. Please check your network.';
            if (!silent) console.error('Failed to load social data:', err);
          } finally {
            isSocialLoading = false;
            if (!silent && (activeTab === 'account' || activeTab === 'friends')) {
              render();
            }
          }
        }

        async function loadFriendsList() {
          return loadSocialData(false);
        }

        async function loadLeaderboard() {
          return loadSocialData(false);
        }

        function renderFriendsLeaderboard() {
          if (!currentUser) return '';

          if (isSocialLoading && (!cachedLeaderboard || cachedLeaderboard.length === 0)) {
            return `
      <div class="leaderboard-container" style="width:100%;box-sizing:border-box;padding:24px 16px;text-align:center;">
        <div style="font-size:24px;margin-bottom:8px;animation:spin 1s linear infinite;display:inline-block;">🔄</div>
        <div style="font-size:14px;font-weight:700;color:var(--ink);">Loading Consistency League...</div>
        <div style="font-size:12px;color:var(--muted);margin-top:4px;">Calculating habit streaks and completion rankings...</div>
      </div>`;
          }

          if (leaderboardLoadError && (!cachedLeaderboard || cachedLeaderboard.length === 0)) {
            return `
      <div class="leaderboard-container" style="width:100%;box-sizing:border-box;padding:20px;text-align:center;border:1px solid rgba(255,90,54,0.3);background:rgba(255,90,54,0.04);border-radius:var(--radius-lg);">
        <div style="font-size:24px;margin-bottom:6px;">⚠️</div>
        <div style="font-size:14px;font-weight:700;color:var(--ink);">Leaderboard Unavailable</div>
        <div style="font-size:12px;color:var(--muted);margin:4px auto 12px;max-width:320px;">${esc(leaderboardLoadError)}</div>
        <button data-action="load-leaderboard" class="btn btn-secondary" style="padding:6px 16px;font-size:12px;font-weight:700;color:var(--ember);border:1px solid rgba(255,90,54,0.3);border-radius:var(--radius-md);">
          🔄 Retry
        </button>
      </div>`;
          }

          if (!cachedLeaderboard || cachedLeaderboard.length === 0) {
            return `
      <div class="leaderboard-container" style="width:100%;box-sizing:border-box;padding:24px 16px;text-align:center;border:1px solid rgba(255,255,255,0.08);background:rgba(255,255,255,0.02);border-radius:var(--radius-lg);">
        <div style="font-size:32px;margin-bottom:8px;">🏆</div>
        <div style="font-size:15px;font-weight:800;color:var(--ink);">Friends Consistency League</div>
        <div style="font-size:12px;color:var(--muted);max-width:360px;margin:6px auto 14px;line-height:1.5;">
          No consistency rankings yet! Add friends and complete daily habit streaks to compete on the weekly leaderboard.
        </div>
        <button data-action="focus-inline-friend-search" class="btn btn-primary" style="padding:7px 16px;font-size:12px;font-weight:700;background:var(--ember);border-radius:var(--radius-md);">
          + Add Friends to Compete
        </button>
      </div>`;
          }

          const top3 = cachedLeaderboard.slice(0, 3);
          const podiumHtml = top3.map((item, idx) => {
            const initial = (item.username || 'U').charAt(0).toUpperCase();
            const avatar = renderAvatarHtml(item.photo, item.username, 'width:28px;height:28px;border-radius:50%;object-fit:cover;', initial);
            return `
        <div class="podium-card rank-${idx + 1}" style="padding:10px 8px;flex:1;min-width:0;box-sizing:border-box;">
          <div class="podium-badge" style="font-size:22px;">${esc(item.badge || (idx === 0 ? '🥇' : (idx === 1 ? '🥈' : '🥉')))}</div>
          <div class="podium-name" style="font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;width:100%;">${esc(item.fullName || item.username)}</div>
          <div style="font-size:10px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;width:100%;">@${esc(item.username)}</div>
          <div style="font-size:11px;color:var(--ember);font-weight:700;margin-top:2px;">🔥 ${Number(item.highestStreak) || 0}d</div>
          <div class="podium-score" style="font-size:11px;">${Number(item.score) || 0}</div>
        </div>`;
          }).join('');

          const rowsHtml = cachedLeaderboard.map(item => {
            const isMe = item.isCurrentUser;
            const initial = (item.username || 'U').charAt(0).toUpperCase();
            const avatar = renderAvatarHtml(item.photo, item.username, 'width:22px;height:22px;border-radius:50%;object-fit:cover;', initial);
            return `
        <tr class="leaderboard-row ${isMe ? 'current-user' : ''}">
          <td class="leaderboard-cell" style="font-weight:800;font-size:14px;text-align:center;padding:7px 2px;">
            ${esc(item.badge || '')}
          </td>
          <td class="leaderboard-cell" style="padding:7px 4px;">
            <div style="display:flex;align-items:center;gap:6px;min-width:0;">
              <div style="width:22px;height:22px;border-radius:50%;background:linear-gradient(135deg,var(--ember),var(--tide));display:flex;align-items:center;justify-content:center;color:#fff;font-size:11px;font-weight:800;overflow:hidden;flex-shrink:0;">
                ${avatar}
              </div>
              <div style="min-width:0;flex:1;">
                <div style="font-weight:700;color:var(--ink);font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
                  ${esc(item.fullName || item.username)} ${isMe ? '<span style="font-size:9px;background:rgba(255,90,54,0.2);color:var(--ember);padding:1px 4px;border-radius:4px;margin-left:2px;">YOU</span>' : ''}
                </div>
                <div style="font-size:10px;color:var(--muted);font-family:var(--mono);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">@${esc(item.username)}</div>
              </div>
            </div>
          </td>
          <td class="leaderboard-cell" style="font-size:11.5px;color:var(--ember);font-weight:700;white-space:nowrap;padding:7px 4px;">
            🔥 ${Number(item.highestStreak) || 0}d
          </td>
          <td class="leaderboard-cell" style="font-size:11.5px;color:var(--tide);font-weight:700;white-space:nowrap;padding:7px 4px;">
            ${Number(item.completionRate) || 0}%
          </td>
          <td class="leaderboard-cell" style="font-size:12px;font-weight:900;color:var(--gold);text-align:right;font-family:var(--mono);padding:7px 6px;">
            ${Number(item.score) || 0}
          </td>
        </tr>`;
          }).join('');

          return `
      <!-- Phase Y: Friends Consistency Leaderboard -->
      <div class="leaderboard-container" style="width:100%;box-sizing:border-box;overflow:hidden;">
        <div class="leaderboard-header" style="flex-wrap:wrap;gap:8px;">
          <div style="flex:1;min-width:200px;">
            <div style="display:flex;align-items:center;gap:6px;">
              ${svgIcon('trophy', 'ui-icon-sm')}
              <h2 style="font-size:16px;font-weight:700;color:var(--ink);margin:0;">Weekly Standings</h2>
            </div>
            <div style="font-size:12px;color:var(--ink-muted);margin-top:2px;">
              Ranked by habit streaks, completion rate, and consistency.
            </div>
          </div>
        </div>

        <div style="width:100%;overflow:hidden;box-sizing:border-box;">
          <table class="leaderboard-table" style="width:100%;table-layout:fixed;border-collapse:separate;border-spacing:0 5px;">
            <colgroup>
              <col style="width:26px;">
              <col style="width:auto;">
              <col style="width:54px;">
              <col style="width:42px;">
              <col style="width:48px;">
            </colgroup>
            <thead>
              <tr style="font-size:10px;font-weight:800;color:var(--muted);text-transform:uppercase;letter-spacing:0.04em;">
                <th style="padding:4px 2px;text-align:center;">#</th>
                <th style="padding:4px 4px;text-align:left;">Friend</th>
                <th style="padding:4px 4px;text-align:left;">Streak</th>
                <th style="padding:4px 4px;text-align:left;">Rate</th>
                <th style="padding:4px 6px;text-align:right;">Pts</th>
              </tr>
            </thead>
            <tbody>
              ${rowsHtml}
            </tbody>
          </table>
        </div>
      </div>`;
        }

        let popStateClosingDepth = 0;
        let pendingPopSuppressCount = 0;

        function popSheetHistoryIfOnTop(sheetName) {
          if (popStateClosingDepth > 0) return;
          if (typeof history === "undefined" || !history.state || history.state.sheet !== sheetName || !history.back) return;
          pendingPopSuppressCount++;
          try {
            history.back();
            setTimeout(() => {
              if (pendingPopSuppressCount > 0) pendingPopSuppressCount--;
            }, 150);
          } catch (_) {
            if (pendingPopSuppressCount > 0) pendingPopSuppressCount--;
          }
        }

        async function openDirectChatModal(friendUsername) {
          if (!currentUser) {
            showToast('Please sign in to chat with friends.');
            return;
          }
          activeChatFriend = friendUsername;
          const modal = document.getElementById('direct-chat-modal');
          if (!modal) return;

          const friendObj = cachedFriends.find(f => f.username.toLowerCase() === friendUsername.toLowerCase()) || { username: friendUsername };
          const nameEl = document.getElementById('direct-chat-friend-name');
          const subEl = document.getElementById('direct-chat-friend-sub');
          const avatarEl = document.getElementById('direct-chat-avatar');

          if (nameEl) nameEl.textContent = friendObj.fullName || friendObj.username;
          if (subEl) subEl.textContent = `@${friendObj.username} • Habit Partner`;
          if (avatarEl) {
            avatarEl.innerHTML = renderAvatarHtml(friendObj.photo, friendObj.username, '', (friendObj.username || 'U').charAt(0).toUpperCase());
          }

          modal.style.display = 'flex';
          modal.classList.add('active');
          modal.setAttribute('aria-hidden', 'false');
          if (typeof history !== 'undefined' && history.pushState && (!history.state || history.state.sheet !== 'chat')) {
            try { history.pushState({ tab: activeTab, sheet: 'chat' }, '', window.location.href); } catch (_) {}
          }

          await fetchDirectMessages(friendUsername);

          if (directChatInterval) clearInterval(directChatInterval);
          directChatInterval = setInterval(() => {
            if (activeChatFriend) fetchDirectMessages(activeChatFriend, true);
          }, 4000);

          setTimeout(() => {
            const input = document.getElementById('direct-chat-input');
            if (input) input.focus();
          }, 100);
        }

        function closeDirectChatModal() {
          const modal = document.getElementById('direct-chat-modal');
          if (modal) {
            modal.style.display = 'none';
            modal.classList.remove('active');
            modal.setAttribute('aria-hidden', 'true');
          }
          if (directChatInterval) {
            clearInterval(directChatInterval);
            directChatInterval = null;
          }
          flushPendingDeleteForMe();
          cancelChatComposerMode(false);
          closeMessageActionMenu(false, { skipHistoryPop: true });
          closeUnsendConfirmModal(false, { skipHistoryPop: true });
          closeMessageInfoModal(false, { skipHistoryPop: true });
          if (popStateClosingDepth > 0) {
            // If Back popped a _menuSlot entry onto the underlying 'chat' entry, pop the underlying 'chat' entry too so stack stays 1:1
            if (typeof history !== 'undefined' && history.state && history.state.sheet === 'chat' && history.back) {
              pendingPopSuppressCount++;
              try {
                history.back();
                setTimeout(() => { if (pendingPopSuppressCount > 0) pendingPopSuppressCount--; }, 150);
              } catch (_) {
                if (pendingPopSuppressCount > 0) pendingPopSuppressCount--;
              }
            }
          } else {
            popSheetHistoryIfOnTop('chat');
          }
          activeChatFriend = null;
          lastRenderedChatKey = "";
        }

        function openPrivacyInfoModal() {
          const modal = document.getElementById('privacy-info-modal');
          if (modal) {
            modal.style.display = 'flex';
            modal.classList.add('active');
            modal.setAttribute('aria-hidden', 'false');
          }
        }

        function closePrivacyInfoModal() {
          const modal = document.getElementById('privacy-info-modal');
          if (modal) {
            modal.style.display = 'none';
            modal.classList.remove('active');
            modal.setAttribute('aria-hidden', 'true');
          }
        }

        const SYSTEM_ACCOUNT_SET = new Set([
          'habit_coach',
          'alex_runner',
          'sarah_zen',
          'david_focus',
          'emma_reader',
          'habbittracker_team'
        ]);

        const COMMUNITY_SUGGESTED_USERS = [
          { username: 'habit_coach', fullName: 'Habit Coach AI & Community', bloodGroup: 'O+', streak: 21, isSystemAccount: true, role: 'system' },
          { username: 'alex_runner', fullName: 'Alex Rivera (Daily 5K)', bloodGroup: 'A+', streak: 14, isSystemAccount: true, role: 'system' },
          { username: 'sarah_zen', fullName: 'Sarah Chen (Mindfulness)', bloodGroup: 'B+', streak: 30, isSystemAccount: true, role: 'system' },
          { username: 'david_focus', fullName: 'David Miller (Deep Work)', bloodGroup: 'AB+', streak: 12, isSystemAccount: true, role: 'system' },
          { username: 'emma_reader', fullName: 'Emma Watson (Daily Book Club)', bloodGroup: 'O-', streak: 18, isSystemAccount: true, role: 'system' },
          { username: 'habbittracker_team', fullName: 'HabbitTracker Official Community', bloodGroup: 'A+', streak: 45, isSystemAccount: true, role: 'system' }
        ];

        function copyMyUsernameToClipboard() {
          const uname = currentUser || '';
          if (!uname) {
            showToast('Please sign in first to share your username.');
            return;
          }
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(uname).then(() => {
              showToast(`📋 Copied @${uname} to clipboard!`);
            }).catch(() => {
              prompt('Copy your username below:', uname);
            });
          } else {
            prompt('Copy your username below:', uname);
          }
        }

        function shareMyInviteLink() {
          const uname = currentUser || '';
          if (!uname) {
            showToast('Please sign in first to share your invite link.');
            return;
          }
          const shareText = `Hey! Add me on HabbitTracker to track our daily habits and streaks together: @${uname}`;
          if (navigator.share) {
            navigator.share({
              title: 'HabbitTracker Habit Partner Invite',
              text: shareText
            }).catch(() => {});
          } else {
            copyMyUsernameToClipboard();
          }
        }

        function executeFriendSearchFromInput() {
          const input = document.getElementById('friend-search-input');
          const val = (input ? input.value : '') || '';
          if (friendSearchDebounceTimer) clearTimeout(friendSearchDebounceTimer);
          executeInlineFriendSearch(val);
        }

        function clearFriendSearchModalInput() {
          const input = document.getElementById('friend-search-input');
          if (input) {
            input.value = '';
            input.focus();
          }
          handleInlineFriendSearchInput('');
        }

        function openFindFriendsModal() {
          const modal = document.getElementById('find-friends-modal');
          if (modal) {
            modal.style.display = 'flex';
            modal.classList.add('active');
            modal.setAttribute('aria-hidden', 'false');
            
            const input = document.getElementById('friend-search-input');
            if (input) {
              input.value = friendSearchQuery;
              setTimeout(() => input.focus(), 120);
            }
            renderFindFriendsResults();
            loadSocialData(true).then(() => {
              renderFindFriendsResults();
              updateFriendsBadge();
            });
          }
        }

        function closeFindFriendsModal() {
          const modal = document.getElementById('find-friends-modal');
          if (modal) {
            modal.style.display = 'none';
            modal.classList.remove('active');
            modal.setAttribute('aria-hidden', 'true');
          }
        }

        function renderFindFriendsResults() {
          const container = document.getElementById('find-friends-results-container');
          const clearBtn = document.getElementById('friend-search-clear-btn');
          if (!container) return;
          
          if (clearBtn) {
            clearBtn.style.display = friendSearchQuery.length > 0 ? 'flex' : 'none';
          }

          if (!friendSearchQuery) {
            let html = '';
            if (currentUser) {
              html += `
                <div style="background:rgba(255,255,255,0.03);border:1px solid var(--line);border-radius:var(--radius-xl);padding:14px 16px;margin-bottom:16px;display:flex;align-items:center;justify-content:space-between;gap:12px;">
                  <div>
                    <div style="font-size:11px;color:var(--muted);text-transform:uppercase;letter-spacing:0.5px;font-weight:700;">Your Username</div>
                    <div style="font-size:16px;font-weight:800;color:var(--ember);display:flex;align-items:center;gap:6px;margin-top:2px;">
                      <span>@${esc(currentUser)}</span>
                    </div>
                    <div style="font-size:11.5px;color:var(--muted);margin-top:3px;">Share with friends so they can find and add you</div>
                  </div>
                  <div style="display:flex;gap:8px;">
                    <button type="button" class="btn btn-secondary" data-action="copy-my-username" style="font-size:12px;padding:7px 12px;border-radius:10px;" title="Copy Username">📋 Copy</button>
                    <button type="button" class="btn btn-primary" data-action="share-invite-link" style="font-size:12px;padding:7px 12px;border-radius:10px;" title="Share Invite">📤 Share</button>
                  </div>
                </div>
              `;
            } else {
              html += `
                <div style="background:rgba(255,90,54,0.08);border:1px solid rgba(255,90,54,0.3);border-radius:var(--radius-xl);padding:16px;margin-bottom:16px;text-align:center;">
                  <div style="font-size:14px;font-weight:800;color:var(--ink);margin-bottom:6px;">⚠️ Guest Mode / Not Signed In</div>
                  <div style="font-size:12px;color:var(--muted);margin-bottom:14px;line-height:1.4;">Sign in or create an account to search friends, send requests, and sync streaks online.</div>
                  <button type="button" class="btn btn-primary" data-action="close-find-friends-and-account" style="font-size:12.5px;padding:8px 18px;border-radius:12px;">🚀 Sign In / Create Account</button>
                </div>
              `;
            }

            // Incoming Friend Requests section
            if (cachedFriendRequests && cachedFriendRequests.length > 0) {
              html += `
                <div style="margin-bottom:18px;">
                  <div style="font-size:13px;font-weight:800;color:var(--ember);margin-bottom:10px;display:flex;align-items:center;justify-content:space-between;">
                    <span style="display:flex;align-items:center;gap:6px;">🔔 Incoming Requests (${cachedFriendRequests.length})</span>
                  </div>
                  <div class="friends-grid">
                    ${cachedFriendRequests.map(req => {
                      const initial = (req.username || 'U').charAt(0).toUpperCase();
                      const avatarHtml = renderAvatarHtml(req.photo, req.username, '', initial);
                      return `
                        <div class="friend-card" style="border-color:rgba(255,90,54,0.3);background:rgba(255,90,54,0.03);">
                          <div class="friend-card-header">
                            <div class="friend-avatar">${avatarHtml}</div>
                            <div class="friend-meta">
                              <div class="friend-name">${esc(req.fullName || req.username)}</div>
                              <div class="friend-username">@${esc(req.username)}</div>
                            </div>
                          </div>
                          <div style="font-size:12px;color:var(--muted);margin-bottom:10px;">Wants to be your habit partner.</div>
                          <div style="display:flex;gap:8px;justify-content:flex-end;">
                            <button type="button" class="btn btn-secondary" style="padding:6px 12px;font-size:12px;" data-action="reject-friend-request" data-username="${esc(req.username)}">Reject</button>
                            <button type="button" class="btn btn-primary" style="padding:6px 14px;font-size:12px;background:var(--ember);" data-action="accept-friend-request" data-username="${esc(req.username)}">Accept</button>
                          </div>
                        </div>
                      `;
                    }).join('')}
                  </div>
                </div>
              `;
            }

            // Outgoing Friend Requests section
            if (cachedOutgoingRequestsList && cachedOutgoingRequestsList.length > 0) {
              html += `
                <div style="margin-bottom:18px;">
                  <div style="font-size:13px;font-weight:800;color:var(--muted);margin-bottom:10px;display:flex;align-items:center;gap:6px;">
                    <span>📤 Outgoing Requests (${cachedOutgoingRequestsList.length})</span>
                  </div>
                  <div class="friends-grid">
                    ${cachedOutgoingRequestsList.map(req => {
                      const initial = (req.username || 'U').charAt(0).toUpperCase();
                      const avatarHtml = renderAvatarHtml(req.photo, req.username, '', initial);
                      return `
                        <div class="friend-card">
                          <div class="friend-card-header">
                            <div class="friend-avatar">${avatarHtml}</div>
                            <div class="friend-meta">
                              <div class="friend-name">${esc(req.fullName || req.username)}</div>
                              <div class="friend-username">@${esc(req.username)}</div>
                            </div>
                          </div>
                          <div style="font-size:12px;color:var(--muted);margin-bottom:10px;">⏳ Request sent</div>
                          <div style="display:flex;justify-content:flex-end;">
                            <button type="button" class="btn btn-secondary" style="padding:6px 12px;font-size:12px;" data-action="cancel-friend-request" data-username="${esc(req.username)}">Cancel</button>
                          </div>
                        </div>
                      `;
                    }).join('')}
                  </div>
                </div>
              `;
            }

            html += `
              <div style="font-size:13px;font-weight:800;color:var(--ink);margin-bottom:10px;display:flex;align-items:center;justify-content:space-between;">
                <span style="display:flex;align-items:center;gap:6px;">⚡ Suggested Habit Partners</span>
                <span style="font-size:11.5px;color:var(--muted);font-weight:500;">Active Community</span>
              </div>
              <div class="friends-grid">
                ${COMMUNITY_SUGGESTED_USERS.filter(u => !currentUser || u.username.toLowerCase() !== currentUser.toLowerCase()).map(user => renderUserSearchCard(user)).join('')}
              </div>
            `;
            container.innerHTML = html;
            return;
          }

          let html = `
            <div style="display:flex;flex-direction:column;gap:12px;">
              <div style="font-size:14px;font-weight:800;color:var(--ink);display:flex;align-items:center;justify-content:space-between;">
                <span style="display:flex;align-items:center;gap:6px;">🔎 Search Results</span>
                <span style="font-size:12px;color:var(--muted);font-weight:600;">(${friendSearchResults.length} found)</span>
              </div>
          `;
          
          if (friendSearchQuery.length < 2) {
            html += `
              <div class="card" style="padding:28px 20px;text-align:center;color:var(--muted);font-size:13.5px;">
                <div style="font-size:32px;margin-bottom:8px;">💡</div>
                <div style="font-size:14px;font-weight:700;color:var(--ink);margin-bottom:6px;">Type at least 2 characters</div>
                <div style="font-size:12px;color:var(--muted);">Enter a username (starts with) or exact email to search.</div>
              </div>
            `;
          } else if (isSearchingFriends) {
            html += `
              <div class="card" style="padding:32px 20px;text-align:center;color:var(--muted);font-size:13.5px;">
                <div style="display:flex;flex-direction:column;align-items:center;gap:12px;">
                  <div class="spinner" style="width:28px;height:28px;border:3px solid var(--border);border-top-color:var(--ember);border-radius:50%;animation:spin .8s linear infinite;"></div>
                  <div style="font-weight:600;color:var(--ink);">Searching registered users online...</div>
                </div>
              </div>
            `;
          } else if (friendSearchError) {
            const isAuthErr = /sign in|session|account/i.test(friendSearchError);
            html += `
              <div class="card" style="padding:28px 20px;text-align:center;color:var(--muted);border-color:rgba(255,59,48,0.3);">
                <div style="font-size:32px;margin-bottom:8px;">${isAuthErr ? '🔒' : '⚠️'}</div>
                <div style="font-size:14px;font-weight:700;color:var(--danger);margin-bottom:6px;">${esc(friendSearchError)}</div>
                <div style="font-size:12px;color:var(--muted);margin-bottom:14px;">${isAuthErr ? 'Sign in to search and connect with friends online.' : 'Could not complete search. Please try again.'}</div>
                ${isAuthErr
                  ? `<a href="login.html" class="btn btn-primary" style="font-size:12px;padding:7px 16px;text-decoration:none;display:inline-block;">🔑 Sign In</a>`
                  : `<button type="button" class="btn btn-secondary" data-action="retry-friend-search" style="font-size:12px;padding:7px 16px;">🔄 Try Again</button>`
                }
              </div>
            `;
          } else if (friendSearchResults.length === 0) {
            html += `
              <div class="card" style="padding:28px 20px;text-align:center;color:var(--muted);font-size:13.5px;">
                <div style="font-size:32px;margin-bottom:8px;">🔍</div>
                <div style="font-size:14px;font-weight:700;color:var(--ink);margin-bottom:6px;">No users found matching "<b>${esc(friendSearchQuery)}</b>"</div>
                <div style="font-size:12px;color:var(--muted);margin-bottom:16px;line-height:1.5;">Check for spelling, make sure the query starts with their username, or search by exact email.<br>You can also share your username with them:</div>
                ${currentUser ? `<button type="button" class="btn btn-secondary" data-action="copy-my-username" style="font-size:12px;padding:8px 16px;border-radius:10px;">📋 Copy My Username (@${esc(currentUser)})</button>` : ''}
              </div>
            `;
          } else {
            html += `<div class="friends-grid">`;
            html += friendSearchResults.map(user => renderUserSearchCard(user)).join('');
            html += `</div>`;
          }
          html += `</div>`;
          
          container.innerHTML = html;
        }


        let activeChatMessages = [];
        let activeChatEditWindowMin = 15;
        let activeChatUnsendWindowMin = 60;
        let chatEditTarget = null; // { id, originalText, editCount, savedDraft }
        let chatReplyTarget = null; // { id, from, text }
        let activeMsgMenuTargetId = null;
        let lastMsgMenuOpener = null;
        let pendingUnsendMsgId = null;
        let pendingDeleteForMe = null; // { msgId, friendUsername, timer, hiddenMsg }
        let cachedConversationsMap = {};
        let cachedUnreadConversations = 0;

        function getMessageMenuActions(msg, meUsername, nowMs = Date.now(), cfg = {}) {
          if (!msg || msg.deletedForEveryone) return [];
          const isMe = String(msg.from || "").toLowerCase() === String(meUsername || "").toLowerCase();
          const editWinMin = Number(cfg.editWindowMinutes) || 15;
          const unsendWinMin = Number(cfg.unsendWindowMinutes) || 60;
          const createdMs = new Date(msg.timestamp || 0).getTime();
          const elapsedMs = Math.max(0, nowMs - createdMs);
          const editRemMin = Math.ceil((editWinMin * 60000 - elapsedMs) / 60000);
          const unsendRemMin = Math.ceil((unsendWinMin * 60000 - elapsedMs) / 60000);
          const isTextMsg = Boolean(msg.text && String(msg.text).trim().length > 0);
          const editLimitReached = (Number(msg.editCount) || 0) >= 10;

          const items = [
            { id: "reply", label: "↩️ Reply", enabled: true },
            { id: "copy", label: "📋 Copy", enabled: isTextMsg, hidden: !isTextMsg },
            { id: "react", label: "😊 React", enabled: true }
          ];

          if (isMe && isTextMsg) {
            const editOk = editRemMin > 0 && !editLimitReached;
            items.push({
              id: "edit",
              label: "✏️ Edit",
              enabled: editOk,
              hint: editOk ? (editRemMin < 5 ? `${editRemMin}m left` : "") : (editLimitReached ? "Edit limit reached" : "Time limit passed"),
              tooltip: editOk ? "" : (editLimitReached ? "Edit limit reached" : "Time limit passed")
            });
          }

          items.push({ id: "delete-me", label: "🙈 Delete for me", enabled: true });

          if (isMe) {
            const unsendOk = unsendRemMin > 0;
            items.push({
              id: "unsend",
              label: "🗑️ Delete for everyone",
              danger: true,
              enabled: unsendOk,
              hint: unsendOk ? "" : "Time limit passed",
              tooltip: unsendOk ? "" : "Time limit passed"
            });
            items.push({ id: "info", label: "ℹ️ Info", enabled: true });
          } else {
            items.push({ id: "report", label: "🚩 Report", danger: true, enabled: true });
          }

          return items.filter(it => !it.hidden);
        }

        async function refreshConversationsSummary() {
          if (!currentUser || !getAuthToken()) return;
          try {
            const res = await apiFetch("/api/messages/conversations");
            if (!res.ok) return;
            const data = await res.json();
            const map = {};
            for (const c of (data.conversations || [])) {
              map[(c.friendUsername || "").toLowerCase()] = c;
            }
            cachedConversationsMap = map;
            cachedUnreadConversations = Number(data.totalUnreadConversations) || 0;
            const btn = document.getElementById("topbar-messages-btn");
            if (btn) {
              const msgAria = cachedUnreadConversations > 0
                ? `Messages (${cachedUnreadConversations} ${cachedUnreadConversations === 1 ? "conversation" : "conversations"} with unread messages)`
                : "Messages";
              btn.setAttribute("aria-label", msgAria);
              const existing = btn.querySelector("#topbar-messages-unread-badge");
              if (cachedUnreadConversations > 0) {
                if (existing) {
                  existing.textContent = String(cachedUnreadConversations);
                  existing.setAttribute("aria-label", `${cachedUnreadConversations} conversations with unread messages`);
                } else {
                  const sp = document.createElement("span");
                  sp.id = "topbar-messages-unread-badge";
                  sp.className = "topbar-icon-badge";
                  sp.setAttribute("aria-label", `${cachedUnreadConversations} conversations with unread messages`);
                  sp.textContent = String(cachedUnreadConversations);
                  btn.appendChild(sp);
                }
              } else if (existing) {
                existing.remove();
              }
            }
            if (typeof document.querySelectorAll === "function") {
              document.querySelectorAll('[data-action="open-direct-chat"][data-username]').forEach(chatBtn => {
                const uname = (chatBtn.getAttribute("data-username") || "").toLowerCase();
                const conv = map[uname];
                const u = conv ? (Number(conv.unreadCount) || 0) : 0;
                const badge = chatBtn.querySelector(".friend-chat-unread-badge");
                if (u > 0) {
                  if (badge) {
                    badge.textContent = String(u);
                    badge.setAttribute("aria-label", `${u} unread`);
                  } else {
                    const sp = document.createElement("span");
                    sp.className = "messages-hub-unread friend-chat-unread-badge";
                    sp.setAttribute("aria-label", `${u} unread`);
                    sp.textContent = String(u);
                    chatBtn.appendChild(sp);
                  }
                } else if (badge) {
                  badge.remove();
                }
              });
            }
            const hub = document.getElementById("messages-hub-modal");
            if (hub && hub.classList.contains("open")) renderMessagesHubContent();
          } catch (_) {}
        }

        function updateChatComposerModeUI() {
          const banner = document.getElementById("chat-composer-banner");
          const bannerText = document.getElementById("chat-composer-banner-text");
          const sendLabel = document.getElementById("direct-chat-send-label");
          if (!banner || !bannerText) return;
          const footer = banner.parentElement || (typeof document.querySelector === "function" ? document.querySelector("#direct-chat-modal .chat-footer-controls") : null);
          if (footer && footer.classList) {
            footer.classList.toggle("is-editing", Boolean(chatEditTarget));
            footer.classList.toggle("is-replying", Boolean(!chatEditTarget && chatReplyTarget));
          }
          if (chatEditTarget) {
            banner.style.display = "flex";
            const rawPreview = String(chatEditTarget.originalText || "").replace(/\s+/g, " ").trim();
            const preview = rawPreview.length > 48 ? `${rawPreview.slice(0, 48)}…` : rawPreview;
            bannerText.textContent = preview ? `✏️ Editing: ${preview}` : "✏️ Editing message";
            if (sendLabel) sendLabel.textContent = "✓ Save";
          } else if (chatReplyTarget) {
            banner.style.display = "flex";
            bannerText.textContent = `↩️ Replying to @${chatReplyTarget.from}: ${(chatReplyTarget.text || "").slice(0, 60)}`;
            if (sendLabel) sendLabel.textContent = "Send";
          } else {
            banner.style.display = "none";
            if (sendLabel) sendLabel.textContent = "Send";
          }
          if (typeof document.querySelectorAll === "function") {
            document.querySelectorAll("#direct-chat-messages .chat-msg-row.is-editing-target").forEach(el => {
              if (!chatEditTarget || el.getAttribute("data-msg-id") !== chatEditTarget.id) {
                el.classList.remove("is-editing-target");
              }
            });
            if (chatEditTarget && chatEditTarget.id && typeof document.querySelector === "function") {
              const safeId = (typeof CSS !== "undefined" && CSS.escape) ? CSS.escape(chatEditTarget.id) : String(chatEditTarget.id).replace(/["\\]/g, "\\$&");
              const activeRow = document.querySelector(`#direct-chat-messages .chat-msg-row[data-msg-id="${safeId}"]`);
              if (activeRow && activeRow.classList) activeRow.classList.add("is-editing-target");
            }
          }
        }

        function enterMessageEditMode(msg) {
          if (!msg || msg.deletedForEveryone) return;
          const input = document.getElementById("direct-chat-input");
          const savedDraft = (input && !chatEditTarget) ? input.value : (chatEditTarget ? chatEditTarget.savedDraft : "");
          chatReplyTarget = null;
          chatEditTarget = { id: msg.id, originalText: msg.text || "", editCount: Number(msg.editCount) || 0, savedDraft };
          updateChatComposerModeUI();
          if (typeof document.querySelector === "function") {
            const scrollTargetIntoView = () => {
              const safeId = (typeof CSS !== "undefined" && CSS.escape) ? CSS.escape(msg.id) : String(msg.id).replace(/["\\]/g, "\\$&");
              const targetRow = document.querySelector(`#direct-chat-messages .chat-msg-row[data-msg-id="${safeId}"]`);
              if (targetRow && typeof targetRow.scrollIntoView === "function") {
                try { targetRow.scrollIntoView({ block: "nearest", behavior: "smooth" }); } catch (_) { targetRow.scrollIntoView(); }
              }
            };
            if (typeof requestAnimationFrame === "function") requestAnimationFrame(scrollTargetIntoView);
            else scrollTargetIntoView();
          }
          if (input) {
            input.value = msg.text || "";
            input.focus();
            try { input.setSelectionRange(input.value.length, input.value.length); } catch (_) {}
          }
        }

        function cancelChatComposerMode(restoreDraft = true) {
          const input = document.getElementById("direct-chat-input");
          if (chatEditTarget && restoreDraft && input) {
            input.value = chatEditTarget.savedDraft || "";
          }
          chatEditTarget = null;
          chatReplyTarget = null;
          updateChatComposerModeUI();
        }

        function enterMessageReplyMode(msg) {
          if (!msg || msg.deletedForEveryone) return;
          chatEditTarget = null;
          chatReplyTarget = { id: msg.id, from: msg.from, text: msg.text || (msg.habitSnapshot ? "🔥 Habit Snapshot" : "") };
          updateChatComposerModeUI();
          const input = document.getElementById("direct-chat-input");
          if (input) input.focus();
        }

        let activeMsgPopoverRepositionFn = null;

        function computeMessagePopoverPosition(anchorRect, containerRect, menuSize, options = {}) {
          const pad = Number(options.pad) || 8;
          const gap = Number(options.gap) || 8;
          const viewportWidth = Number(options.viewportWidth) || 0;
          const isNarrow = Boolean(options.isNarrow != null ? options.isNarrow : (viewportWidth > 0 && viewportWidth <= 480));
          const isMe = Boolean(options.isMe);
          const threadRect = options.threadRect || null;

          if (!containerRect || !containerRect.width || !containerRect.height) {
            return { mode: "sheet", left: pad, top: pad, maxHeight: 360, caretSide: "none", caretLeft: 24, outOfView: false };
          }

          if (anchorRect && threadRect) {
            const outTop = anchorRect.bottom <= threadRect.top + 2;
            const outBottom = anchorRect.top >= threadRect.bottom - 2;
            if (outTop || outBottom) {
              return { mode: isNarrow ? "sheet" : "popover", left: pad, top: pad, maxHeight: 300, caretSide: "none", caretLeft: 24, outOfView: true };
            }
          }

          if (isNarrow) {
            return {
              mode: "sheet",
              left: 0,
              top: 0,
              maxHeight: Math.max(180, Math.round(containerRect.height * 0.72)),
              caretSide: "none",
              caretLeft: 0,
              outOfView: false
            };
          }

          const menuW = Math.max(220, Math.min(Number(menuSize && menuSize.width) || 280, containerRect.width - pad * 2));
          const naturalH = Math.max(140, Number(menuSize && menuSize.height) || 300);

          const anchorLeftRel = anchorRect ? (anchorRect.left - containerRect.left) : containerRect.width / 2;
          const anchorRightRel = anchorRect ? (anchorRect.right - containerRect.left) : containerRect.width / 2;
          const anchorTopRel = anchorRect ? (anchorRect.top - containerRect.top) : containerRect.height / 2;
          const anchorBottomRel = anchorRect ? (anchorRect.bottom - containerRect.top) : containerRect.height / 2;
          const anchorCenterX = (anchorLeftRel + anchorRightRel) / 2;

          const spaceBelow = containerRect.height - anchorBottomRel - gap - pad;
          const spaceAbove = anchorTopRel - gap - pad;
          const placeAbove = spaceBelow < Math.min(naturalH, 240) && spaceAbove > spaceBelow;
          const maxAvailH = Math.max(140, Math.floor(placeAbove ? spaceAbove : Math.max(spaceBelow, containerRect.height - pad * 2)));
          const finalH = Math.min(naturalH, maxAvailH);

          const rawLeft = isMe ? (anchorRightRel - menuW) : anchorLeftRel;
          const minLeft = pad;
          const maxLeft = Math.max(pad, containerRect.width - menuW - pad);
          const left = Math.round(Math.max(minLeft, Math.min(rawLeft, maxLeft)));

          const rawTop = placeAbove ? (anchorTopRel - gap - finalH) : (anchorBottomRel + gap);
          const minTop = pad;
          const maxTop = Math.max(pad, containerRect.height - finalH - pad);
          const top = Math.round(Math.max(minTop, Math.min(rawTop, maxTop)));

          const caretLeft = Math.round(Math.max(16, Math.min(anchorCenterX - left - 6, menuW - 28)));
          const caretSide = placeAbove ? "bottom" : "top";

          return { mode: "popover", left, top, maxHeight: maxAvailH, caretSide, caretLeft, outOfView: false };
        }

        function positionMessageActionMenu(msgId, openerEl, opts = {}) {
          const checkOutOfView = opts.checkOutOfView !== false;
          const menu = document.getElementById("msg-action-menu");
          const card = document.getElementById("msg-action-popover-card");
          const body = document.getElementById("msg-action-menu-body");
          const caret = document.getElementById("msg-action-popover-caret");
          const chatCard = document.querySelector("#direct-chat-modal .modal-card");
          const thread = document.getElementById("direct-chat-messages");
          if (!menu || !card || !chatCard) return true;

          let anchor = openerEl && openerEl.isConnected ? openerEl : null;
          if (!anchor && msgId) {
            const safeId = (typeof CSS !== "undefined" && CSS.escape) ? CSS.escape(msgId) : String(msgId).replace(/["\\]/g, "\\$&");
            anchor = document.querySelector(`#direct-chat-messages .chat-msg-row[data-msg-id="${safeId}"] .chat-msg-more-btn`)
              || document.querySelector(`#direct-chat-messages .chat-msg-row[data-msg-id="${safeId}"]`);
          }
          const msg = activeChatMessages.find(m => m && m.id === msgId);
          const isMe = msg ? (String(msg.from || "").toLowerCase() === String(currentUser || "").toLowerCase()) : false;

          card.classList.remove("mode-sheet", "mode-popover", "caret-top", "caret-bottom");
          card.style.maxHeight = "";
          card.style.left = "";
          card.style.top = "";
          if (body) body.style.maxHeight = "";

          const vw = window.innerWidth || document.documentElement.clientWidth || 390;
          const containerRect = chatCard.getBoundingClientRect();
          const threadRect = thread ? thread.getBoundingClientRect() : null;
          const anchorRect = anchor ? anchor.getBoundingClientRect() : null;

          if (vw <= 480) {
            menu.classList.add("sheet-mode");
            menu.classList.remove("popover-mode");
            card.classList.add("mode-sheet");
            if (caret) caret.style.display = "none";
            if (checkOutOfView && anchorRect && threadRect && (anchorRect.bottom <= threadRect.top + 2 || anchorRect.top >= threadRect.bottom - 2)) {
              return false;
            }
            const sheetMaxH = Math.max(180, Math.round(containerRect.height * 0.72));
            card.style.maxHeight = `${sheetMaxH}px`;
            if (body) body.style.maxHeight = `${Math.max(120, sheetMaxH - 52)}px`;
            return true;
          }

          menu.classList.remove("sheet-mode");
          menu.classList.add("popover-mode");
          card.classList.add("mode-popover");
          const menuSize = {
            width: card.offsetWidth || 280,
            height: card.offsetHeight || 290
          };
          const pos = computeMessagePopoverPosition(anchorRect, containerRect, menuSize, {
            isMe,
            viewportWidth: vw,
            isNarrow: false,
            threadRect: checkOutOfView ? threadRect : null
          });
          if (checkOutOfView && pos.outOfView) return false;

          card.style.left = `${pos.left}px`;
          card.style.top = `${pos.top}px`;
          card.style.maxHeight = `${pos.maxHeight}px`;
          if (body) body.style.maxHeight = `${Math.max(110, pos.maxHeight - 52)}px`;
          if (caret) {
            caret.style.display = "block";
            caret.style.left = `${pos.caretLeft}px`;
            card.classList.add(pos.caretSide === "bottom" ? "caret-bottom" : "caret-top");
          }
          return true;
        }

        function detachMsgPopoverListeners() {
          if (!activeMsgPopoverRepositionFn) return;
          const thread = document.getElementById("direct-chat-messages");
          if (thread) thread.removeEventListener("scroll", activeMsgPopoverRepositionFn);
          window.removeEventListener("resize", activeMsgPopoverRepositionFn);
          if (window.visualViewport) window.visualViewport.removeEventListener("resize", activeMsgPopoverRepositionFn);
          activeMsgPopoverRepositionFn = null;
        }

        function openMessageActionMenu(msgId, openerEl) {
          const msg = activeChatMessages.find(m => m && m.id === msgId);
          if (!msg || msg.deletedForEveryone) return;
          activeMsgMenuTargetId = msgId;
          lastMsgMenuOpener = openerEl || document.activeElement;
          if (openerEl && openerEl.setAttribute) openerEl.setAttribute("aria-expanded", "true");

          const menu = document.getElementById("msg-action-menu");
          const body = document.getElementById("msg-action-menu-body");
          if (!menu || !body) return;

          const actions = getMessageMenuActions(msg, currentUser, Date.now(), {
            editWindowMinutes: activeChatEditWindowMin,
            unsendWindowMinutes: activeChatUnsendWindowMin
          });

          const reactEmojis = ["👍", "❤️", "🔥", "🎉", "😂", "👏"];
          const reactBar = `<div class="msg-quick-react-bar" role="group" aria-label="Quick reactions">${reactEmojis.map(em => `<button type="button" class="msg-react-btn" data-action="msg-menu-react" data-emoji="${em}" aria-label="React ${em}">${em}</button>`).join("")}</div>`;

          const rows = actions.filter(a => a.id !== "react").map(a => {
            const cls = `msg-menu-item${a.danger ? " danger" : ""}${!a.enabled ? " expired" : ""}`;
            const disabledAttr = a.enabled ? "" : "disabled aria-disabled=\"true\"";
            const titleAttr = a.tooltip ? `title="${esc(a.tooltip)}"` : "";
            return `<button type="button" role="menuitem" class="${cls}" data-action="msg-menu-exec" data-menu-cmd="${esc(a.id)}" ${disabledAttr} ${titleAttr}><span>${a.label}</span>${a.hint ? `<span class="msg-menu-hint">${esc(a.hint)}</span>` : ""}</button>`;
          }).join("");

          body.innerHTML = reactBar + rows;
          menu.classList.add("open");
          menu.style.display = "block";
          menu.setAttribute("aria-hidden", "false");
          positionMessageActionMenu(msgId, openerEl, { checkOutOfView: false });

          detachMsgPopoverListeners();
          activeMsgPopoverRepositionFn = () => {
            const m = document.getElementById("msg-action-menu");
            if (!m || !m.classList.contains("open")) return;
            const visible = positionMessageActionMenu(activeMsgMenuTargetId, lastMsgMenuOpener);
            if (!visible) closeMessageActionMenu(false);
          };
          const thread = document.getElementById("direct-chat-messages");
          if (thread) thread.addEventListener("scroll", activeMsgPopoverRepositionFn, { passive: true });
          window.addEventListener("resize", activeMsgPopoverRepositionFn, { passive: true });
          if (window.visualViewport) window.visualViewport.addEventListener("resize", activeMsgPopoverRepositionFn, { passive: true });

          if (typeof history !== "undefined") {
            try {
              const nextState = { tab: activeTab, sheet: "msg-menu", _menuSlot: true };
              if (history.state && history.state._menuSlot && history.replaceState) {
                history.replaceState(nextState, "", window.location.href);
              } else if (history.pushState && (!history.state || history.state.sheet !== "msg-menu")) {
                history.pushState(nextState, "", window.location.href);
              }
            } catch (_) {}
          }
          const firstItem = body.querySelector("button:not([disabled])") || document.getElementById("msg-action-menu-close-btn");
          if (firstItem) firstItem.focus();
        }

        function closeMessageActionMenu(restoreFocus = true, opts = {}) {
          detachMsgPopoverListeners();
          const menu = document.getElementById("msg-action-menu");
          if (!menu) return;
          const wasOpen = menu.classList.contains("open");
          menu.classList.remove("open", "sheet-mode", "popover-mode");
          menu.style.display = "none";
          menu.setAttribute("aria-hidden", "true");
          if (wasOpen && !opts.skipHistoryPop && !opts.keepHistoryForSubSheet && popStateClosingDepth === 0) {
            if (typeof history !== "undefined" && history.state && history.state.sheet === "msg-menu" && history.replaceState) {
              try { history.replaceState({ tab: activeTab, sheet: "chat", _menuSlot: true }, "", window.location.href); } catch (_) {}
            }
          }
          if (lastMsgMenuOpener && lastMsgMenuOpener.setAttribute) lastMsgMenuOpener.setAttribute("aria-expanded", "false");
          if (restoreFocus && lastMsgMenuOpener && lastMsgMenuOpener.isConnected && typeof lastMsgMenuOpener.focus === "function") {
            lastMsgMenuOpener.focus();
          }
        }

        function openUnsendConfirmModal(msgId) {
          pendingUnsendMsgId = msgId;
          const modal = document.getElementById("msg-unsend-confirm-modal");
          if (!modal) return;
          modal.classList.add("open");
          modal.style.display = "flex";
          modal.setAttribute("aria-hidden", "false");
          if (typeof history !== "undefined") {
            try {
              const nextState = { tab: activeTab, sheet: "msg-unsend", _menuSlot: true };
              if (history.state && (history.state.sheet === "msg-menu" || history.state._menuSlot) && history.replaceState) {
                history.replaceState(nextState, "", window.location.href);
              } else if (history.pushState && (!history.state || history.state.sheet !== "msg-unsend")) {
                history.pushState(nextState, "", window.location.href);
              }
            } catch (_) {}
          }
          const btn = document.getElementById("msg-unsend-confirm-btn");
          if (btn) btn.focus();
        }

        function closeUnsendConfirmModal(restoreFocus = true, opts = {}) {
          pendingUnsendMsgId = null;
          const modal = document.getElementById("msg-unsend-confirm-modal");
          if (!modal) return;
          const wasOpen = modal.classList.contains("open");
          modal.classList.remove("open");
          modal.style.display = "none";
          modal.setAttribute("aria-hidden", "true");
          if (wasOpen && !opts.skipHistoryPop && popStateClosingDepth === 0) {
            if (typeof history !== "undefined" && history.state && history.state.sheet === "msg-unsend" && history.replaceState) {
              try { history.replaceState({ tab: activeTab, sheet: "chat", _menuSlot: true }, "", window.location.href); } catch (_) {}
            }
          }
          if (restoreFocus && lastMsgMenuOpener && lastMsgMenuOpener.isConnected && typeof lastMsgMenuOpener.focus === "function") lastMsgMenuOpener.focus();
        }

        function openMessageInfoModal(msg) {
          const modal = document.getElementById("msg-info-modal");
          const body = document.getElementById("msg-info-body");
          if (!modal || !body || !msg) return;
          const fmtTs = (iso) => iso ? new Date(iso).toLocaleString() : "—";
          body.innerHTML = `
            <div class="settings-section">
              <div style="display:flex;justify-content:space-between;font-size:13px;"><span style="color:var(--muted);">Sent</span><strong>${esc(fmtTs(msg.timestamp))}</strong></div>
              <div style="display:flex;justify-content:space-between;font-size:13px;"><span style="color:var(--muted);">Delivered</span><strong>${esc(fmtTs(msg.deliveredAt || msg.timestamp))}</strong></div>
              <div style="display:flex;justify-content:space-between;font-size:13px;"><span style="color:var(--muted);">Read</span><strong>${esc(msg.readAt ? fmtTs(msg.readAt) : "Not yet read")}</strong></div>
              ${msg.editedAt ? `<div style="display:flex;justify-content:space-between;font-size:13px;"><span style="color:var(--muted);">Edited (${Number(msg.editCount) || 1}x)</span><strong>${esc(fmtTs(msg.editedAt))}</strong></div>` : ""}
            </div>`;
          modal.classList.add("open");
          modal.style.display = "flex";
          modal.setAttribute("aria-hidden", "false");
          if (typeof history !== "undefined") {
            try {
              const nextState = { tab: activeTab, sheet: "msg-info", _menuSlot: true };
              if (history.state && (history.state.sheet === "msg-menu" || history.state._menuSlot) && history.replaceState) {
                history.replaceState(nextState, "", window.location.href);
              } else if (history.pushState && (!history.state || history.state.sheet !== "msg-info")) {
                history.pushState(nextState, "", window.location.href);
              }
            } catch (_) {}
          }
          const closeBtn = document.getElementById("msg-info-close-btn");
          if (closeBtn) closeBtn.focus();
        }

        function closeMessageInfoModal(restoreFocus = true, opts = {}) {
          const modal = document.getElementById("msg-info-modal");
          if (!modal) return;
          const wasOpen = modal.classList.contains("open");
          modal.classList.remove("open");
          modal.style.display = "none";
          modal.setAttribute("aria-hidden", "true");
          if (wasOpen && !opts.skipHistoryPop && popStateClosingDepth === 0) {
            if (typeof history !== "undefined" && history.state && history.state.sheet === "msg-info" && history.replaceState) {
              try { history.replaceState({ tab: activeTab, sheet: "chat", _menuSlot: true }, "", window.location.href); } catch (_) {}
            }
          }
          if (restoreFocus && lastMsgMenuOpener && lastMsgMenuOpener.isConnected && typeof lastMsgMenuOpener.focus === "function") lastMsgMenuOpener.focus();
        }

        async function flushPendingDeleteForMe() {
          if (!pendingDeleteForMe) return;
          const job = pendingDeleteForMe;
          pendingDeleteForMe = null;
          clearTimeout(job.timer);
          const bar = document.getElementById("chat-undo-snackbar");
          if (bar) bar.style.display = "none";
          try {
            const res = await apiFetch(`/api/messages/${encodeURIComponent(job.msgId)}?scope=me&conversationWith=${encodeURIComponent(job.friendUsername)}`, { method: "DELETE" });
            if (!res.ok) {
              if (job.hiddenMsg) {
                activeChatMessages = [...activeChatMessages, job.hiddenMsg].sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));
                lastRenderedChatKey = "";
                renderDirectMessages(activeChatMessages);
              }
              showToast("❌ Could not hide message.");
            }
          } catch (_) {
            showToast("❌ Network error hiding message.");
          }
        }

        function startDeleteForMeWithUndo(msgId) {
          if (!activeChatFriend) return;
          if (pendingDeleteForMe) flushPendingDeleteForMe();
          const hiddenMsg = activeChatMessages.find(m => m && m.id === msgId);
          if (!hiddenMsg) return;
          activeChatMessages = activeChatMessages.filter(m => m && m.id !== msgId);
          lastRenderedChatKey = "";
          renderDirectMessages(activeChatMessages);
          const bar = document.getElementById("chat-undo-snackbar");
          if (bar) bar.style.display = "flex";
          const friendSnap = activeChatFriend;
          const timer = setTimeout(() => { flushPendingDeleteForMe(); }, 5000);
          pendingDeleteForMe = { msgId, friendUsername: friendSnap, timer, hiddenMsg };
        }

        function undoDeleteForMe() {
          if (!pendingDeleteForMe) return;
          const job = pendingDeleteForMe;
          pendingDeleteForMe = null;
          clearTimeout(job.timer);
          const bar = document.getElementById("chat-undo-snackbar");
          if (bar) bar.style.display = "none";
          if (job.hiddenMsg) {
            activeChatMessages = [...activeChatMessages, job.hiddenMsg].sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));
            lastRenderedChatKey = "";
            renderDirectMessages(activeChatMessages);
          }
          showToast("↩️ Message restored.");
        }

        async function executeUnsendMessage(msgId) {
          if (!activeChatFriend || !msgId) return;
          const idx = activeChatMessages.findIndex(m => m && m.id === msgId);
          const prevSnapshot = idx >= 0 ? { ...activeChatMessages[idx] } : null;
          // Optimistic tombstone update
          if (idx >= 0) {
            activeChatMessages[idx] = {
              ...activeChatMessages[idx],
              text: "",
              habitSnapshot: null,
              replyTo: null,
              reactions: {},
              deletedForEveryone: true,
              deletedAt: new Date().toISOString()
            };
            lastRenderedChatKey = "";
            renderDirectMessages(activeChatMessages);
          }
          try {
            const res = await apiFetch(`/api/messages/${encodeURIComponent(msgId)}?scope=everyone&conversationWith=${encodeURIComponent(activeChatFriend)}`, { method: "DELETE" });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) {
              if (idx >= 0 && prevSnapshot) {
                activeChatMessages[idx] = prevSnapshot;
                lastRenderedChatKey = "";
                renderDirectMessages(activeChatMessages);
              }
              showToast(`❌ ${data.error || "Could not unsend message."}`);
              return;
            }
            if (data.message && idx >= 0) {
              activeChatMessages[idx] = data.message;
              lastRenderedChatKey = "";
              renderDirectMessages(activeChatMessages);
            }
            refreshConversationsSummary();
          } catch (_) {
            if (idx >= 0 && prevSnapshot) {
              activeChatMessages[idx] = prevSnapshot;
              lastRenderedChatKey = "";
              renderDirectMessages(activeChatMessages);
            }
            showToast("❌ Network error unsending message.");
          }
        }

        async function executeToggleReaction(msgId, emoji) {
          if (!activeChatFriend || !msgId || !emoji) return;
          try {
            const res = await apiFetch(`/api/messages/${encodeURIComponent(msgId)}/react`, {
              method: "POST",
              body: JSON.stringify({ conversationWith: activeChatFriend, emoji })
            });
            if (res.ok) {
              const data = await res.json();
              const idx = activeChatMessages.findIndex(m => m && m.id === msgId);
              if (idx >= 0 && data.message) {
                activeChatMessages[idx] = data.message;
                lastRenderedChatKey = "";
                renderDirectMessages(activeChatMessages);
              }
            }
          } catch (_) {}
        }

        async function executeReportMessage(msgId) {
          if (!activeChatFriend || !msgId) return;
          try {
            const res = await apiFetch(`/api/messages/${encodeURIComponent(msgId)}/report`, {
              method: "POST",
              body: JSON.stringify({ conversationWith: activeChatFriend, reason: "user_report" })
            });
            if (res.ok) showToast("🚩 Message reported for moderation review.");
            else showToast("❌ Could not report message.");
          } catch (_) {
            showToast("❌ Network error reporting message.");
          }
        }

        async function fetchDirectMessages(friendUsername, isSilent = false) {
          try {
            const res = await apiFetch(`/api/messages/${encodeURIComponent(friendUsername)}`);
            if (res.ok) {
              const data = await res.json();
              if (data.editWindowMinutes) activeChatEditWindowMin = Number(data.editWindowMinutes) || 15;
              if (data.unsendWindowMinutes) activeChatUnsendWindowMin = Number(data.unsendWindowMinutes) || 60;
              const incoming = Array.isArray(data.messages) ? data.messages : [];
              const hiddenId = pendingDeleteForMe ? pendingDeleteForMe.msgId : null;
              activeChatMessages = hiddenId ? incoming.filter(m => m && m.id !== hiddenId) : incoming;
              renderDirectMessages(activeChatMessages);
              if (!isSilent) refreshConversationsSummary();
            } else if (!isSilent) {
              const errData = await res.json().catch(() => ({}));
              const container = document.getElementById("direct-chat-messages");
              if (container) {
                container.innerHTML = `<div style="text-align:center;padding:24px;color:var(--danger);font-size:12.5px;">⚠️ ${esc(errData.error || "Could not load messages.")}</div>`;
              }
            }
          } catch (err) {
            if (!isSilent) console.error("Fetch direct messages error:", err);
          }
        }

        function renderDirectMessages(messages) {
          const container = document.getElementById("direct-chat-messages");
          if (!container) return;

          if (isPointerDownOnMsgAction) {
            deferredChatRenderNeeded = true;
            return;
          }

          const sig = (messages || []).map(m => `${m.id}:${m.editCount || 0}:${m.deletedForEveryone ? 1 : 0}:${m.text || ""}:${JSON.stringify(m.reactions || {})}:${m.replyTo?.text || ""}`).join("|");
          if (sig === lastRenderedChatKey && container.children.length > 0) {
            return;
          }
          lastRenderedChatKey = sig;

          const menuEl = document.getElementById("msg-action-menu");
          const isMenuOpen = Boolean(menuEl && menuEl.classList.contains("open"));
          const prevScrollTop = container.scrollTop;

          if (!messages || messages.length === 0) {
            if (isMenuOpen) closeMessageActionMenu(false);
            container.innerHTML = `
        <div style="text-align:center;padding:36px 16px;color:var(--muted);display:flex;flex-direction:column;align-items:center;gap:8px;">
          <div style="font-size:36px;">💬</div>
          <div style="font-weight:700;color:var(--ink);font-size:14px;">No messages yet</div>
          <div style="font-size:12px;line-height:1.5;max-width:280px;">Say hello or share your progress snapshot with @${esc(activeChatFriend || "friend")}!</div>
        </div>`;
            return;
          }

          const wasScrolledToBottom = container.scrollHeight - container.clientHeight <= container.scrollTop + 40;

          container.innerHTML = messages.map(msg => {
            const isMe = (msg.from || "").toLowerCase() === (currentUser || "").toLowerCase();
            let timeStr = "";
            if (msg.timestamp) {
              const d = new Date(msg.timestamp);
              timeStr = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
            }

            if (msg.deletedForEveryone) {
              const tombText = isMe ? "You deleted this message" : "🚫 This message was deleted";
              const isEditingTarget = Boolean(chatEditTarget && chatEditTarget.id === msg.id);
            return `
        <div class="chat-msg-row ${isMe ? "me" : "them"}${isEditingTarget ? " is-editing-target" : ""}" data-msg-id="${esc(msg.id)}">
          <div class="chat-bubble ${isMe ? "me" : "them"} chat-tombstone">${tombText}</div>
          <div class="chat-msg-time">${esc(timeStr)}</div>
        </div>`;
            }

            let replyHtml = "";
            if (msg.replyTo && msg.replyTo.id) {
              const qText = msg.replyTo.deletedForEveryone ? "This message was deleted" : (msg.replyTo.text || "");
              replyHtml = `
          <div class="chat-reply-quote">
            <div class="chat-reply-quote-author">@${esc(msg.replyTo.from || "")}</div>
            <div class="chat-reply-quote-text">${esc(qText)}</div>
          </div>`;
            }

            let snapshotHtml = "";
            if (msg.habitSnapshot) {
              const s = msg.habitSnapshot;
              snapshotHtml = `
          <div class="chat-snapshot-badge">
            <div class="chat-snapshot-title" style="color:var(--gold);"><span>🔥 Daily Habit Snapshot</span></div>
            <div style="font-size:12.5px;color:var(--ink);">Completed <b>${esc(s.completed)}</b> of <b>${esc(s.total)}</b> habits</div>
            <div style="font-size:11.5px;color:var(--ember);font-weight:700;">Active Streak: ${esc(s.streak)} days</div>
            <div style="font-size:10px;color:var(--muted);font-family:var(--mono);">Date: ${esc(s.date)}</div>
          </div>`;
            }

            let editedTag = "";
            if (msg.editedAt) {
              const edTime = new Date(msg.editedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
              editedTag = `<span class="chat-edited-tag" aria-label="edited at ${esc(edTime)}">edited</span>`;
            }

            let reactionsHtml = "";
            const reactEntries = Object.entries(msg.reactions || {}).filter(([, users]) => Array.isArray(users) && users.length > 0);
            if (reactEntries.length > 0) {
              const meLower = (currentUser || "").toLowerCase();
              reactionsHtml = `<div class="chat-reactions-row">${reactEntries.map(([em, users]) => {
                const mine = users.includes(meLower);
                return `<button type="button" class="chat-reaction-chip ${mine ? "mine" : ""}" data-action="toggle-msg-reaction" data-msg-id="${esc(msg.id)}" data-emoji="${esc(em)}">${esc(em)} <span>${users.length}</span></button>`;
              }).join("")}</div>`;
            }

            const isEditingTarget = Boolean(chatEditTarget && chatEditTarget.id === msg.id);
            return `
        <div class="chat-msg-row ${isMe ? "me" : "them"}${isEditingTarget ? " is-editing-target" : ""}" data-msg-id="${esc(msg.id)}">
          <div class="chat-msg-bubble-wrap">
            <div class="chat-bubble ${isMe ? "me" : "them"}">
              ${replyHtml}
              ${msg.text ? `<div>${esc(msg.text)}${editedTag}</div>` : ""}
              ${snapshotHtml}
            </div>
            <button type="button" class="chat-msg-more-btn" data-action="open-msg-menu" data-msg-id="${esc(msg.id)}" aria-haspopup="menu" aria-expanded="${isMenuOpen && activeMsgMenuTargetId === msg.id ? "true" : "false"}" aria-label="Message actions">⋯</button>
          </div>
          ${reactionsHtml}
          <div class="chat-msg-time">${esc(timeStr)}</div>
        </div>`;
          }).join("");

          if (isMenuOpen) {
            container.style.scrollBehavior = "auto";
            container.scrollTop = prevScrollTop;
            container.style.scrollBehavior = "";
            const targetMsg = activeMsgMenuTargetId ? (messages || []).find(m => m && m.id === activeMsgMenuTargetId) : null;
            if (!targetMsg || targetMsg.deletedForEveryone) {
              closeMessageActionMenu(false);
            } else {
              const safeId = (typeof CSS !== "undefined" && CSS.escape) ? CSS.escape(targetMsg.id) : String(targetMsg.id).replace(/["\\]/g, "\\$&");
              const freshBtn = container.querySelector(`.chat-msg-row[data-msg-id="${safeId}"] .chat-msg-more-btn`)
                || container.querySelector(`.chat-msg-row[data-msg-id="${safeId}"]`);
              if (freshBtn) {
                lastMsgMenuOpener = freshBtn;
                if (freshBtn.setAttribute) freshBtn.setAttribute("aria-expanded", "true");
                positionMessageActionMenu(targetMsg.id, freshBtn, { checkOutOfView: false });
              } else {
                closeMessageActionMenu(false);
              }
            }
          } else if (wasScrolledToBottom) {
            container.scrollTop = container.scrollHeight;
          } else {
            container.scrollTop = prevScrollTop;
          }
        }

        async function handleSendDirectMessage() {
          if (!activeChatFriend) return;
          const input = document.getElementById("direct-chat-input");
          if (!input) return;
          const text = input.value.trim();
          if (!text) return;

          // EDIT MODE SAVE
          if (chatEditTarget) {
            const target = chatEditTarget;
            const idx = activeChatMessages.findIndex(m => m && m.id === target.id);
            const prevSnap = idx >= 0 ? { ...activeChatMessages[idx] } : null;
            // Optimistic update
            if (idx >= 0) {
              activeChatMessages[idx] = { ...activeChatMessages[idx], text, editedAt: new Date().toISOString(), editCount: target.editCount + 1 };
              lastRenderedChatKey = "";
              renderDirectMessages(activeChatMessages);
            }
            try {
              const res = await apiFetch(`/api/messages/${encodeURIComponent(target.id)}`, {
                method: "PATCH",
                body: JSON.stringify({ conversationWith: activeChatFriend, text, expectedEditCount: target.editCount })
              });
              const data = await res.json().catch(() => ({}));
              if (!res.ok) {
                if (idx >= 0 && prevSnap) {
                  activeChatMessages[idx] = prevSnap;
                  lastRenderedChatKey = "";
                  renderDirectMessages(activeChatMessages);
                }
                // Keep user text in input so it is not lost if window expired
                showToast(`❌ ${data.error || "Could not edit message."}`);
                return;
              }
              if (data.message && idx >= 0) {
                activeChatMessages[idx] = data.message;
                lastRenderedChatKey = "";
                renderDirectMessages(activeChatMessages);
              }
              const draftToRestore = target.savedDraft || "";
              chatEditTarget = null;
              updateChatComposerModeUI();
              input.value = draftToRestore;
              refreshConversationsSummary();
            } catch (_) {
              if (idx >= 0 && prevSnap) {
                activeChatMessages[idx] = prevSnap;
                lastRenderedChatKey = "";
                renderDirectMessages(activeChatMessages);
              }
              showToast("❌ Network error while saving edit.");
            }
            return;
          }

          const replyToId = chatReplyTarget ? chatReplyTarget.id : undefined;
          input.value = "";
          chatReplyTarget = null;
          updateChatComposerModeUI();
          try {
            const payload = { friendUsername: activeChatFriend, text };
            if (replyToId) payload.replyToId = replyToId;
            const res = await apiFetch("/api/messages", {
              method: "POST",
              body: JSON.stringify(payload)
            });
            if (res.ok) {
              await fetchDirectMessages(activeChatFriend, true);
              const container = document.getElementById("direct-chat-messages");
              if (container) container.scrollTop = container.scrollHeight;
            } else {
              const data = await res.json().catch(() => ({}));
              input.value = text;
              showToast(`❌ ${data.error || "Failed to send message."}`);
            }
          } catch (err) {
            input.value = text;
            showToast("❌ Network error while sending message.");
          }
        }

        async function shareTodayHabitSnapshot() {
          if (!activeChatFriend) return;
          const todayStr = fmtDate(new Date());
          const todaysHabits = scheduledHabits(todayStr);
          const doneCount = todaysHabits.filter(h => isDone(todayStr, h.id)).length;
          const streak = getBestStreak();

          try {
            const res = await apiFetch('/api/messages', {
              method: 'POST',
              body: JSON.stringify({
                friendUsername: activeChatFriend,
                text: `🎯 Check out my habit progress for today (${todayStr})!`,
                habitSnapshot: {
                  completed: doneCount,
                  total: todaysHabits.length,
                  streak,
                  date: todayStr
                }
              })
            });

            if (res.ok) {
              showToast('🔥 Progress snapshot shared!');
              await fetchDirectMessages(activeChatFriend, true);
              const container = document.getElementById('direct-chat-messages');
              if (container) container.scrollTop = container.scrollHeight;
            } else {
              const data = await res.json().catch(() => ({}));
              showToast(`❌ ${data.error || 'Could not share snapshot.'}`);
            }
          } catch (err) {
            showToast('❌ Failed to share progress snapshot.');
          }
        }

        function handleInlineFriendSearchInput(val) {
          friendSearchQuery = (val || '').trim();
          if (friendSearchDebounceTimer) clearTimeout(friendSearchDebounceTimer);
          
          const modalInput = document.getElementById('friend-search-input');
          if (modalInput && modalInput.value !== val) modalInput.value = val;

          if (!friendSearchQuery) {
            friendSearchResults = [];
            isSearchingFriends = false;
            friendSearchError = null;
            updateInlineSearchResults();
            renderFindFriendsResults();
            return;
          }
          if (friendSearchQuery.length < 2) {
            friendSearchResults = [];
            isSearchingFriends = false;
            friendSearchError = null;
            updateInlineSearchResults();
            renderFindFriendsResults();
            return;
          }
          isSearchingFriends = true;
          friendSearchError = null;
          updateInlineSearchResults();
          renderFindFriendsResults();
          friendSearchDebounceTimer = setTimeout(() => {
            executeFriendSearch(friendSearchQuery);
          }, 300);
        }

        function executeInlineFriendSearch(val) {
          if (typeof val === 'string') friendSearchQuery = val.trim();
          if (friendSearchDebounceTimer) clearTimeout(friendSearchDebounceTimer);
          if (!friendSearchQuery) {
            showToast('Please type a username (starts with) or exact email to search.');
            return;
          }
          if (friendSearchQuery.length < 2) {
            showToast('Search query must be at least 2 characters long.');
            return;
          }
          isSearchingFriends = true;
          friendSearchError = null;
          updateInlineSearchResults();
          renderFindFriendsResults();
          executeFriendSearch(friendSearchQuery);
        }

        function clearInlineFriendSearch() {
          friendSearchQuery = '';
          friendSearchResults = [];
          isSearchingFriends = false;
          friendSearchError = null;
          const inlineInput = document.getElementById('inline-friend-search-input');
          if (inlineInput) { inlineInput.value = ''; inlineInput.focus(); }
          const modalInput = document.getElementById('friend-search-input');
          if (modalInput) modalInput.value = '';
          updateInlineSearchResults();
          renderFindFriendsResults();
        }

        function focusInlineFriendSearch() {
          const input = document.getElementById('inline-friend-search-input');
          if (input) {
            input.scrollIntoView({ behavior: 'smooth', block: 'center' });
            setTimeout(() => input.focus(), 250);
          } else {
            openFindFriendsModal();
          }
        }

        function updateInlineSearchResults() {
          const container = document.getElementById('inline-friend-search-results');
          if (container) {
            container.innerHTML = renderInlineFriendSearchResults();
          }
        }

        function renderInlineFriendSearchResults() {
          if (isSearchingFriends) {
            return `<div style="text-align:center;padding:18px;color:var(--muted);font-size:13px;background:rgba(255,255,255,0.02);border-radius:10px;">⏳ Searching registered users online...</div>`;
          }
          if (friendSearchError) {
            const isAuthErr = /sign in|session|account/i.test(friendSearchError);
            return `<div style="text-align:center;padding:18px;color:var(--danger);font-size:13px;background:rgba(255,59,48,0.05);border-radius:10px;">
              ${isAuthErr ? '🔒' : '⚠️'} ${esc(friendSearchError)}
              ${isAuthErr ? '<div style="margin-top:8px;"><a href="login.html" style="color:var(--ember);font-weight:700;text-decoration:none;font-size:12px;">Go to Login &rarr;</a></div>' : ''}
            </div>`;
          }
          if (friendSearchQuery && friendSearchQuery.length >= 2 && friendSearchResults.length === 0) {
            return `<div style="text-align:center;padding:18px;color:var(--muted);font-size:13px;background:rgba(255,255,255,0.02);border-radius:10px;">
              🔍 No registered users found matching "<b>${esc(friendSearchQuery)}</b>".<br>
              <span style="font-size:11.5px;color:var(--muted);opacity:0.8;">Make sure query starts with their username, or search by exact email.</span>
            </div>`;
          }
          if (friendSearchResults.length > 0) {
            return `
              <div style="margin-top:6px;">
                <div style="font-size:12.5px;font-weight:700;color:var(--ink);margin-bottom:8px;display:flex;align-items:center;justify-content:space-between;">
                  <span>🔎 Online Matches (${friendSearchResults.length})</span>
                  <button data-action="clear-inline-friend-search" style="background:none;border:none;color:var(--muted);font-size:11.5px;cursor:pointer;">Clear</button>
                </div>
                <div class="friends-grid">
                  ${friendSearchResults.map(user => renderUserSearchCard(user)).join('')}
                </div>
              </div>`;
          }
          return `<div style="font-size:12px;color:var(--muted);padding:4px 0;">💡 Search by username (starts with) or exact email to find and connect with friends online.</div>`;
        }

        function handleFriendSearchInput(val) {
          handleInlineFriendSearchInput(val);
        }

        async function executeFriendSearch(query, isSilent = false) {
          const cleanQ = (query || '').trim().replace(/^@/, '').trim();
          friendSearchQuery = cleanQ;

          if (!cleanQ || cleanQ.length < 2) {
            friendSearchResults = [];
            isSearchingFriends = false;
            friendSearchError = null;
            updateInlineSearchResults();
            renderFindFriendsResults();
            return;
          }

          const token = getAuthToken();
          if (!currentUser || !token || token.startsWith('offline_') || token.includes('offline_')) {
            friendSearchResults = [];
            isSearchingFriends = false;
            friendSearchError = 'Please sign in or create an account to search for friends.';
            updateInlineSearchResults();
            renderFindFriendsResults();
            return;
          }

          isSearchingFriends = true;
          friendSearchError = null;
          if (!isSilent) {
            updateInlineSearchResults();
            renderFindFriendsResults();
          }

          try {
            const res = await apiFetch(`/api/users/search?q=${encodeURIComponent(cleanQ)}`);
            const data = await res.json().catch(() => ({}));
            if (res.ok && data.success) {
              friendSearchResults = Array.isArray(data.users) ? data.users : [];
              friendSearchError = null;
            } else {
              friendSearchResults = [];
              if (res.status === 401 || (data && (data.code === 'UNAUTHORIZED' || data.code === 'SESSION_EXPIRED'))) {
                friendSearchError = 'Please sign in or create an account to search for friends.';
              } else {
                friendSearchError = data.error || 'Failed to search users. Please try again.';
              }
            }
          } catch (err) {
            friendSearchResults = [];
            if (err.status === 401 || err.message === 'UNAUTHORIZED' || err.code === 'UNAUTHORIZED') {
              friendSearchError = 'Please sign in or create an account to search for friends.';
            } else {
              friendSearchError = 'Could not reach server. Please check your connection.';
            }
          } finally {
            isSearchingFriends = false;
            updateInlineSearchResults();
            renderFindFriendsResults();
            const modalInput = document.getElementById('friend-search-input');
            if (modalInput && document.activeElement === modalInput) {
              modalInput.focus();
            }
          }
        }

        async function handleAddFriend(btn, targetUsername) {
          if (!currentUser) {
            showToast('Please sign in or create an account to add friends.');
            closeFindFriendsModal();
            setTab('account');
            return;
          }
          const normTarget = (targetUsername || '').trim();
          if (!normTarget) return;

          if (SYSTEM_ACCOUNT_SET.has(normTarget.toLowerCase())) {
            showToast('ℹ️ Community guides and bot accounts cannot accept friend requests.', 'info');
            return;
          }

          let originalHtml = '';
          if (btn) {
            btn.disabled = true;
            originalHtml = btn.innerHTML;
            btn.innerHTML = '<span>⏳ Sending...</span>';
          }

          try {
            const res = await apiFetch('/api/friends/add', {
              method: 'POST',
              body: JSON.stringify({ friendUsername: normTarget })
            });
            const data = await res.json().catch(() => ({}));
            if (res.ok && data.success) {
              cachedOutgoingRequests.add(normTarget.toLowerCase());
              showToast(`📩 ${data.message || `Friend request sent to @${normTarget}!`}`);
            } else {
              showToast(`❌ ${data.error || 'Failed to send friend request.'}`);
            }
          } catch (err) {
            showToast('❌ Network error while sending friend request.');
          } finally {
            if (btn) {
              btn.disabled = false;
              if (originalHtml) btn.innerHTML = originalHtml;
            }
            await loadSocialData(true);
            updateFriendsBadge();
            if (friendSearchQuery && friendSearchQuery.length >= 2) {
              await executeFriendSearch(friendSearchQuery, true);
            }
            renderFindFriendsResults();
            updateInlineSearchResults();
            if (activeTab === 'account' || activeTab === 'friends') {
              render();
            }
          }
        }

        async function handleAcceptRequest(btn, targetUsername) {
          const normTarget = (targetUsername || '').trim();
          if (!currentUser || !normTarget) return;

          let originalHtml = '';
          if (btn) {
            btn.disabled = true;
            originalHtml = btn.innerHTML;
            btn.innerHTML = '<span>⏳ Accepting...</span>';
          }

          try {
            const res = await apiFetch('/api/friends/accept', {
              method: 'POST',
              body: JSON.stringify({ friendUsername: normTarget })
            });
            const data = await res.json().catch(() => ({}));
            if (res.ok && data.success) {
              showToast(`🎉 You are now friends with @${normTarget}!`);
            } else {
              showToast(`❌ ${data.error || 'Failed to accept friend request.'}`);
            }
          } catch (err) {
            showToast('❌ Network error while accepting friend request.');
          } finally {
            if (btn) {
              btn.disabled = false;
              if (originalHtml) btn.innerHTML = originalHtml;
            }
            await loadSocialData(true);
            updateFriendsBadge();
            if (friendSearchQuery && friendSearchQuery.length >= 2) {
              await executeFriendSearch(friendSearchQuery, true);
            }
            renderFindFriendsResults();
            updateInlineSearchResults();
            if (activeTab === 'account' || activeTab === 'friends') {
              render();
            }
          }
        }

        async function handleRejectRequest(btn, targetUsername) {
          const normTarget = (targetUsername || '').trim();
          if (!currentUser || !normTarget) return;

          let originalHtml = '';
          if (btn) {
            btn.disabled = true;
            originalHtml = btn.innerHTML;
            btn.innerHTML = '<span>⏳ Rejecting...</span>';
          }

          try {
            const res = await apiFetch('/api/friends/reject', {
              method: 'POST',
              body: JSON.stringify({ friendUsername: normTarget })
            });
            const data = await res.json().catch(() => ({}));
            if (res.ok && data.success) {
              showToast(`🗑️ Friend request rejected.`);
            } else {
              showToast(`❌ ${data.error || 'Failed to reject friend request.'}`);
            }
          } catch (err) {
            showToast('❌ Network error while rejecting friend request.');
          } finally {
            if (btn) {
              btn.disabled = false;
              if (originalHtml) btn.innerHTML = originalHtml;
            }
            await loadSocialData(true);
            updateFriendsBadge();
            if (friendSearchQuery && friendSearchQuery.length >= 2) {
              await executeFriendSearch(friendSearchQuery, true);
            }
            renderFindFriendsResults();
            updateInlineSearchResults();
            if (activeTab === 'account' || activeTab === 'friends') {
              render();
            }
          }
        }

        async function handleCancelRequest(btn, targetUsername) {
          const normTarget = (targetUsername || '').trim();
          if (!currentUser || !normTarget) return;

          let originalHtml = '';
          if (btn) {
            btn.disabled = true;
            originalHtml = btn.innerHTML;
            btn.innerHTML = '<span>⏳ Cancelling...</span>';
          }

          try {
            const res = await apiFetch('/api/friends/cancel', {
              method: 'POST',
              body: JSON.stringify({ friendUsername: normTarget })
            });
            const data = await res.json().catch(() => ({}));
            if (res.ok && data.success) {
              cachedOutgoingRequests.delete(normTarget.toLowerCase());
              showToast(`🗑️ Friend request cancelled.`);
            } else {
              showToast(`❌ ${data.error || 'Failed to cancel friend request.'}`);
            }
          } catch (err) {
            showToast('❌ Network error while cancelling friend request.');
          } finally {
            if (btn) {
              btn.disabled = false;
              if (originalHtml) btn.innerHTML = originalHtml;
            }
            await loadSocialData(true);
            updateFriendsBadge();
            if (friendSearchQuery && friendSearchQuery.length >= 2) {
              await executeFriendSearch(friendSearchQuery, true);
            }
            renderFindFriendsResults();
            updateInlineSearchResults();
            if (activeTab === 'account' || activeTab === 'friends') {
              render();
            }
          }
        }

        function addFriendAction(targetUsername) { return handleAddFriend(null, targetUsername); }
        function cancelFriendRequestAction(targetUsername) { return handleCancelRequest(null, targetUsername); }
        function acceptFriendAction(targetUsername) { return handleAcceptRequest(null, targetUsername); }
        function rejectFriendAction(targetUsername) { return handleRejectRequest(null, targetUsername); }

        async function removeFriendAction(targetUsername) {
          if (!confirm(`Are you sure you want to remove @${targetUsername} from your friends?`)) return;
          try {
            const res = await apiFetch('/api/friends/remove', {
              method: 'POST',
              body: JSON.stringify({ friendUsername: targetUsername })
            });
            const data = await res.json();
            if (res.ok && data.success) {
              showToast(`Removed @${targetUsername} from friends.`);
              await loadFriendsList();
              if (friendSearchQuery) {
                await executeFriendSearch(friendSearchQuery);
              } else {
                render();
              }
            } else {
              showToast(`❌ ${data.error || 'Failed to remove friend.'}`);
            }
          } catch (err) {
            showToast('⚠️ Could not connect to server.');
          }
        }

        async function sendNudgeAction(friendUsername, emoji, friendUid) {
          const reactionEmoji = emoji || '🔥';
          try {
            const res = await apiFetch('/api/friends/nudge', {
              method: 'POST',
              body: JSON.stringify({ friendUsername, emoji: reactionEmoji })
            });
            const data = await res.json().catch(() => ({}));
            if (res.ok && data.success) {
              showToast(data.message || `You nudged @${friendUsername}! ${reactionEmoji}`);
            } else {
              showToast(data.error || 'Could not send nudge.', 'error');
            }
          } catch (err) {
            showToast('Could not send nudge. Please check your connection.', 'error');
          }
        }

        function renderFriendsPage() {
          if (!currentUser) {
            return `
        <div class="friends-container" style="align-items:center;padding:40px 16px;text-align:center;">
          <div class="friend-card" style="max-width:440px;width:100%;align-items:center;text-align:center;gap:16px;">
            <div style="font-size:48px;">👥</div>
            <h2 style="font-size:20px;font-weight:800;color:var(--ink);margin:0;">Connect with Habit Partners</h2>
            <p style="font-size:13.5px;color:var(--muted);margin:0;line-height:1.5;">
              Sign in to search for friends by username, keep each other accountable with habit streaks, and send motivation nudges with strict privacy protection.
            </p>
            <button class="friend-add-btn" data-action="set-tab" data-tab="account" style="padding:10px 24px;font-size:14px;border-radius:var(--radius-xl);">
              🔐 Sign In to HabbitTracker
            </button>
          </div>
        </div>
        `;
          }

          const hasSearch = friendSearchQuery.length > 0;

          return `
      <div class="friends-container" id="profile-friends-section" style="scroll-margin-top:24px;">
        <!-- Friends Section Header -->
        <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;padding-bottom:4px;">
          <div>
            <h2 class="stitle" style="margin:0;display:flex;align-items:center;gap:8px;font-size:18px;">
              <span>👥 Friends &amp; Habit Partners</span>
              <span style="font-size:12px;color:var(--muted);font-weight:700;">(${cachedFriends.length})</span>
              <span id="section-friends-incoming-badge" style="${cachedFriendRequests && cachedFriendRequests.length > 0 ? '' : 'display:none;'}background:var(--ember);color:#fff;border-radius:10px;padding:2px 8px;font-size:11px;font-weight:800;">${cachedFriendRequests ? cachedFriendRequests.length : 0} incoming</span>
              <button data-action="open-privacy-info" style="background:none;border:none;color:var(--muted);cursor:pointer;padding:0;display:flex;align-items:center;justify-content:center;" title="Privacy Info">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line></svg>
              </button>
            </h2>
            <div style="font-size:12px;color:var(--muted);margin-top:3px;">
              Connect with friends to share streaks, send nudges, and stay accountable.
            </div>
          </div>
          <div style="display:flex;align-items:center;gap:8px;">
            <button data-action="focus-inline-friend-search" class="btn btn-secondary" style="padding:6px 12px;font-size:12px;font-weight:700;display:inline-flex;align-items:center;gap:5px;border-radius:var(--radius-md);background:rgba(255,90,54,0.12);color:var(--ember);border:1px solid rgba(255,90,54,0.25);">
              <span>+</span> <span>Find Friends</span>
            </button>
            <button data-action="refresh-friends-list" style="background:none;border:none;color:var(--ember);font-size:12px;font-weight:700;cursor:pointer;display:inline-flex;align-items:center;gap:4px;">
              🔄 Refresh
            </button>
          </div>
        </div>

        <!-- Friends Weekly Consistency Leaderboard -->
        ${renderFriendsLeaderboard()}

        <!-- Online Friend Search Bar & Discovery -->
        <div class="card" style="margin-top:14px;padding:16px 18px;display:flex;flex-direction:column;gap:12px;background:rgba(255,255,255,0.03);border:1px solid rgba(255,255,255,0.08);">
          <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;">
            <div style="font-size:14.5px;font-weight:800;color:var(--ink);display:flex;align-items:center;gap:6px;">
              <span>🔎</span> <span>Search &amp; Connect with Friends</span>
            </div>
            <span style="font-size:11px;background:rgba(255,90,54,0.12);color:var(--ember);padding:2px 8px;border-radius:12px;font-weight:700;">
              🌐 Online Search
            </span>
          </div>
          
          <div style="display:flex;gap:8px;align-items:center;">
            <div style="position:relative;flex:1;">
              <input 
                id="inline-friend-search-input" 
                aria-label="Search friends by username or email"
                type="text" 
                value="${esc(friendSearchQuery)}"
                placeholder="Search by username (starts with) or exact email..." 
                data-input-action="inline-friend-search"
                data-keydown-action="inline-friend-search-enter"
                style="width:100%;padding:10px 36px 10px 14px;background:var(--bg-elevated);border:1px solid var(--border);border-radius:var(--radius-lg);color:var(--ink);font-size:13.5px;"
              />
              ${friendSearchQuery ? `
                <button data-action="clear-inline-friend-search" style="position:absolute;right:10px;top:50%;transform:translateY(-50%);background:none;border:none;color:var(--muted);cursor:pointer;font-size:14px;padding:4px;" title="Clear search">✕</button>
              ` : ''}
            </div>
            <button 
              class="btn btn-primary" 
              data-action="execute-inline-friend-search"
              style="padding:10px 18px;font-size:13.5px;font-weight:700;display:inline-flex;align-items:center;gap:6px;background:var(--ember);white-space:nowrap;border-radius:var(--radius-lg);box-shadow:0 2px 10px rgba(255,90,54,0.3);"
            >
              <span>🔍</span> <span>Search</span>
            </button>
          </div>

          <!-- Inline Search Results -->
          <div id="inline-friend-search-results">
            ${renderInlineFriendSearchResults()}
          </div>
        </div>

        <!-- Pending Friend Requests -->
        ${cachedFriendRequests && cachedFriendRequests.length > 0 ? `
          <div style="display:flex;flex-direction:column;gap:12px;margin-top:16px;">
            <div style="font-size:15px;font-weight:800;color:var(--ember);display:flex;align-items:center;gap:6px;">
              <span>🔔 Pending Friend Requests</span>
              <span style="font-size:12px;color:var(--muted);font-weight:600;">(${cachedFriendRequests.length})</span>
            </div>
            <div class="friends-grid">
              ${cachedFriendRequests.map(req => `
                <div class="friend-card" style="border-color:rgba(255,90,54,0.3);background:rgba(255,90,54,0.03);">
                  <div class="friend-card-header">
                    <div class="friend-avatar">
                      ${renderAvatarHtml(req.photo, req.username, '', (req.username || 'U').charAt(0).toUpperCase())}
                    </div>
                    <div class="friend-meta">
                      <div class="friend-name">${esc(req.fullName || req.username)}</div>
                      <div class="friend-username">@${esc(req.username)}</div>
                    </div>
                  </div>
                  <div style="font-size:13px;color:var(--muted);margin-bottom:12px;">Wants to be your habit partner.</div>
                  <div style="display:flex;gap:8px;justify-content:flex-end;">
                    <button class="btn btn-secondary" style="padding:6px 12px;font-size:13px;" data-action="reject-friend-request" data-username="${esc(req.username)}">Reject</button>
                    <button class="btn btn-primary" style="padding:6px 12px;font-size:13px;background:var(--ember);" data-action="accept-friend-request" data-username="${esc(req.username)}">Accept</button>
                  </div>
                </div>
              `).join('')}
            </div>
          </div>
        ` : ''}

        <!-- Confirmed Friends Section -->
        <div style="display:flex;flex-direction:column;gap:12px;margin-top:8px;">
          <div style="display:flex;align-items:center;justify-content:space-between;">
            <div style="font-size:15px;font-weight:800;color:var(--ink);display:flex;align-items:center;gap:6px;">
              <span>👥 My Friends</span>
              <span style="font-size:12px;color:var(--muted);font-weight:600;">(${cachedFriends.length})</span>
            </div>
          </div>

          ${isSocialLoading && cachedFriends.length === 0 ? `
            <div class="card" style="padding:36px 20px;text-align:center;display:flex;flex-direction:column;align-items:center;gap:8px;">
              <div style="font-size:24px;animation:spin 1s linear infinite;display:inline-block;">🔄</div>
              <div style="font-size:14px;font-weight:700;color:var(--ink);">Loading friends...</div>
            </div>
          ` : socialLoadError && cachedFriends.length === 0 ? `
            <div class="card" style="padding:32px 20px;text-align:center;display:flex;flex-direction:column;align-items:center;gap:10px;border-color:rgba(255,90,54,0.3);background:rgba(255,90,54,0.03);">
              <div style="font-size:32px;">⚠️</div>
              <div style="font-size:15px;font-weight:800;color:var(--ink);">Failed to Load Friends</div>
              <p style="font-size:12.5px;color:var(--muted);max-width:360px;margin:0;line-height:1.4;">
                ${esc(socialLoadError)}
              </p>
              <button data-action="load-friends-list" class="btn btn-secondary" style="padding:7px 18px;font-size:12.5px;font-weight:700;color:var(--ember);border:1px solid rgba(255,90,54,0.3);border-radius:var(--radius-md);margin-top:4px;">
                🔄 Try Again
              </button>
            </div>
          ` : cachedFriends.length === 0 ? `
            <div class="card" style="padding:40px 24px;text-align:center;display:flex;flex-direction:column;align-items:center;gap:12px;">
              <div style="font-size:40px;">🤝</div>
              <div style="font-size:16px;font-weight:800;color:var(--ink);">No friends added yet</div>
              <p style="font-size:13px;color:var(--muted);max-width:380px;margin:0;line-height:1.5;">
                Connect with your friends to track habits together, motivate each other with nudges, and celebrate your streaks! Search for a username above to get started.
              </p>
            </div>
          ` : `
            <div class="friends-grid">
              ${cachedFriends.map(friend => renderAcceptedFriendCard(friend)).join('')}
            </div>
          `}
        </div>
      </div>
      `;
        }

        function renderUserSearchCard(user) {
          const targetUname = (user.username || '').toLowerCase();
          const myUname = (currentUser || '').toLowerCase();
          const isSelf = user.isSelf || (targetUname === myUname);

          if (isSelf) {
            const initial = (user.username || 'U').charAt(0).toUpperCase();
            const avatarHtml = renderAvatarHtml(user.photo, user.username, '', initial);
            return `
            <div class="friend-card" style="border-color:rgba(255, 90, 54, 0.4);background:rgba(255, 90, 54, 0.05);">
              <div class="friend-card-header">
                <div class="friend-avatar" style="border:2px solid var(--ember);">
                  ${avatarHtml}
                </div>
                <div class="friend-meta">
                  <div class="friend-name" style="display:flex;align-items:center;gap:6px;">
                    ${esc(user.fullName || user.username)}
                    <span style="font-size:10px;background:var(--ember);color:#fff;padding:2px 7px;border-radius:10px;font-weight:700;">YOU</span>
                  </div>
                  <div class="friend-username">@${esc(user.username)}</div>
                </div>
              </div>
              <div style="font-size:12px;color:var(--muted);margin-top:10px;line-height:1.4;">
                💡 This is your profile. Share your username <b>@${esc(user.username)}</b> with your friends so they can add you!
              </div>
            </div>`;
          }

          const isAlreadyFriend = user.status === 'friends' || user.isFriend || cachedFriends.some(f => (f.username || '').toLowerCase() === targetUname);
          if (isAlreadyFriend) {
            const friendObj = cachedFriends.find(f => (f.username || '').toLowerCase() === targetUname) || user;
            return renderAcceptedFriendCard(friendObj);
          }

          const isReqReceived = user.status === 'request_received' || user.isRequestReceived || cachedFriendRequests.some(r => (typeof r === 'string' ? r : r.username || '').toLowerCase() === targetUname);
          const isReqSent = user.status === 'request_sent' || user.isRequestSent || cachedOutgoingRequests.has(targetUname);

          const initial = (user.username || 'U').charAt(0).toUpperCase();
          const avatarHtml = renderAvatarHtml(user.photo, user.username, '', initial);

          const isSystem = !!(user.isSystemAccount || user.role === 'system' || SYSTEM_ACCOUNT_SET.has(targetUname));

          let actionButtonHtml = '';
          if (isSystem) {
            actionButtonHtml = `
              <div style="display:inline-flex;align-items:center;gap:6px;padding:6px 12px;border-radius:12px;background:rgba(255,255,255,0.06);border:1px solid var(--border);color:var(--muted);font-size:12px;font-weight:700;">
                <span>🤖</span> <span>Community Guide</span>
              </div>`;
          } else if (isReqReceived) {
            actionButtonHtml = `
              <div style="display:flex;gap:6px;">
                <button type="button" class="btn btn-secondary" style="padding:6px 10px;font-size:12px;" data-action="reject-friend-request" data-username="${esc(user.username)}">Reject</button>
                <button type="button" class="friend-add-btn" style="background:var(--ember);color:#fff;padding:6px 12px;" data-action="accept-friend-request" data-username="${esc(user.username)}"><span>✅ Accept</span></button>
              </div>`;
          } else if (isReqSent) {
            actionButtonHtml = `<button type="button" class="friend-add-btn" style="background:var(--secondary);color:var(--muted);border:1px solid var(--border);" data-action="cancel-friend-request" data-username="${esc(user.username)}"><span>❌ Cancel Request</span></button>`;
          } else {
            actionButtonHtml = `<button type="button" class="friend-add-btn" data-action="add-friend" data-username="${esc(user.username)}"><span>+ Add Friend</span></button>`;
          }

          return `
      <div class="friend-card">
        <div class="friend-card-header">
          <div class="friend-avatar">
            ${avatarHtml}
          </div>
          <div class="friend-meta">
            <div class="friend-name">${esc(user.fullName || user.username)}</div>
            <div class="friend-username">@${esc(user.username)}</div>
          </div>
        </div>

        <div style="font-size:12.5px;color:var(--muted);margin-bottom:14px;display:flex;align-items:center;justify-content:space-between;">
          <div style="display:flex;align-items:center;gap:6px;">
            ${isSystem ? `<span>✨</span> <span>Community Partner</span>` : `
            <svg style="width:14px;height:14px;color:var(--muted);" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
              <rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect>
              <path d="M7 11V7a5 5 0 0 1 10 0v4"></path>
            </svg>
            <span>Active Partner</span>
            `}
          </div>
        </div>

        <div style="display:flex;justify-content:flex-end;">
          ${actionButtonHtml}
        </div>
      </div>
      `;
        }

        function renderAcceptedFriendCard(friend) {
          const initial = (friend.username || 'U').charAt(0).toUpperCase();
          const avatarHtml = renderAvatarHtml(friend.photo, friend.username, '', initial);

          const streak = Number(friend.highestStreak) || 0;
          const completed = Number(friend.todayCompleted) || 0;
          const total = Number(friend.todayTotal) || 0;
          const bloodGroup = friend.bloodGroup && friend.bloodGroup !== 'Not specified' ? friend.bloodGroup : 'Not specified';

          return `
      <div class="friend-card">
        <div class="friend-card-header">
          <div class="friend-avatar">
            ${avatarHtml}
          </div>
          <div class="friend-meta">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
              <div class="friend-name">${esc(friend.fullName || friend.username)}</div>
            </div>
            <div class="friend-username">@${esc(friend.username)}</div>
          </div>
        </div>

        <!-- Blood Group Display -->
        <div>
          <span class="friend-blood-badge">🩸 Blood Group: ${esc(bloodGroup)}</span>
        </div>

        <!-- Friend Activity Display -->
        <div class="friend-activity-box">
          <div class="friend-stat-text">
            <span>🔥 ${esc(friend.username)} is on a ${streak}-day streak!</span>
          </div>
          <div class="friend-stat-text" style="color:var(--muted);font-size:12.5px;">
            <span>✅ ${esc(friend.username)} completed ${completed} out of ${total} habits today.</span>
          </div>
        </div>

        <!-- Motivation Nudge Buttons -->
        <div>
          <div style="font-size:11px;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:0.04em;margin-bottom:6px;">
            Send a Nudge:
          </div>
          <div class="friend-nudges-row">
            ${friend.uid && String(friend.uid).toLowerCase() !== (friend.username || '').toLowerCase() && String(friend.uid) !== 'null' ? `
            <button class="nudge-btn" data-action="send-nudge" data-username="${esc(friend.username)}" data-emoji="🔥" data-uid="${esc(friend.uid)}" title="Send Fire Nudge">
              🔥 Fire
            </button>
            <button class="nudge-btn" data-action="send-nudge" data-username="${esc(friend.username)}" data-emoji="👏" data-uid="${esc(friend.uid)}" title="Send Clap">
              👏 Clap
            </button>
            <button class="nudge-btn" data-action="send-nudge" data-username="${esc(friend.username)}" data-emoji="💪" data-uid="${esc(friend.uid)}" title="Send Strength">
              💪 Flex
            </button>
            <button class="nudge-btn" data-action="send-nudge" data-username="${esc(friend.username)}" data-emoji="⚡" data-uid="${esc(friend.uid)}" title="Send Boost">
              ⚡ Boost
            </button>
            ` : `
            <button class="nudge-btn" disabled style="opacity:0.45;cursor:not-allowed;" title="This friend hasn't opened the app yet">
              🔥 Fire
            </button>
            <button class="nudge-btn" disabled style="opacity:0.45;cursor:not-allowed;" title="This friend hasn't opened the app yet">
              👏 Clap
            </button>
            <button class="nudge-btn" disabled style="opacity:0.45;cursor:not-allowed;" title="This friend hasn't opened the app yet">
              💪 Flex
            </button>
            <button class="nudge-btn" disabled style="opacity:0.45;cursor:not-allowed;" title="This friend hasn't opened the app yet">
              ⚡ Boost
            </button>
            `}
          </div>
          ${(!friend.uid || String(friend.uid).toLowerCase() === (friend.username || '').toLowerCase() || String(friend.uid) === 'null') ? `
            <div style="font-size:11.5px;color:var(--muted);margin-top:5px;font-style:italic;" title="This friend hasn't opened the app yet">
              ℹ️ This friend hasn't opened the app yet
            </div>
          ` : ''}
        </div>

        <!-- Direct Chat & Snapshot Button -->
        <div style="margin-top:10px;padding-top:10px;border-top:1px solid rgba(255,255,255,0.06); display:flex; gap:8px;">
          <button class="chat-snapshot-share-btn" data-action="open-direct-chat" data-username="${esc(friend.username)}" style="flex:1; justify-content:center; padding:8px 14px; border-radius:12px; background:rgba(255,90,54,0.12); border:1px solid rgba(255,90,54,0.28); color:var(--ember); font-size:12.5px; font-weight:800;">
            💬 Message${(() => {
              const conv = cachedConversationsMap[(friend.username || '').toLowerCase()];
              const u = conv ? (Number(conv.unreadCount) || 0) : 0;
              return u > 0 ? ` <span class="messages-hub-unread friend-chat-unread-badge" aria-label="${u} unread">${u}</span>` : '';
            })()}
          </button>
          <button class="chat-snapshot-share-btn" data-action="remove-friend" data-username="${esc(friend.username)}" style="flex:1; justify-content:center; padding:8px 14px; border-radius:12px; background:rgba(255,59,48,0.1); border:1px solid rgba(255,59,48,0.3); color:var(--danger); font-size:12.5px; font-weight:800;">
            ❌ Unfriend
          </button>
        </div>
      </div>
      `;
        }

        function renderAccountPage() {
          if (!currentUser) {
            window.location.replace('login.html');
            return '';
          }

          const bestStreak = getBestStreak();
          const allDone = getAllTimeDone();
          const todayStr = fmtDate(new Date());
          const todayDone = habits.filter(h => isScheduledFor(h, todayStr) && isDone(todayStr, h.id)).length;
          const todayTotal = habits.filter(h => isScheduledFor(h, todayStr)).length;
          const todayPct = todayTotal ? Math.round((todayDone / todayTotal) * 100) : 0;
          const initial = (currentUser || 'U').charAt(0).toUpperCase();
          const displayName = userProfile.fullName || (weeklyMeta && weeklyMeta.profileName) || currentUser;
          const displayPhoto = userProfile.photo || '';
          const displayClass = userProfile.className ? `<span style="background:rgba(56,189,248,0.12);color:#7dd3fc;border:1px solid rgba(56,189,248,0.25);padding:2px 8px;border-radius:8px;font-size:11px;font-weight:800;">Class: ${esc(userProfile.className)}</span>` : '';
          const displayBlood = userProfile.bloodGroup ? `<span style="background:rgba(255,90,54,0.14);color:var(--ember);border:1px solid rgba(255,90,54,0.25);padding:2px 8px;border-radius:8px;font-size:11px;font-weight:800;letter-spacing:0.02em;">🩸 ${esc(userProfile.bloodGroup)}</span>` : '';

          return `
    <div class="account-container">
      <!-- Profile Hero Banner -->
      <div class="profile-hero">
        <div class="profile-hero-top" style="display:flex;align-items:flex-start;justify-content:space-between;gap:12px;width:100%;">
          <div class="profile-avatar-block" style="display:flex;align-items:center;gap:16px;flex:1;min-width:0;">
            <div class="profile-avatar-circle" style="position:relative;overflow:hidden;cursor:pointer;" data-action="open-edit-profile" title="Click to Change Photo">
              ${renderAvatarHtml(displayPhoto, 'Avatar', 'width:100%;height:100%;object-fit:cover;', initial)}
              <div style="position:absolute;inset:0;background:rgba(0,0,0,0.35);display:flex;align-items:center;justify-content:center;opacity:0;transition:opacity .15s ease;" data-hover-opacity="1" >
                <svg style="width:18px;height:18px;color:#fff;" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
                  <path stroke-linecap="round" stroke-linejoin="round" d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z"></path>
                  <path stroke-linecap="round" stroke-linejoin="round" d="M15 13a3 3 0 11-6 0 3 3 0 016 0z"></path>
                </svg>
              </div>
            </div>
            <div class="profile-info" style="min-width:0;flex:1;">
              <h2>
                ${esc(displayName)}
                ${userProfile.fullName && userProfile.fullName !== currentUser ? `<span style="font-size:12px;font-weight:600;color:var(--muted);margin-left:2px;">(@${esc(currentUser)})</span>` : ''}
                ${isPro() ? `<span class="pro-badge-brand" style="font-size:11px;">⭐ ${esc(currentPlan.toUpperCase())}</span>` : ''}
              </h2>
              <p>Member of HabbitTracker • Local-First &amp; Privacy-First</p>
              <div class="profile-badge-row">
                ${displayBlood}
                ${displayClass}
                <span class="badge-plan" style="background:rgba(255,114,82,0.12);color:var(--ember);border:1px solid rgba(255,114,82,0.3);cursor:pointer;" data-action="set-tab" data-tab="friends" title="View Friends & Partners">👥 ${cachedFriends.length} ${cachedFriends.length === 1 ? 'Friend' : 'Friends'}</span>
              </div>
            </div>
          </div>

          <!-- Top-Right Corner Upcoming Button -->
          <button type="button" class="profile-upcoming-btn" data-action="show-pricing-modal" data-tab="roadmap" title="View All Upcoming Features & Product Roadmap">
            <span class="upcoming-pulse-dot"></span>
            <span>Upcoming</span>
            <span style="font-size:10px;opacity:0.85;">✨</span>
          </button>
        </div>

        <div class="profile-actions-bar">
          <button class="data-btn profile-action-btn" data-action="open-edit-profile" title="Edit Profile Details">
            <span style="color:var(--ember);">✏️</span>
            <span>Edit Profile</span>
          </button>
          <button class="data-btn profile-action-btn" data-action="scroll-to" data-scroll-target="profile-progress-section" title="View Habit Progress & Activity Heatmap">
            <span style="color:var(--ember);">📊</span>
            <span>Habit Progress</span>
          </button>
          <button class="data-btn profile-action-btn" data-action="open-find-friends" title="Find Friends & Partners" id="profile-friends-entry-btn">
            <span>👥 Friends (${cachedFriends.length})</span>
            <span id="profile-friends-incoming-badge" style="${cachedFriendRequests && cachedFriendRequests.length > 0 ? '' : 'display:none;'}background:var(--ember);color:#fff;border-radius:10px;padding:1px 6px;font-size:11px;font-weight:800;margin-left:4px;">${cachedFriendRequests ? cachedFriendRequests.length : 0}</span>
          </button>
          <button class="data-btn profile-action-btn" data-action="set-tab" data-tab="history" title="View Habit Activity History & Log" id="profile-history-entry-btn">
            <span style="color:var(--ember);">📜</span>
            <span>History</span>
          </button>
        </div>
      </div>

      <!-- Quick Metrics Grid -->
      <div class="dash-stats-grid">
        <div class="dash-stat-tile">
          <div class="dash-stat-val">${habits.length}</div>
          <div class="dash-stat-lbl">Active Habits</div>
        </div>
        <div class="dash-stat-tile">
          <div class="dash-stat-val gold">🔥 ${bestStreak}</div>
          <div class="dash-stat-lbl">Best Streak (Days)</div>
        </div>
        <div class="dash-stat-tile">
          <div class="dash-stat-val accent">✅ ${allDone}</div>
          <div class="dash-stat-lbl">Total Completed</div>
        </div>
        <div class="dash-stat-tile">
          <div class="dash-stat-val violet">📊 ${todayPct}%</div>
          <div class="dash-stat-lbl">Today's Rate</div>
        </div>
      </div>

      <!-- Habit Progress & 52-Week Activity Heatmap (Shifted directly into Profile) -->
      ${renderAnalytics()}



      <!-- Rock-Solid Cloud & Local Backup Hub -->
      <div class="cloud-control-card">
        <div class="cloud-control-header">
          <div class="cloud-control-title">
            <span>🛡️ Cloud Account &amp; Local Backup Hub</span>
          </div>
          <div style="font-size:11px;color:var(--muted);font-family:var(--mono);" id="cloud-status-badge">
            ${localStorage.getItem('cloud_account_last_sync') ? '☁️ Synced: ' + esc(localStorage.getItem('cloud_account_last_sync')) : '🟢 Cloud Sync: Ready'}
          </div>
        </div>
        <p style="font-size:12.5px;color:var(--muted);margin:0;line-height:1.5;">
          Your habits, completions, and streaks are backed up directly to your personal HabbitTracker account online with <b>zero-OAuth Cloud Sync</b>. Restore anywhere, anytime on any device with 1 click.
        </p>

        <!-- Primary Zero-OAuth Cloud Actions -->
        <div class="cloud-btn-group" style="margin-top:12px;">
          <button class="cloud-action-btn primary" data-action="backup-cloud" style="background:var(--ember);color:#fff;font-weight:800;border:none;box-shadow:0 3px 12px rgba(255,90,54,0.35);">
            <span id="cloud-account-spin">☁️</span> Backup to Cloud Account
          </button>
          <button class="cloud-action-btn" data-action="restore-cloud" style="font-weight:700;">
            <span id="cloud-restore-spin">📥</span> Restore from Cloud Account
          </button>
          <button class="cloud-action-btn" data-action="export-backup">
            💾 Download Backup JSON
          </button>
          <button class="cloud-action-btn" data-action="import-backup">
            📂 Restore from JSON
          </button>
        </div>

        <div style="margin-top:14px;padding:10px 14px;background:rgba(34,197,94,0.08);border:1px solid rgba(34,197,94,0.25);border-radius:14px;font-size:12px;color:var(--ink);display:flex;align-items:center;gap:10px;">
          <span style="font-size:16px;">🛡️</span>
          <span style="line-height:1.4;"><b>100% Solid & Safe Backup:</b> Backup and Restore work directly on your HabbitTracker account and local device with zero Google 403 or OAuth permission errors.</span>
        </div>
      </div>

      <!-- Online Cloud Server & Network Sync Status Card -->
      <div class="card section" style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:12px;">
        <div>
          <div style="font-size:14px;font-weight:700;color:var(--ink);display:flex;align-items:center;gap:6px;">
            <span>🌐</span> <span>Online Cloud Network</span>
            <span style="font-size:11px;background:rgba(34,197,94,0.14);color:#22c55e;padding:2px 8px;border-radius:12px;font-weight:700;">🟢 Online Connected</span>
          </div>
          <div style="font-size:12px;color:var(--muted);margin-top:2px;">
            Connected to <code>${esc(API_BASE)}</code>. Search friends, sync streaks, and collaborate anywhere.
          </div>
        </div>
      </div>

      <!-- Account Session & Security Card -->
      <div class="card section" style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:16px;">
        <div>
          <div style="font-size:14px;font-weight:700;color:var(--ink);">Account Session</div>
          <div style="font-size:12px;color:var(--muted);margin-top:2px;">
            Logged in as <b>${esc(currentUser)}</b>. Log out to switch accounts or use guest mode.
          </div>
        </div>
        <button class="danger-action-btn" data-action="handle-logout">
          🚪 Log Out of Account
        </button>
      </div>

      <!-- Privacy & Data Deletion Card (Right to be Forgotten) -->
      <div class="card section" style="border: 1px solid rgba(248,81,73,0.3); background: rgba(248,81,73,0.03); display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:16px;">
        <div>
          <div style="font-size:14px;font-weight:800;color:var(--crimson);display:flex;align-items:center;gap:6px;">
            <span>🛡️ Danger Zone: Right to be Forgotten</span>
          </div>
          <div style="font-size:12px;color:var(--muted);margin-top:2px;max-width:560px;line-height:1.5;">
            Permanently delete your account, authentication tokens, and all habits, history, streaks, and personal data from this browser and the server.
          </div>
        </div>
        <button class="danger-action-btn" data-action="handle-delete-account" style="background:linear-gradient(135deg,#DC2626,#991B1B);color:#fff;border:none;box-shadow:0 4px 14px rgba(220,38,38,0.35);cursor:pointer;" title="Permanently delete account and all data">
          🗑️ Delete Account &amp; All Data
        </button>
      </div>
    </div>
  `;
        }

        // =============================================
        // WEEKLY RENDER
        // =============================================
        function renderWeeklyPlanning() {
          return `<div class="card section">
    <div class="nav-row" style="margin-bottom:12px;">
      <h2 class="stitle" style="margin:0;">Weekly Planning</h2>
      <button class="clear-btn" data-action="clear-weekly-meta" aria-label="Clear planning">${trashIcon()} Clear</button>
    </div>
    <div class="plan-grid">
      <div class="plan-field"><label for="meta-focus">Weekly Focus</label>
        <input id="meta-focus" value="${esc(weeklyMeta.focus)}" data-input-action="update-meta" data-meta-key="focus" placeholder="Work on nutrition"/></div>
      <div class="plan-field"><label for="meta-reward">Reward</label>
        <input id="meta-reward" value="${esc(weeklyMeta.reward)}" data-input-action="update-meta" data-meta-key="reward" placeholder="Gaming night"/></div>
      <div class="plan-field"><label for="meta-affirmation">Affirmation</label>
        <input id="meta-affirmation" value="${esc(weeklyMeta.affirmation)}" data-input-action="update-meta" data-meta-key="affirmation" placeholder="I show up every day"/></div>
      <div class="plan-field"><label for="meta-goal">This week's goal (%)</label>
        <input type="number" id="meta-goal" min="0" max="100" step="5" value="${weeklyMeta.goalPercent ?? 90}" data-change-action="update-meta-goal" /></div>
    </div>
  </div>`;
        }

        function renderOverallProgress(dates) {
          let totalPossible = 0, totalDone = 0;
          const bars = dates.map(d => {
            const ds = fmtDate(d), sched = scheduledHabits(ds);
            totalPossible += sched.length;
            const done = sched.filter(h => isDone(ds, h.id)).length;
            totalDone += done;
            return { d, pct: sched.length ? Math.round((done / sched.length) * 100) : 0 };
          });
          if (totalPossible === 0) {
            return `<div class="card section">
      <h2 class="stitle">Overall Progress</h2>
      <div class="empty-state-box" style="margin:0;">
        <div class="empty-state-icon">${svgIcon('weekly')}</div>
        <div class="empty-state-title">This week's check-ins</div>
        <div class="empty-state-desc">Add habits on the Daily tab to track your 7-day consistency.</div>
        <button class="empty-state-btn" data-action="set-tab" data-tab="daily">Add habits</button>
      </div>
    </div>`;
          }

          const overallPct = totalPossible ? Math.round((totalDone / totalPossible) * 100) : 0;
          const goalPct = weeklyMeta.goalPercent ?? 90;
          let goalBadge = '';
          if (overallPct >= goalPct) {
            goalBadge = `<div style="color:var(--accent);font-weight:700;font-size:14px;">🎯 Goal Achieved!</div>`;
          } else {
            goalBadge = `<div style="color:var(--muted);font-size:13px;">${goalPct - overallPct}% more needed to hit your goal</div>`;
          }
          const barsHtml = bars.map(b => `<div class="bar" title="${DAY_NAMES[(b.d.getDay() + 6) % 7]}: ${b.pct}%"><b style="height:${b.pct}%"></b></div>`).join('');
          const barLabels = bars.map(b => `<div class="bar-label" style="flex:1;">${DAY_NAMES[(b.d.getDay() + 6) % 7]}</div>`).join('');
          return `<div class="card section">
    <h2 class="stitle">Overall Progress</h2>
    <div style="display:flex;align-items:center;gap:20px;flex-wrap:wrap;">
      <div class="donut-wrap">${donutSVG(overallPct, 90, 10, true, goalPct)}</div>
      <div style="flex:1;min-width:170px;">
        <div class="bars" role="img" aria-label="Weekly bar chart">${barsHtml}</div>
        <div style="display:flex;">${barLabels}</div>
      </div>
    </div>
    <div class="stat-line"><span>Completed <b>${totalDone}</b></span><span>Total <b>${totalPossible}</b></span></div>
    <div class="stat-card" style="margin-top:16px;padding:12px;">${goalBadge}</div>
  </div>`;
        }

        function renderHabitTrackerGrid(dates) {
          if (habits.length === 0) {
            return `<div class="card section">
      <h2 class="stitle">Weekly Habit Grid</h2>
      <div class="empty-state-box" style="margin:0;">
        <div class="empty-state-icon">${svgIcon('monthly')}</div>
        <div class="empty-state-title">Weekly habit grid</div>
        <div class="empty-state-desc">Add your first habit below to monitor completion each day.</div>
        <div class="add-row" style="max-width:380px;margin:0 auto;">
          <input id="new-habit-input" placeholder="Add new habit..." aria-label="New habit name"
            data-keydown-action="add-habit-enter"/>
          <button class="add-btn" data-action="add-habit" aria-label="Add Habit">+ Add</button>
        </div>
      </div>
    </div>`;
          }

          const headerCells = dates.map(d => `<th scope="col">${DAY_NAMES[(d.getDay() + 6) % 7]}</th>`).join('');
          const rows = habits.length ? habits.map((h, index) => {
            if (editingHabitId === h.id) {
              return `<tr><td colspan="${dates.length + 2}">
        <div style="display:flex;gap:6px;align-items:center;">
          <input id="edit-input-${h.id}" value="${esc(h.name)}" aria-label="Habit name"
            style="flex:1;border:1px solid var(--line);border-radius:8px;padding:6px 9px;font-size:13px;background:rgba(15,23,42,0.5);color:var(--ink);"/>
          <input type="time" id="edit-time-${h.id}" class="time-input" value="${h.reminderTime || ''}" aria-label="Reminder time"/>
          <button class="icon-btn" data-action="save-habit-edit" data-habit-id="${esc(h.id)}" aria-label="Save">${checkIcon()}</button>
          <button class="icon-btn" data-action="cancel-habit-edit" aria-label="Cancel">✕</button>
        </div>
        <div class="day-chips-row" role="group" aria-label="Weekly schedule">${dayChips(h)}</div>
      </td></tr>`;
            }
            const todayStr = fmtDate(new Date());
            const cells = dates.map(d => {
              const ds = fmtDate(d);
              if (!isScheduledFor(h, ds)) return `<td aria-label="${esc(h.name)} ${ds} Not scheduled"><div style="color:var(--muted);font-size:12px;">—</div></td>`;
              const done = isDone(ds, h.id);
              const isToday = ds === todayStr;
              const isPast = ds < todayStr;
              
              let dotClass = '';
              let dotContent = '';
              let tooltip = '';

              if (done) {
                dotClass = 'done';
                dotContent = `<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="#fff" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`;
                tooltip = `✓ Completed in Daily (${ds})`;
              } else if (isToday) {
                dotClass = 'pending-today';
                tooltip = `Pending in Daily for Today (${ds})`;
              } else if (isPast) {
                dotClass = 'missed';
                tooltip = `Missed on ${ds}`;
              } else {
                dotClass = 'future';
                tooltip = `Scheduled for ${ds}`;
              }

              return `<td>
                <div class="weekly-matrix-dot ${dotClass}"
                     role="status"
                     aria-label="${esc(h.name)} ${ds}: ${done ? 'Completed' : 'Not completed'}"
                     title="${tooltip}"
                     data-action="weekly-matrix-hint">
                  ${dotContent}
                </div>
              </td>`;
            }).join('');
            const pct = habitWeekPercent(h.id, dates);
            const streak = getStreak(h, fmtDate(new Date()));
            const sb = streak >= 2 ? `<span class="streak-badge" title="Streak: ${streak}d">🔥${streak}</span>` : '';
            const alarmBadge = h.reminderTime ? `<span class="reminder-badge" style="font-size:9.5px;padding:1px 5px;margin-left:4px;cursor:pointer;" data-action="open-alarm" data-type="habit" data-id="${esc(h.id)}" title="Alarm: ${esc(formatLogTime(h.reminderTime))}">⏰${esc(formatLogTime(h.reminderTime))}</span>` : '';
            const col = h.reminderTime ? 'color:var(--ember);' : '';
            const ac = `<button class="icon-btn" style="width:18px;height:18px;${col}"
              data-action="open-alarm" data-type="habit" data-id="${esc(h.id)}" aria-label="${esc(h.name)} Alarm" title="${h.reminderTime ? 'Alarm set for ' + esc(formatLogTime(h.reminderTime)) : 'Set Alarm'}">${bellIcon()}</button>`;
            return `<tr>
      <td scope="row"><span style="vertical-align:middle;">${esc(h.name)}</span>${sb}${alarmBadge}${ac}
        <button class="icon-btn" style="width:18px;height:18px;" data-action="edit-habit" data-habit-id="${esc(h.id)}" aria-label="${esc(h.name)} Edit">${pencilIcon()}</button>
        <button class="icon-btn" style="width:18px;height:18px;" data-action="delete-habit" data-habit-id="${esc(h.id)}" aria-label="${esc(h.name)} Delete">${trashIcon()}</button>
      </td>${cells}
      <td class="prog-cell">${pct}%</td>
    </tr>`;
          }).join('') : `<tr><td colspan="${dates.length + 2}" class="empty">No habits added yet.</td></tr>`;

          const focusSubtitle = (weeklyMeta.focus && weeklyMeta.focus.toLowerCase().trim() !== 'mattam na') ? `<span style="font-size:11.5px;font-weight:700;color:var(--tide);margin-left:8px;text-transform:none;">● Focus: ${esc(weeklyMeta.focus)}</span>` : '';
          return `<div class="card section">
    <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px;flex-wrap:wrap;gap:8px;">
      <div>
        <h2 class="stitle" style="margin:0;display:inline-flex;align-items:center;">Weekly Habit Matrix${focusSubtitle}</h2>
      </div>
      <span style="font-size:10.5px;color:var(--tide);font-weight:700;background:rgba(73,220,201,0.12);padding:3px 10px;border-radius:12px;border:1px solid rgba(73,220,201,0.25);display:inline-flex;align-items:center;gap:4px;">⚡ Auto-Synced with Daily</span>
    </div>
    <div class="table-responsive">
      <table class="habit-grid" role="grid" aria-label="Weekly habit grid">
        <thead><tr><th scope="col">Habit</th>${headerCells}<th scope="col">Progress</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
    <div class="add-row">
      <input id="new-habit-input" placeholder="Add new habit..." aria-label="New habit name"
        data-keydown-action="add-habit-enter"/>
      <button class="add-btn" data-action="add-habit" aria-label="Add Habit">+ Add</button>
    </div>
  </div>`;
        }

        function renderDayTaskCards(dates) {
          const todayStr = fmtDate(new Date());
          const cards = dates.map(d => {
            const ds = fmtDate(d), list = taskList(ds), pct = taskPercent(ds);
            const done = list.filter(t => t.done).length, left = list.length - done;
            const inputId = 'new-task-input-' + ds;
            const tasksHtml = list.length ? list.map(t => {
              if (editingTaskKey === (ds + '|' + t.id)) {
                return `<div class="day-task">
          <input id="edit-task-${esc(ds)}-${esc(t.id)}" value="${esc(t.name)}" aria-label="Task"
            style="flex:1;font-size:11px;border:1px solid var(--line);border-radius:6px;padding:3px 6px;background:rgba(15,23,42,0.5);color:var(--ink);"/>
          <button class="icon-btn" style="width:20px;height:20px;" data-action="save-task-edit" data-date="${esc(ds)}" data-task-id="${esc(t.id)}" aria-label="Save">${checkIcon()}</button>
        </div>`;
              }
              const taskAlarmBadge = t.reminderTime ? `<span class="reminder-badge" style="font-size:8.5px;padding:1px 4px;margin-left:3px;cursor:pointer;" data-action="open-alarm" data-type="task" data-id="${esc(t.id)}" data-date="${esc(ds)}" title="Alarm: ${esc(formatLogTime(t.reminderTime))}">⏰${esc(formatLogTime(t.reminderTime))}</span>` : '';
              return `<div class="day-task">
        <div class="mini-chk ${t.done ? 'done' : ''}" role="checkbox" aria-checked="${t.done}" aria-label="${esc(t.name)}"
          data-action="toggle-task" data-date="${esc(ds)}" data-task-id="${esc(t.id)}"></div>
        <span class="${t.done ? 'done' : ''}" data-dblclick-action="edit-task" data-date="${esc(ds)}" data-task-id="${esc(t.id)}">${esc(t.name)}</span>${taskAlarmBadge}
        <button class="icon-btn" style="width:16px;height:16px;${t.reminderTime ? 'color:var(--ember);' : ''}" data-action="open-alarm" data-type="task" data-id="${esc(t.id)}" data-date="${esc(ds)}" title="${t.reminderTime ? 'Alarm: ' + esc(formatLogTime(t.reminderTime)) : 'Set Alarm'}">${bellIcon()}</button>
        <button class="icon-btn" style="width:16px;height:16px;" data-action="delete-task" data-date="${esc(ds)}" data-task-id="${esc(t.id)}" aria-label="${esc(t.name)} Delete">${trashIcon()}</button>
      </div>`;
            }).join('') : `<div class="empty" style="padding:6px 0;font-size:11px;">no tasks</div>`;
            return `<div class="day-card ${ds === todayStr ? 'today' : ''}" role="region" aria-label="${DAY_NAMES[(d.getDay() + 6) % 7]} tasks">
      <div class="day-head">
        <div class="dname">${DAY_NAMES[(d.getDay() + 6) % 7]}</div>
        <div class="ddate">${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear().toString().slice(2)}</div>
      </div>
      <div class="donut-wrap" style="margin-bottom:8px;">${donutSVG(pct, 64, 7, true)}</div>
      <div>${tasksHtml}</div>
      <div class="add-row" style="margin-top:6px;gap:4px;">
        <input id="${inputId}" placeholder="+ task" aria-label="New task"
          style="font-size:11px;padding:5px 7px;" data-keydown-action="add-task-enter" data-date="${ds}" data-input-id="${inputId}"/>
      </div>
      <div class="stat-line" style="font-size:9.5px;">
        <span>Done <b style="font-size:11px;">${done}</b></span><span>Left <b style="font-size:11px;">${left}</b></span>
      </div>
    </div>`;
          }).join('');
          return `<div class="week-scroll" role="list">${cards}</div>`;
        }

        function renderWeekly() {
          const dates = getWeekDates(weekAnchor), f = dates[0], l = dates[6];
          const range = `${f.getDate()} ${MONTH_NAMES[f.getMonth()].slice(0, 3)} – ${l.getDate()} ${MONTH_NAMES[l.getMonth()].slice(0, 3)}`;
          return `<div class="card section">
    <div class="nav-row">
      <div class="nav-btn" role="button" aria-label="Previous week" data-action="shift-week" data-delta="-1">${chevLeft()}</div>
      <div class="nav-title">WEEK<b>${range}</b></div>
      <div class="nav-btn" role="button" aria-label="Next week" data-action="shift-week" data-delta="1">${chevRight()}</div>
    </div>
  </div>
  ${renderWeeklyPlanning()}
  ${renderOverallProgress(dates)}
  ${renderHabitTrackerGrid(dates)}`;
        }

        // =============================================
        // MONTHLY RENDER
        // =============================================
        function renderMonthly() {
          const dates = getMonthDates(monthAnchor);
          const monthLabel = `${MONTH_NAMES[monthAnchor.getMonth()]} ${monthAnchor.getFullYear()}`;
          const todayStr = fmtDate(new Date());
          let totalPct = 0, countedDays = 0;
          const bars = dates.map(d => {
            const ds = fmtDate(d), pct = dayPercent(ds);
            if (completions[ds]) { totalPct += pct; countedDays++; }
            return { d, pct: ds > todayStr ? 0 : pct, ds };
          });
          const overallPct = countedDays ? Math.round(totalPct / countedDays) : 0;
          const barsHtml = bars.map(b => `<div class="bar" title="${b.ds}: ${b.pct}%"><b style="height:${b.pct}%"></b></div>`).join('');
          const barLabels = bars.map(b => {
            const day = b.d.getDate();
            const isTarget = (day === 1 || day === 5 || day === 10 || day === 15 || day === 20 || day === 25 || day === 30 || (bars.length < 30 && day === bars.length));
            return `<div class="bar-label monthly-bar-label" style="flex:1;">${isTarget ? day : ''}</div>`;
          }).join('');

          const ranking = habits.map(h => {
            let done = 0, total = 0;
            dates.forEach(d => { const ds = fmtDate(d); if (ds <= todayStr && isScheduledFor(h, ds)) { total++; if (isDone(ds, h.id)) done++; } });
            return { name: h.name, pct: total ? Math.round((done / total) * 100) : 0 };
          }).sort((a, b) => b.pct - a.pct);

          const rankHtml = ranking.length ? ranking.map((r, i) => `
    <div class="rank-row">
      <div class="rank-num">${i + 1}</div>
      <div class="rank-name">${esc(r.name)}</div>
      <div class="rank-bar-track" aria-label="${r.pct}%"><div class="rank-bar-fill" style="width:${r.pct}%"></div></div>
      <div class="rank-pct">${r.pct}%</div>
    </div>`).join('') : `
    <div class="empty-state-box" style="padding:24px 14px;">
      <div style="font-size:28px;margin-bottom:6px;">🏆</div>
      <div style="font-size:14px;font-weight:700;color:var(--ink);margin-bottom:4px;">No Habit Rankings Yet</div>
      <div style="font-size:12px;color:var(--muted);max-width:280px;margin:0 auto 12px;">Add habits on the Daily tab to see your monthly consistency rankings.</div>
      <button class="empty-state-btn" data-action="set-tab" data-tab="daily" style="padding:7px 14px;font-size:11px;">⚡ Add Habits</button>
    </div>`;

          return `<div class="card section monthly-overview-card">
    <div class="nav-row" style="margin-bottom:12px;">
      <div class="nav-btn" role="button" aria-label="Previous month" data-action="shift-month" data-delta="-1">${chevLeft()}</div>
      <div class="nav-title">MONTH<b>${monthLabel}</b></div>
      <div class="nav-btn" role="button" aria-label="Next month" data-action="shift-month" data-delta="1">${chevRight()}</div>
    </div>
    <div class="donut-wrap monthly-donut-wrap">
      ${donutSVG(overallPct, 72, 7.5, true)}
      <div class="donut-label" style="font-size:10px;letter-spacing:0.08em;margin-top:2px;">${countedDays ? 'Overall Progress' : 'Awaiting Monthly Data'}</div>
    </div>
    <div class="bars monthly-bars" role="img" aria-label="Monthly bar chart">${barsHtml}</div>
    <div style="display:flex;align-items:center;">${barLabels}</div>
  </div>
  <div class="card section">
    <h2 class="stitle">Top Habits This Month</h2>${rankHtml}
  </div>`;
        }

        // =============================================
        // HISTORY RENDER
        // =============================================
        function renderHistory() {
          if (!habits.length) {
            return `<div class="card section">
      <div class="empty-state-box" style="padding:48px 16px;">
        <div class="empty-state-icon">${svgIcon('history')}</div>
        <div class="empty-state-title">No past check-ins yet</div>
        <div class="empty-state-desc">Completed habits and timestamps will appear here.</div>
        <button class="empty-state-btn" data-action="set-tab" data-tab="daily">Add habits</button>
      </div>
    </div>`;
          }
          if (!selectedHistoryHabitId || !habits.find(h => h.id === selectedHistoryHabitId)) selectedHistoryHabitId = habits[0].id;

          const listHtml = habits.map(h => {
            const stats = allTimeStats(h.id), active = h.id === selectedHistoryHabitId;
            return `<div class="history-habit-card ${active ? 'active' : ''}" role="button" aria-pressed="${active}" data-action="select-history-habit" data-habit-id="${esc(h.id)}">
      <div class="history-habit-name">${esc(h.name)}</div>
      <div class="history-habit-pct">${stats.total ? stats.pct + '%' : 'no data'}</div>
    </div>`;
          }).join('');

          const sel = habits.find(h => h.id === selectedHistoryHabitId);
          const stats = allTimeStats(sel.id);
          const recent = stats.entries; // Show full history so user can scroll back through 1-week and beyond

          const todayStr = fmtDate(new Date());
          const yest = new Date(); yest.setDate(yest.getDate() - 1);
          const yestStr = fmtDate(yest);

          const logHtml = recent.length ? recent.map(e => {
            let ts = e.realTimeStr || '';
            if (!ts && e.time) {
              ts = formatLogTime(e.time);
            }
            if (!ts && sel.reminderTime) {
              ts = formatLogTime(sel.reminderTime);
            }
            if (!ts) ts = 'Real-time';

            const ok = e.status === 'completed';
            let dateBadge = '';
            if (e.date === todayStr) {
              dateBadge = `<span style="font-size:10px;font-weight:700;color:var(--tide);background:rgba(73,220,201,0.12);border:1px solid rgba(73,220,201,0.25);padding:1px 6px;border-radius:6px;">Today</span>`;
            } else if (e.date === yestStr) {
              dateBadge = `<span style="font-size:10px;font-weight:600;color:var(--muted);background:rgba(251,243,234,0.06);border:1px solid var(--line);padding:1px 6px;border-radius:6px;">Yesterday</span>`;
            } else {
              try {
                const dObj = new Date(e.date + 'T00:00:00');
                const dayName = DAY_NAMES[(dObj.getDay() + 6) % 7];
                dateBadge = `<span style="font-size:10px;font-weight:600;color:var(--muted);">${dayName}</span>`;
              } catch (_) {}
            }

            return `<div class="rank-row" style="padding:11px 13px;border-radius:var(--radius-xl);background:rgba(251,243,234,0.025);border:1px solid var(--line);transition:all .15s ease;">
      <div style="flex:1;min-width:0;">
        <div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap;">
          <span style="font-size:13px;font-weight:700;color:var(--ink);font-family:var(--sans);">${esc(e.date)}</span>
          ${dateBadge}
        </div>
        <div style="font-size:11.5px;font-family:var(--mono);margin-top:3px;color:${ok ? 'var(--accent)' : 'var(--danger)'};font-weight:600;display:flex;align-items:center;gap:4px;">
          ${ok ? '✓ Completed' : '⏰ Missed'}
        </div>
      </div>
      <div style="text-align:right;">
        <div style="font-family:var(--mono);font-size:11.5px;font-weight:700;color:${ok ? 'var(--ink)' : 'var(--muted)'};background:rgba(251,243,234,0.05);padding:3px 9px;border-radius:6px;border:1px solid var(--line);letter-spacing:0.02em;">
          ${esc(ts)}
        </div>
      </div>
    </div>`;
          }).join('') : `<div class="empty" style="padding:28px 12px;text-align:center;">
      <div style="font-size:24px;margin-bottom:6px;">📜</div>
      <div style="font-size:13px;font-weight:700;color:var(--ink);margin-bottom:2px;">No activity logs for this habit yet</div>
      <div style="font-size:11.5px;color:var(--muted);">Check off "${esc(sel.name)}" on the Daily tab to log completions with real date and timestamp!</div>
    </div>`;

          return `<div class="card section" style="padding:10px 14px;margin-bottom:12px;">
    <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;">
      <button class="data-btn profile-action-btn" data-action="set-tab" data-tab="account" style="display:inline-flex;align-items:center;gap:6px;padding:6px 12px;font-size:12px;font-weight:700;">
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="19" y1="12" x2="5" y2="12"></line><polyline points="12 19 5 12 12 5"></polyline></svg>
        <span>Back to Profile</span>
      </button>
      <div style="display:flex;align-items:center;gap:6px;font-size:12px;font-weight:700;color:var(--ink);">
        <span>📜 Habit History</span>
      </div>
    </div>
  </div>
  <div class="card section">
    <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px;flex-wrap:wrap;gap:8px;">
      <h2 class="stitle" style="margin:0;">Select Habit</h2>
      <span style="font-size:10px;font-weight:700;color:var(--muted);background:rgba(251,243,234,0.05);padding:2px 8px;border-radius:10px;border:1px solid var(--line);">⇅ Scroll Habit List</span>
    </div>
    <div class="history-list" role="list">${listHtml}</div>
  </div>
  <div class="card section">
    <div class="donut-wrap" style="margin-bottom:6px;">
      ${donutSVG(stats.pct, 100, 11, true)}
      <div class="donut-label">${esc(sel.name)} — All-time Completion</div>
    </div>
    <div class="stat-line"><span>Completed <b>${stats.done}</b></span><span>Total logged <b>${stats.total}</b></span></div>
  </div>
  <div class="card section">
    <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px;flex-wrap:wrap;gap:8px;">
      <h2 class="stitle" style="margin:0;">Activity Log</h2>
      <span style="font-size:10.5px;font-weight:700;color:var(--tide);background:rgba(73,220,201,0.12);padding:2px 8px;border-radius:10px;border:1px solid rgba(73,220,201,0.25);">⚡ 1-Week+ History</span>
    </div>
    <div class="activity-log-scroll" role="list">${logHtml}</div>
  </div>`;
        }
        function selectHistoryHabit(id) { selectedHistoryHabitId = id; render(); }

        // =============================================
        // MAIN RENDER (WhatsApp-Style Zero-Jank Updates)
        // =============================================
        function render(direction = null, forceFull = false) {
          const app = document.getElementById('app');
          if (!loaded) { app.innerHTML = `<div class="empty" style="padding:80px 0;">Loading…</div>`; return; }
          let body = '';
          if (activeTab === 'daily') body = renderDaily();
          else if (activeTab === 'weekly') body = renderWeekly();
          else if (activeTab === 'monthly') body = renderMonthly();
          else if (activeTab === 'friends') body = renderFriendsPage();
          else if (activeTab === 'history') body = renderHistory();
          else if (activeTab === 'coach') body = renderAICoach();
          else if (activeTab === 'challenges') body = renderChallenges();
          else if (activeTab === 'analytics') body = renderAnalytics();
          else if (activeTab === 'pro') body = renderProPage();
          else if (activeTab === 'account' || activeTab === 'friends') body = renderAccountPage();

          const mainContent = document.getElementById('main-content');
          const mainTabs = document.getElementById('main-tabs');
          const topbar = app ? app.querySelector('.topbar') : null;

          // If DOM shell already exists, perform zero-jank update without tearing down DOM
          if (!forceFull && mainContent && mainTabs && topbar) {
            // 1. Update tab active states
            const tabKeys = ['daily', 'weekly', 'monthly', 'account'];
            tabKeys.forEach(k => {
              const el = document.getElementById(`tab-${k}`);
              if (el) {
                const isActive = (activeTab === k) || ((activeTab === 'friends' || activeTab === 'analytics' || activeTab === 'history') && k === 'account');
                el.classList.toggle('active', isActive);
                el.setAttribute('aria-selected', isActive ? 'true' : 'false');
              }
            });

            // 2. Glide indicator smoothly
            updateTabIndicator(activeTab, true);

            // 3. Native instant content update (zero reflow jank, zero blinking)
            mainContent.innerHTML = body;

            // 4. Update the profile section and bell in the topbar smoothly
            const profSec = topbar.querySelector('.profile-section');
            if (profSec) {
              const bellTodayStr = fmtDate(new Date());
              const activeHabitAlarmsCount = habits.filter(h => h.reminderTime && isScheduledFor(h, bellTodayStr) && !isDone(bellTodayStr, h.id)).length;
              const activeTaskAlarmsCount = taskList(bellTodayStr).filter(t => t.reminderTime && !t.done).length;
              const totalActiveAlarmsToday = activeHabitAlarmsCount + activeTaskAlarmsCount;
              const isBellActive = (notifPermission === 'granted') || (totalActiveAlarmsToday > 0);
              const bellTooltip = totalActiveAlarmsToday > 0
                ? `🔔 ${totalActiveAlarmsToday} active reminder${totalActiveAlarmsToday === 1 ? '' : 's'} scheduled for today (Click to customize ringtone, 30s trimmer & vibration)`
                : '🔔 Alarm & Ringtone Settings (Click to customize sound, 30s trimmer & vibration)';

              profSec.innerHTML = renderTopbarActions(totalActiveAlarmsToday);
            }
            return;
          }

          // Full initial render
          const bellTodayStr = fmtDate(new Date());
          const activeHabitAlarmsCount = habits.filter(h => h.reminderTime && isScheduledFor(h, bellTodayStr) && !isDone(bellTodayStr, h.id)).length;
          const activeTaskAlarmsCount = taskList(bellTodayStr).filter(t => t.reminderTime && !t.done).length;
          const totalActiveAlarmsToday = activeHabitAlarmsCount + activeTaskAlarmsCount;
          const isBellActive = (notifPermission === 'granted') || (totalActiveAlarmsToday > 0);
          const bellTooltip = totalActiveAlarmsToday > 0
            ? `🔔 ${totalActiveAlarmsToday} active reminder${totalActiveAlarmsToday === 1 ? '' : 's'} scheduled for today (Click to customize ringtone, 30s trimmer & vibration)`
            : '🔔 Alarm & Ringtone Settings (Click to customize sound, 30s trimmer & vibration)';

          app.innerHTML = `
    <div class="topbar">
      <div class="topbar-left">
        <button type="button" class="topbar-icon-btn" id="topbar-menu-btn" data-action="open-nav-drawer" aria-label="Open navigation menu" aria-expanded="false" aria-controls="nav-drawer" title="Menu">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <line x1="3" y1="6" x2="21" y2="6"></line>
            <line x1="3" y1="12" x2="21" y2="12"></line>
            <line x1="3" y1="18" x2="21" y2="18"></line>
          </svg>
        </button>
        <div class="brand" data-action="set-tab" data-tab="daily" style="cursor:pointer;" title="Go to Daily Habits">
        <div class="brand-mark" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
        </div>
        <div>
          <h1>HabbitTracker${isPro() ? `<span class="pro-badge-brand">⭐ ${currentPlan.toUpperCase()}</span>` : ''}</h1>
        </div>
      </div>
      </div>
      <div class="profile-section">
        ${renderTopbarActions(totalActiveAlarmsToday)}
      </div>
    </div>
    ${renderTabs()}
    <main role="main" id="main-content">${body}</main>`;

          requestAnimationFrame(() => {
            updateTabIndicator(activeTab, false);
            setupSwipeNavigation();
          });
        }

        // =============================================
        // NAVIGATION & HABIT ACTIONS
        // =============================================
        function setTab(t, opts = {}) {
          if (t === 'leaderboard') t = 'friends';
          if (t === 'analytics') {
            setTab('account');
            setTimeout(() => {
              const el = document.getElementById('profile-progress-section');
              if (el) el.scrollIntoView({ behavior: 'smooth' });
            }, 80);
            return;
          }
          if (t === 'challenges') {
            showPricingModal('challenges');
            return;
          }
          if (t === 'coach') {
            showPricingModal('coach');
            return;
          }
          if (t === 'pro') {
            showPricingModal('pro');
            return;
          }

          if (t === activeTab) {
            window.scrollTo({ top: 0, behavior: 'smooth' });
            return;
          }

          const TAB_ORDER = ['daily', 'weekly', 'monthly', 'account'];
          const oldIdx = TAB_ORDER.indexOf(activeTab);
          const newIdx = TAB_ORDER.indexOf(t);
          const direction = (newIdx >= oldIdx) ? 'right' : 'left';

          activeTab = t;
          editingHabitId = null;
          editingTaskKey = null;
          if (!opts.fromPopState && t !== 'daily' && typeof history !== 'undefined' && history.pushState) {
            try {
              const u = new URL(window.location.href);
              u.searchParams.set('tab', t);
              history.pushState({ tab: t }, '', u.toString());
            } catch (_) {}
          }
          if (t === 'friends' || t === 'account') {
            loadSocialData(true);
          }

          // Gentle tactile feedback
          if (typeof navigator !== 'undefined' && navigator.vibrate) {
            try { navigator.vibrate(8); } catch (_) {}
          }

          render();
          window.scrollTo({ top: 0, behavior: 'auto' });
        }
        function shiftDay(n) { const d = new Date(dailyDate); d.setDate(d.getDate() + n); dailyDate = d; render(); }
        function shiftWeek(n) { const d = new Date(weekAnchor); d.setDate(d.getDate() + 7 * n); weekAnchor = d; render(); }
        function shiftMonth(n) { const d = new Date(monthAnchor); d.setMonth(d.getMonth() + n); monthAnchor = d; render(); }

        let isAddingHabit = false;
        async function addHabit() {
          if (isAddingHabit) return;
          const input = document.getElementById('new-habit-input');
          if (!input) return;
          const name = input.value.trim();
          if (!name) {
            showToast('⚠️ Please enter a habit name.');
            return;
          }
          if (name.length < 2 || name.length > 60) {
            showToast('⚠️ Habit name must be between 2 and 60 characters.');
            return;
          }
          if (/[\u0000-\u001F\u007F]/.test(name)) {
            showToast('⚠️ Habit name contains invalid characters.');
            return;
          }
          if (habits.some(h => h.name.toLowerCase() === name.toLowerCase())) {
            showToast('⚠️ A habit with this name already exists.');
            return;
          }
          isAddingHabit = true;
          try {
            const newHabit = { id: 'h' + Date.now(), name, reminderTime: null, days: null };
            habits.push(newHabit);
            input.value = '';
            render();

            await saveHabits();
          } finally {
            isAddingHabit = false;
          }
        }
        // =============================================
        // ALARM MODAL CONTROLLER (HABITS & TASKS)
        // =============================================
        let activeAlarmTarget = null; // { type: 'habit'|'task', id: string, dateStr?: string }

        function openAlarmModal(type, id, dateStr) {
          const ds = dateStr || fmtDate(dailyDate);
          activeAlarmTarget = { type, id, dateStr: ds };
          let name = '';
          let currentTime = null;

          if (type === 'habit') {
            const h = habits.find(x => x.id === id);
            if (!h) return;
            name = h.name;
            currentTime = h.reminderTime || null;
          } else if (type === 'task') {
            const list = taskList(ds);
            const t = list.find(x => x.id === id);
            if (!t) return;
            name = t.name;
            currentTime = t.reminderTime || null;
          }

          const targetTitleEl = document.getElementById('alarm-modal-target-title');
          if (targetTitleEl) {
            targetTitleEl.textContent = (type === 'habit' ? 'Habit: ' : 'Task: ') + name;
          }

          const timeInput = document.getElementById('alarm-modal-time-input');
          if (timeInput) {
            timeInput.value = currentTime || '08:00';
          }

          const statusText = document.getElementById('alarm-modal-status-text');
          const statusBadge = document.getElementById('alarm-modal-status-badge');
          const clearBtn = document.getElementById('alarm-modal-clear-btn');

          if (currentTime) {
            if (statusText) statusText.textContent = 'Active Alarm:';
            if (statusBadge) {
              statusBadge.textContent = '⏰ ' + formatLogTime(currentTime);
              statusBadge.style.display = 'inline-flex';
            }
            if (clearBtn) clearBtn.style.display = 'inline-block';
          } else {
            if (statusText) statusText.textContent = 'No alarm set yet';
            if (statusBadge) statusBadge.style.display = 'none';
            if (clearBtn) clearBtn.style.display = 'none';
          }

          const modal = document.getElementById('alarm-modal');
          if (modal) {
            modal.style.display = 'flex';
            modal.classList.add('active');
            modal.setAttribute('aria-hidden', 'false');
          }
          setTimeout(() => { if (timeInput) timeInput.focus(); }, 80);
        }

        function closeAlarmModal() {
          const modal = document.getElementById('alarm-modal');
          if (modal) {
            modal.classList.remove('active');
            modal.style.display = 'none';
            modal.setAttribute('aria-hidden', 'true');
          }
          activeAlarmTarget = null;
        }

        function setAlarmTimeInput(val) {
          const timeInput = document.getElementById('alarm-modal-time-input');
          if (timeInput) {
            timeInput.value = val;
          }
        }

        async function saveAlarmFromModal() {
          if (!activeAlarmTarget) return;
          const timeInput = document.getElementById('alarm-modal-time-input');
          const timeVal = timeInput ? timeInput.value.trim() : '';
          if (!timeVal) {
            showToast('⚠️ Please select a valid time.');
            return;
          }

          if (activeAlarmTarget.type === 'habit') {
            const h = habits.find(x => x.id === activeAlarmTarget.id);
            if (h) {
              h.reminderTime = timeVal;
              await saveHabits();
              showToast('⏰ Alarm set for ' + formatLogTime(timeVal) + ' (' + h.name + ')');
            }
          } else if (activeAlarmTarget.type === 'task') {
            const list = taskList(activeAlarmTarget.dateStr);
            const t = list.find(x => x.id === activeAlarmTarget.id);
            if (t) {
              t.reminderTime = timeVal;
              await saveDailyTasks();
              showToast('⏰ Alarm set for ' + formatLogTime(timeVal) + ' (' + t.name + ')');
            }
          }

          closeAlarmModal();
          render();
        }

        async function clearAlarmFromModal() {
          if (!activeAlarmTarget) return;

          if (activeAlarmTarget.type === 'habit') {
            const h = habits.find(x => x.id === activeAlarmTarget.id);
            if (h) {
              h.reminderTime = null;
              await saveHabits();
              showToast('🔔 Alarm removed from ' + h.name);
            }
          } else if (activeAlarmTarget.type === 'task') {
            const list = taskList(activeAlarmTarget.dateStr);
            const t = list.find(x => x.id === activeAlarmTarget.id);
            if (t) {
              t.reminderTime = null;
              await saveDailyTasks();
              showToast('🔔 Alarm removed from ' + t.name);
            }
          }

          closeAlarmModal();
          render();
        }

        function startSetTime(id) { openAlarmModal('habit', id); }
        function commitTimeChange(id, timeVal) {
          const h = habits.find(h => h.id === id);
          if (h) { h.reminderTime = timeVal || null; saveHabits(); }
          render();
        }
        function startEdit(id) { editingHabitId = id; render(); setTimeout(() => { const el = document.getElementById('edit-input-' + id); if (el) { el.focus(); el.select(); } }, 0); }
        function commitEdit(id) {
          const el = document.getElementById('edit-input-' + id);
          if (!el) return;
          const tEl = document.getElementById('edit-time-' + id);
          const val = el.value.trim();
          if (!val) {
            showToast('⚠️ Habit name cannot be empty.');
            return;
          }
          if (val.length < 2 || val.length > 60) {
            showToast('⚠️ Habit name must be between 2 and 60 characters.');
            return;
          }
          if (habits.some(h => h.id !== id && h.name.toLowerCase() === val.toLowerCase())) {
            showToast('⚠️ Another habit already has this name.');
            return;
          }
          const h = habits.find(h => h.id === id);
          if (h) { h.name = val; if (tEl) h.reminderTime = tEl.value || null; saveHabits(); }
          editingHabitId = null; render();
        }
        async function deleteHabit(id) {
          const h = habits.find(x => x.id === id);
          if (!confirm(`Delete habit "${h ? h.name : 'this habit'}"?`)) return;
          const prevHabits = [...habits];
          habits = habits.filter(h => h.id !== id);
          render();
          const syncResult = await saveHabits();
          if (syncResult && syncResult.status && syncResult.status >= 400 && syncResult.status !== 401) {
            habits = prevHabits;
            localStorage.setItem(STORAGE_HABITS_KEY, JSON.stringify(habits));
            render();
            showToast('⚠️ Could not delete habit on server. Restored.');
          }
        }
        function clearAllData() {
          if (!confirm('All data will be deleted. Do you want to proceed?')) return;
          habits = defaultHabits(); completions = {}; dailyTasks = {};
          const kn = weeklyMeta.profileName || '';
          weeklyMeta = { focus: '', reward: '', affirmation: '', profileName: kn, goalPercent: 90 };
          habitHistory = {}; firedAlarms = new Set();
          triggerSaveAndSync();
          render();
        }

        async function loadChallenges() {
          try {
            const res = await fetch(`${API_BASE}/api/challenges`);
            if (res.ok) {
              const data = await res.json();
              if (Array.isArray(data.challenges) && data.challenges.length) {
                data.challenges.forEach(serverPack => {
                  const idx = CHALLENGE_PACKS.findIndex(p => p.id === serverPack.id);
                  if (idx >= 0) {
                    CHALLENGE_PACKS[idx] = Object.assign({}, CHALLENGE_PACKS[idx], serverPack);
                  } else {
                    CHALLENGE_PACKS.push(serverPack);
                  }
                });
                render();
              }
            }
          } catch (_) { }
        }

        // =============================================
        // INIT & NETWORK LISTENERS
        // =============================================
        loadState().then(() => {
          loadChallenges();
          backfillMissedHistory();
          checkAlarms();
          setInterval(checkAlarms, 15000);
        }).catch(err => {
          console.error('Initialization error:', err);
          render();
        });

        window.addEventListener('online', async () => {
          showToast('📶 You are online! Syncing data...');
          if (currentUser) {
            if (localStorage.getItem(STORAGE_PENDING_SYNC_KEY)) {
              await syncWithServer();
            }
            await loadFromServer();
          } else {
            syncStatus = 'synced';
            render();
          }
        });

        window.addEventListener('offline', () => {
          showToast('⚠️ You are now offline! Actions will sync when online.');
          syncStatus = 'offline';
          localStorage.setItem(STORAGE_PENDING_SYNC_KEY, 'true');
          render();
        });

        document.addEventListener('click', (e) => {
          if (isThemeMenuOpen && !e.target.closest('#topbar-theme-wrap')) {
            closeThemeMenu();
          }
        });

        // Android Back button (via WebView history.goBack -> popstate): close open sheets first, then return to Daily
        window.addEventListener('popstate', (e) => {
          if (pendingPopSuppressCount > 0) {
            pendingPopSuppressCount--;
            return;
          }
          popStateClosingDepth++;
          try {
            const msgMenu = document.getElementById("msg-action-menu");
            if (msgMenu && msgMenu.classList.contains("open")) {
              closeMessageActionMenu(true);
              return;
            }
            const unsendModal = document.getElementById("msg-unsend-confirm-modal");
            if (unsendModal && unsendModal.classList.contains("open")) {
              closeUnsendConfirmModal(true);
              return;
            }
            const infoModal = document.getElementById("msg-info-modal");
            if (infoModal && infoModal.classList.contains("open")) {
              closeMessageInfoModal();
              return;
            }
            const navDrawer = document.getElementById("nav-drawer");
            if (navDrawer && navDrawer.classList.contains("open")) {
              closeNavDrawer(true);
              return;
            }
            const helpModal = document.getElementById("help-modal");
            if (helpModal && helpModal.classList.contains("open")) {
              closeHelpModal(true);
              return;
            }
            const messagesModal = document.getElementById('messages-hub-modal');
            if (messagesModal && messagesModal.classList.contains('open')) {
              closeMessagesHub(true);
              return;
            }
            const settingsModal = document.getElementById('settings-modal');
            if (settingsModal && settingsModal.classList.contains('open')) {
              closeSettingsModal(true);
              return;
            }
            const directChat = document.getElementById('direct-chat-modal');
            if (directChat && directChat.style.display === 'flex') {
              closeDirectChatModal();
              return;
            }
            const targetTab = (e.state && e.state.tab) ? e.state.tab : resolveInitialTab(window.location.search);
            if (activeTab !== 'daily' && targetTab !== activeTab) {
              setTab(targetTab || 'daily', { fromPopState: true });
            } else if (activeTab !== 'daily') {
              setTab('daily', { fromPopState: true });
            }
          } finally {
            popStateClosingDepth = Math.max(0, popStateClosingDepth - 1);
          }
        });

        // Hide fixed mobile bottom nav while software keyboard is open (Android adjustResize + visualViewport)
        function updateKeyboardNavState() {
          const activeEl = document.activeElement;
          const isInputFocused = Boolean(activeEl && /^(INPUT|TEXTAREA|SELECT)$/.test(activeEl.tagName));
          const vpShrunk = Boolean(window.visualViewport && window.innerHeight && window.visualViewport.height < window.innerHeight * 0.78);
          document.body.classList.toggle('keyboard-open', isInputFocused || vpShrunk);
        }
        document.addEventListener('focusin', updateKeyboardNavState);
        document.addEventListener('focusout', () => setTimeout(updateKeyboardNavState, 120));
        if (window.visualViewport) {
          window.visualViewport.addEventListener('resize', updateKeyboardNavState);
        }

        document.addEventListener('keydown', (e) => {
          const msgMenuOpenEl = document.getElementById("msg-action-menu");
          if (msgMenuOpenEl && msgMenuOpenEl.classList.contains("open") && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
            const card = document.getElementById("msg-action-popover-card") || msgMenuOpenEl;
            const focusables = getFocusableElements(card);
            if (focusables.length > 0) {
              e.preventDefault();
              const idx = focusables.indexOf(document.activeElement);
              const nextIdx = e.key === "ArrowDown"
                ? (idx < 0 ? 0 : (idx + 1) % focusables.length)
                : (idx <= 0 ? focusables.length - 1 : idx - 1);
              focusables[nextIdx].focus();
              return;
            }
          }
          if (e.key === "Tab") {
            if (msgMenuOpenEl && msgMenuOpenEl.classList.contains("open")) {
              trapDialogFocus(e, document.getElementById("msg-action-popover-card") || msgMenuOpenEl);
              return;
            }
            const unsendModal = document.getElementById("msg-unsend-confirm-modal");
            if (unsendModal && unsendModal.classList.contains("open")) {
              trapDialogFocus(e, unsendModal);
              return;
            }
            const infoModal = document.getElementById("msg-info-modal");
            if (infoModal && infoModal.classList.contains("open")) {
              trapDialogFocus(e, infoModal);
              return;
            }
            const navDrawer = document.getElementById("nav-drawer");
            if (navDrawer && navDrawer.classList.contains("open")) {
              trapDialogFocus(e, navDrawer);
              return;
            }
            const helpModal = document.getElementById("help-modal");
            if (helpModal && helpModal.classList.contains("open")) {
              trapDialogFocus(e, helpModal);
              return;
            }
            const settingsModal = document.getElementById("settings-modal");
            if (settingsModal && settingsModal.classList.contains("open")) {
              trapDialogFocus(e, settingsModal);
              return;
            }
            const messagesModal = document.getElementById("messages-hub-modal");
            if (messagesModal && messagesModal.classList.contains("open")) {
              trapDialogFocus(e, messagesModal);
              return;
            }
          }
          if (e.key === 'Escape') {
            const msgMenu = document.getElementById("msg-action-menu");
            if (msgMenu && msgMenu.classList.contains("open")) {
              closeMessageActionMenu(true);
              return;
            }
            const unsendModal = document.getElementById("msg-unsend-confirm-modal");
            if (unsendModal && unsendModal.classList.contains("open")) {
              closeUnsendConfirmModal(true);
              return;
            }
            const infoModal = document.getElementById("msg-info-modal");
            if (infoModal && infoModal.classList.contains("open")) {
              closeMessageInfoModal();
              return;
            }
            if (chatEditTarget || chatReplyTarget) {
              cancelChatComposerMode(true);
              return;
            }
            const navDrawer = document.getElementById("nav-drawer");
            if (navDrawer && navDrawer.classList.contains("open")) {
              closeNavDrawer(true);
              return;
            }
            const helpModal = document.getElementById("help-modal");
            if (helpModal && helpModal.classList.contains("open")) {
              closeHelpModal(true);
              return;
            }
            const messagesModal = document.getElementById('messages-hub-modal');
            if (messagesModal && messagesModal.classList.contains('open')) {
              closeMessagesHub(true);
              return;
            }
            const settingsModal = document.getElementById('settings-modal');
            if (settingsModal && settingsModal.classList.contains('open')) {
              closeSettingsModal(true);
              return;
            }
            if (isThemeMenuOpen) {
              closeThemeMenu();
            }
          }
        });

        // ==========================================================================
        // EVENT DELEGATION DISPATCHER (CSP COMPLIANCE ARCHITECTURE — ADR 0009)
        // Replaces all inline on* attributes with declarative data-* delegation
        // ==========================================================================
        document.addEventListener('click', (e) => {
          if (e.target && e.target.hasAttribute && e.target.hasAttribute('data-backdrop-close')) {
            const modalKind = e.target.getAttribute('data-backdrop-close');
            if (modalKind === 'alarm') closeAlarmModal();
            else if (modalKind === 'ringtone') closeRingtoneSettingsModal();
            return;
          }

          const target = e.target.closest('[data-action]');
          if (!target) return;
          const action = target.getAttribute('data-action');
          switch (action) {
            case 'toggle-habit': {
              const dateStr = target.getAttribute('data-date');
              const habitId = target.getAttribute('data-habit-id');
              if (dateStr && habitId) toggle(dateStr, habitId);
              break;
            }
            case 'toggle-habit-day': {
              const habitId = target.getAttribute('data-habit-id');
              const dateStr = target.getAttribute('data-date');
              if (habitId && dateStr) toggleHabitDay(habitId, dateStr);
              break;
            }
            case 'edit-habit': {
              const habitId = target.getAttribute('data-habit-id');
              if (habitId) startEdit(habitId);
              break;
            }
            case 'delete-habit': {
              const habitId = target.getAttribute('data-habit-id');
              if (habitId) deleteHabit(habitId);
              break;
            }
            case 'save-habit-edit': {
              const habitId = target.getAttribute('data-habit-id');
              if (habitId) commitEdit(habitId);
              break;
            }
            case 'cancel-habit-edit': {
              editingHabitId = null;
              render();
              break;
            }
            case 'add-habit': {
              addHabit();
              break;
            }
            case 'open-alarm': {
              const type = target.getAttribute('data-type');
              const id = target.getAttribute('data-id');
              const dateStr = target.getAttribute('data-date');
              openAlarmModal(type, id, dateStr);
              break;
            }
            case 'toggle-task': {
              const dateStr = target.getAttribute('data-date');
              const taskId = target.getAttribute('data-task-id');
              if (dateStr && taskId) toggleTask(dateStr, taskId);
              break;
            }
            case 'edit-task': {
              const dateStr = target.getAttribute('data-date');
              const taskId = target.getAttribute('data-task-id');
              if (dateStr && taskId) startTaskEdit(dateStr, taskId);
              break;
            }
            case 'delete-task': {
              const dateStr = target.getAttribute('data-date');
              const taskId = target.getAttribute('data-task-id');
              if (dateStr && taskId) deleteTask(dateStr, taskId);
              break;
            }
            case 'save-task-edit': {
              const dateStr = target.getAttribute('data-date');
              const taskId = target.getAttribute('data-task-id');
              if (dateStr && taskId) commitTaskEdit(dateStr, taskId);
              break;
            }
            case 'cancel-task-edit': {
              editingTaskKey = null;
              render();
              break;
            }
            case 'add-task': {
              addTaskFor(target.getAttribute('data-date'), target.getAttribute('data-input-id'));
              break;
            }
            case 'export-backup': {
              exportData();
              break;
            }
            case 'import-backup': {
              importData();
              break;
            }
            case 'close-modal': {
              const modalId = target.getAttribute('data-modal-id');
              if (modalId) {
                const el = document.getElementById(modalId);
                if (el) el.style.display = 'none';
              }
              break;
            }
            case 'hide-login-modal': hideLoginModal(); break;
            case 'toggle-password': togglePasswordVisibility(target.getAttribute('data-target-id'), target); break;
            case 'toggle-auth-mode': e.preventDefault(); toggleAuthMode(); break;
            case 'submit-auth': submitAuth(); break;
            case 'google-sign-in': handleGoogleSignIn(); break;
            case 'hide-pricing-modal': hidePricingModal(); break;
            case 'switch-upcoming-tab': switchUpcomingTab(target.getAttribute('data-tab')); break;
            case 'pricing-scroll': {
              hidePricingModal();
              const scrollEl = document.getElementById(target.getAttribute('data-scroll-target'));
              if (scrollEl) scrollEl.scrollIntoView({ behavior: 'smooth' });
              break;
            }
            case 'close-edit-profile': closeEditProfileModal(); break;
            case 'trigger-click': {
              const el = document.getElementById(target.getAttribute('data-target-id'));
              if (el) el.click();
              break;
            }
            case 'remove-profile-photo': removeProfilePhoto(); break;
            case 'close-logout-modal': closeLogoutModal(); break;
            case 'execute-logout': executeLogout(); break;
            case 'close-alarm-modal': closeAlarmModal(); break;
            case 'set-alarm-time': setAlarmTimeInput(target.getAttribute('data-time')); break;
            case 'clear-alarm': clearAlarmFromModal(); break;
            case 'save-alarm': saveAlarmFromModal(); break;
            case 'close-gdrive-guide': closeGoogleDriveGuideModal(); break;
            case 'export-and-close-gdrive': exportData(); closeGoogleDriveGuideModal(); break;
            case 'close-privacy-info': closePrivacyInfoModal(); break;
            case 'close-find-friends': closeFindFriendsModal(); break;
            case 'clear-friend-search-modal': clearFriendSearchModalInput(); break;
            case 'close-direct-chat': closeDirectChatModal(); break;
            case 'share-today-snapshot': shareTodayHabitSnapshot(); break;
            case 'send-direct-message': handleSendDirectMessage(); break;
            case 'stop-active-alarm': stopActiveAlarm(); break;
            case 'close-ringtone-modal': closeRingtoneSettingsModal(); break;
            case 'request-modal-notif-perm': requestModalNotificationPerm(); break;
            case 'select-ringtone-preset': selectRingtonePreset(target.getAttribute('data-preset')); break;
            case 'preview-ringtone-preset': e.stopPropagation(); previewPresetInline(target.getAttribute('data-preset')); break;
            case 'remove-custom-ringtone': removeCustomRingtone(); break;
            case 'test-vibration': testVibration(); break;
            case 'toggle-ringtone-preview': toggleRingtonePreview(); break;
            case 'save-ringtone-settings': saveRingtoneSettings(); break;
            case 'dismiss-success-overlay': target.closest('.success-overlay')?.remove(); render(); break;
            case 'set-tab': setTab(target.getAttribute('data-tab')); break;
            case 'toggle-theme-menu': toggleThemeMenu(e); break;
            case 'cycle-next-theme': cycleNextTheme(e); break;
            case 'set-theme': setTheme(target.getAttribute('data-theme-id')); break;
            case 'request-notif-perm': requestNotifPermission(); break;
            case 'dismiss-notif-banner': dismissNotifBanner(); break;
            case 'shift-day': shiftDay(parseInt(target.getAttribute('data-delta'), 10)); break;
            case 'shift-week': shiftWeek(parseInt(target.getAttribute('data-delta'), 10)); break;
            case 'shift-month': shiftMonth(parseInt(target.getAttribute('data-delta'), 10)); break;
            case 'ai-already-added': showToast(`✅ "${target.getAttribute('data-title') || ''}" is already in your habits!`, 2500); break;
            case 'ai-add-habit': addHabitFromAI(target.getAttribute('data-habit')); break;
            case 'join-gemini-waitlist': joinGeminiWaitlist(); break;
            case 'refresh-ai-suggestions': refreshAISuggestions(); break;
            case 'start-challenge': startChallenge(target.getAttribute('data-challenge-id')); break;
            case 'stop-challenge': stopChallenge(target.getAttribute('data-challenge-id')); break;
            case 'show-heatmap-detail': {
              showHeatmapDetail(
                target.getAttribute('data-friendly-date'),
                Number(target.getAttribute('data-done-count')),
                Number(target.getAttribute('data-total-count')),
                Number(target.getAttribute('data-pct'))
              );
              break;
            }
            case 'copy-streak-text': copyStreakText(); break;
            case 'share-whatsapp': shareWhatsApp(); break;
            case 'scroll-to': {
              const scrollEl = document.getElementById(target.getAttribute('data-scroll-target'));
              if (scrollEl) scrollEl.scrollIntoView({ behavior: 'smooth' });
              break;
            }
            case 'show-pricing-modal': {
              const tab = target.getAttribute('data-tab');
              tab ? showPricingModal(tab) : showPricingModal();
              break;
            }
            case 'load-leaderboard': loadLeaderboard(); break;
            case 'focus-inline-friend-search': focusInlineFriendSearch(); break;
            case 'refresh-leaderboard': loadLeaderboard(); showToast('🔄 Leaderboard updated!'); break;
            case 'copy-my-username': copyMyUsernameToClipboard(); break;
            case 'share-invite-link': shareMyInviteLink(); break;
            case 'close-find-friends-and-account': closeFindFriendsModal(); setTab('account'); break;
            case 'reject-friend-request': handleRejectRequest(target, target.getAttribute('data-username')); break;
            case 'accept-friend-request': handleAcceptRequest(target, target.getAttribute('data-username')); break;
            case 'cancel-friend-request': handleCancelRequest(target, target.getAttribute('data-username')); break;
            case 'retry-friend-search': executeFriendSearch(friendSearchQuery); break;
            case 'clear-inline-friend-search': clearInlineFriendSearch(); break;
            case 'open-nav-drawer': openNavDrawer(target); break;
            case 'close-nav-drawer': closeNavDrawer(true); break;
            case 'close-nav-drawer-backdrop': if (e.target && e.target.id === 'nav-drawer') closeNavDrawer(true); break;
            case 'drawer-nav': {
              const dest = target.getAttribute('data-tab') || 'daily';
              closeNavDrawer(false);
              if (dest === 'leaderboard') {
                setTab('friends');
                setTimeout(() => {
                  const lb = document.getElementById('leaderboard-section') || document.querySelector('.leaderboard-card');
                  if (lb) lb.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }, 140);
              } else {
                setTab(dest);
              }
              break;
            }
            case 'drawer-open-alarms': closeNavDrawer(false); handleBellClick(); break;
            case 'drawer-open-upcoming': closeNavDrawer(false); showPricingModal('roadmap'); break;
            case 'drawer-open-help': closeNavDrawer(false); openHelpModal(target); break;
            case 'close-help-modal': closeHelpModal(true); break;
            case 'close-help-backdrop': if (e.target && e.target.id === 'help-modal') closeHelpModal(true); break;
            case 'drawer-logout': closeNavDrawer(false); handleLogout(); break;
            case 'open-messages-hub': openMessagesHub(target); break;
            case 'close-messages-hub': closeMessagesHub(true); break;
            case 'close-messages-hub-backdrop': if (e.target && e.target.id === 'messages-hub-modal') closeMessagesHub(true); break;
            case 'open-chat-from-hub': {
              const targetUser = target.getAttribute('data-username');
              closeMessagesHub(false);
              if (targetUser) openDirectChatModal(targetUser);
              break;
            }
            case 'open-find-friends-from-hub': closeMessagesHub(false); openFindFriendsModal(); break;
            case 'open-settings-modal': openSettingsModal(target); break;
            case 'close-settings-modal': closeSettingsModal(true); break;
            case 'close-settings-backdrop': if (e.target && e.target.id === 'settings-modal') closeSettingsModal(true); break;
            case 'open-ringtone-from-settings': closeSettingsModal(false); handleBellClick(); break;
            case 'open-edit-profile-from-settings': closeSettingsModal(false); openEditProfileModal(); break;
            case 'open-change-password-from-settings': {
              closeSettingsModal(false);
              openEditProfileModal();
              setTimeout(() => {
                const passEl = document.getElementById('edit-profile-current-pass');
                if (passEl) {
                  passEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
                  passEl.focus();
                }
              }, 120);
              break;
            }
            case 'open-privacy-info': openPrivacyInfoModal(); break;
            case 'refresh-friends-list': loadFriendsList(); loadLeaderboard(); showToast('🔄 Friends & Leaderboard updated!'); break;
            case 'execute-inline-friend-search': executeInlineFriendSearch(document.getElementById('inline-friend-search-input')?.value || ''); break;
            case 'load-friends-list': loadFriendsList(); break;
            case 'add-friend': handleAddFriend(target, target.getAttribute('data-username')); break;
            case 'send-nudge': sendNudgeAction(target.getAttribute('data-username'), target.getAttribute('data-emoji'), target.getAttribute('data-uid')); break;
            case 'open-direct-chat': openDirectChatModal(target.getAttribute('data-username')); break;
            case 'open-msg-menu': openMessageActionMenu(target.getAttribute('data-msg-id'), target); break;
            case 'close-msg-menu': closeMessageActionMenu(true); break;
            case 'close-msg-menu-backdrop': if (e.target && (e.target.id === 'msg-action-menu' || e.target.classList.contains('msg-popover-backdrop'))) closeMessageActionMenu(true); break;
            case 'msg-menu-react': {
              const em = target.getAttribute('data-emoji');
              const mid = activeMsgMenuTargetId;
              closeMessageActionMenu(true);
              if (mid && em) executeToggleReaction(mid, em);
              break;
            }
            case 'msg-menu-exec': {
              const cmd = target.getAttribute('data-menu-cmd');
              const mid = activeMsgMenuTargetId;
              const msgObj = activeChatMessages.find(m => m && m.id === mid);
              const opensSubSheet = (cmd === 'unsend' || cmd === 'info');
              closeMessageActionMenu(cmd === 'copy', { keepHistoryForSubSheet: Boolean(msgObj && opensSubSheet) });
              if (!msgObj) break;
              if (cmd === 'reply') enterMessageReplyMode(msgObj);
              else if (cmd === 'copy') {
                const txt = msgObj.text || '';
                const doneCopy = () => showToast('📋 Copied');
                const fallbackCopy = () => {
                  try {
                    const ta = document.createElement('textarea');
                    ta.value = txt;
                    ta.setAttribute('readonly', '');
                    ta.style.position = 'fixed';
                    ta.style.opacity = '0';
                    document.body.appendChild(ta);
                    ta.select();
                    document.execCommand('copy');
                    ta.remove();
                    doneCopy();
                  } catch (_) {}
                };
                if (navigator.clipboard && navigator.clipboard.writeText) {
                  navigator.clipboard.writeText(txt).then(doneCopy).catch(fallbackCopy);
                } else {
                  fallbackCopy();
                }
              } else if (cmd === 'edit') enterMessageEditMode(msgObj);
              else if (cmd === 'delete-me') startDeleteForMeWithUndo(msgObj.id);
              else if (cmd === 'unsend') openUnsendConfirmModal(msgObj.id);
              else if (cmd === 'info') openMessageInfoModal(msgObj);
              else if (cmd === 'report') executeReportMessage(msgObj.id);
              break;
            }
            case 'toggle-msg-reaction': executeToggleReaction(target.getAttribute('data-msg-id'), target.getAttribute('data-emoji')); break;
            case 'cancel-chat-composer-mode': cancelChatComposerMode(true); break;
            case 'undo-delete-for-me': undoDeleteForMe(); break;
            case 'close-unsend-confirm': closeUnsendConfirmModal(true); break;
            case 'close-unsend-confirm-backdrop': if (e.target && e.target.id === 'msg-unsend-confirm-modal') closeUnsendConfirmModal(true); break;
            case 'confirm-unsend-message': {
              const idToUnsend = pendingUnsendMsgId;
              closeUnsendConfirmModal(false);
              if (idToUnsend) executeUnsendMessage(idToUnsend);
              break;
            }
            case 'close-msg-info': closeMessageInfoModal(); break;
            case 'close-msg-info-backdrop': if (e.target && e.target.id === 'msg-info-modal') closeMessageInfoModal(); break;
            case 'remove-friend': removeFriendAction(target.getAttribute('data-username')); break;
            case 'open-edit-profile': openEditProfileModal(); break;
            case 'open-find-friends': openFindFriendsModal(); break;
            case 'backup-cloud': backupToCloudAccount(); break;
            case 'restore-cloud': restoreFromCloudAccount(); break;
            case 'handle-logout': handleLogout(); break;
            case 'handle-delete-account': handleDeleteAccount(); break;
            case 'clear-weekly-meta': clearWeeklyMeta(); break;
            case 'weekly-matrix-hint': showToast('⚡ Weekly matrix auto-updates when you check habits on the Daily tab!', 2200); break;
            case 'clear-all-data': clearAllData(); break;
            case 'select-history-habit': selectHistoryHabit(target.getAttribute('data-habit-id')); break;
            case 'bell-click': handleBellClick(); break;
          }
        });

        document.addEventListener('submit', (e) => {
          const form = e.target.closest('[data-submit-action]');
          if (!form) return;
          const action = form.getAttribute('data-submit-action');
          if (action === 'edit-profile') {
            e.preventDefault();
            handleEditProfileSubmit(e);
          } else if (action === 'friend-search') {
            e.preventDefault();
            executeFriendSearchFromInput();
          }
        });

        document.addEventListener('input', (e) => {
          const target = e.target.closest('[data-input-action]');
          if (!target) return;
          const action = target.getAttribute('data-input-action');
          if (action === 'auth-username') handleAuthUsernameInput();
          else if (action === 'friend-search') handleFriendSearchInput(target.value);
          else if (action === 'insta-slider') onInstaSliderInput(target.value);
          else if (action === 'inline-friend-search') handleInlineFriendSearchInput(target.value);
          else if (action === 'update-meta') updateMeta(target.getAttribute('data-meta-key'), target.value);
        });

        document.addEventListener('change', (e) => {
          const target = e.target.closest('[data-change-action]');
          if (!target) return;
          const action = target.getAttribute('data-change-action');
          if (action === 'profile-photo-select') handleProfilePhotoSelect(e);
          else if (action === 'custom-audio-file') handleCustomAudioFileSelected(e);
          else if (action === 'vibration-toggle') handleVibrationToggleChange(target.checked);
          else if (action === 'update-meta-goal') {
            updateMeta('goalPercent', parseInt(target.value, 10) || 0);
            render();
          }
        });

        document.addEventListener('blur', (e) => {
          const target = e.target && e.target.closest ? e.target.closest('[data-blur-action]') : null;
          if (!target) return;
          if (target.getAttribute('data-blur-action') === 'auth-username') {
            handleAuthUsernameBlur();
          }
        }, true);

        document.addEventListener('keydown', (e) => {
          const target = e.target && e.target.closest ? e.target.closest('[data-keydown-action]') : null;
          if (!target) return;
          const action = target.getAttribute('data-keydown-action');
          if (action === 'friend-search-enter' && e.key === 'Enter') {
            e.preventDefault();
            executeFriendSearchFromInput();
          } else if (action === 'send-direct-message-enter' && e.key === 'Enter') {
            handleSendDirectMessage();
          } else if (action === 'add-habit-enter' && e.key === 'Enter') {
            addHabit();
          } else if (action === 'shift-day' && (e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault();
            shiftDay(parseInt(target.getAttribute('data-delta'), 10));
          } else if (action === 'add-task-enter' && e.key === 'Enter') {
            addTaskFor(target.getAttribute('data-date'), target.getAttribute('data-input-id'));
          } else if (action === 'inline-friend-search-enter' && e.key === 'Enter') {
            executeInlineFriendSearch(target.value);
          }
        });

        document.addEventListener('dblclick', (e) => {
          const target = e.target.closest('[data-dblclick-action]');
          if (!target) return;
          if (target.getAttribute('data-dblclick-action') === 'edit-task') {
            const ds = target.getAttribute('data-date');
            const taskId = target.getAttribute('data-task-id');
            if (ds && taskId) startTaskEdit(ds, taskId);
          }
        });

        document.addEventListener('mousedown', (e) => {
          const target = e.target.closest('[data-press-scale]');
          if (target) target.style.transform = `scale(${target.getAttribute('data-press-scale')})`;
        });
        document.addEventListener('mouseup', (e) => {
          const target = e.target.closest('[data-press-scale]');
          if (target) target.style.transform = 'none';
        });
        document.addEventListener('mouseover', (e) => {
          const target = e.target.closest('[data-hover-opacity]');
          if (target) target.style.opacity = target.getAttribute('data-hover-opacity');
        });
        document.addEventListener('mouseout', (e) => {
          const target = e.target.closest('[data-hover-opacity]');
          if (target) target.style.opacity = '0';
        });

        if ("serviceWorker" in navigator) {
          if (window.location.hostname === 'appassets.androidplatform.net') {
            navigator.serviceWorker.getRegistrations().then(regs => {
              for (const r of regs) r.unregister();
            });
            if ('caches' in window) {
              caches.keys().then(keys => keys.forEach(k => caches.delete(k)));
            }
          } else {
            window.addEventListener("load", () => {
              const hadController = Boolean(navigator.serviceWorker.controller);
              navigator.serviceWorker.register("sw.js")
              .then(reg => {
                reg.addEventListener('updatefound', () => {
                  const nw = reg.installing;
                  nw.addEventListener('statechange', () => {
                    if (nw.state === 'installed' && navigator.serviceWorker.controller) {
                      showToast('🔄 New version available! Please refresh the page.', 8000);
                    }
                  });
                });
              })
              .catch(e => console.warn("SW register failed", e));
            let refreshing = false;
            navigator.serviceWorker.addEventListener('controllerchange', () => {
              if (hadController && !refreshing) { refreshing = true; setTimeout(() => location.reload(), 500); }
            });
          });
          }
        }
