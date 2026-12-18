function getApiBase() {
    if (window.__ENV__ && window.__ENV__.API_BASE) return window.__ENV__.API_BASE;
    if (window.location.protocol === 'file:' || window.location.hostname === 'appassets.androidplatform.net') return 'https://habbittracker-2.onrender.com';
    if (window.location.hostname === '10.0.2.2') return 'http://10.0.2.2:3000';
    if (window.location.hostname !== 'localhost' && window.location.hostname !== '127.0.0.1') {
      return window.location.origin || 'https://habbittracker-2.onrender.com';
    }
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

  function canUseOfflinePasswordFallback({ authType, outcomeKind, username, verifiedDeviceUser }) {
    return authType === 'password' &&
      (outcomeKind === 'network' || outcomeKind === 'timeout') &&
      typeof username === 'string' &&
      username.length > 0 &&
      verifiedDeviceUser === username;
  }
  let authMode = 'login';

  // Firebase Firestore Real-Time Cloud Database Setup (loaded strictly from /api/config — no placeholder keys)
  let dbFirestore = null;
  let firebaseConfigError = '';
  let phoneConfirmationResult = null;
  let recaptchaVerifier = null;

  async function initLoginFirestore() {
    if (typeof firebase === 'undefined') return;
    try {
      const res = await fetch(`${API_BASE}/api/config`);
      if (!res.ok) {
        firebaseConfigError = 'Firebase configuration could not be loaded from /api/config.';
        console.error(firebaseConfigError);
        return;
      }
      const cfg = await res.json().catch(() => ({}));
      const fbCfg = cfg && cfg.firebase ? cfg.firebase : null;
      if (!fbCfg || !fbCfg.apiKey || !fbCfg.projectId) {
        firebaseConfigError = 'Firebase is not configured on this server (missing FIREBASE_API_KEY in /api/config).';
        console.warn(firebaseConfigError);
        return;
      }

      if (!firebase.apps || !firebase.apps.length) {
        firebase.initializeApp(fbCfg);
      }
      dbFirestore = firebase.firestore();
      firebaseConfigError = '';
    } catch (e) {
      firebaseConfigError = 'Failed to initialize Firebase from /api/config.';
      console.warn(firebaseConfigError, e);
    }
  }
  initLoginFirestore();

  async function syncUserToFirestore(username, email, fullName, photo = '', className = '', idToken = null) {
    // User documents are created/synced server-side via Admin SDK (firestore.rules denies direct client creates)
    if (!username || !idToken) return null;
    try {
      const res = await fetch(`${API_BASE}/api/auth/sync-offline-account`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: username.toLowerCase(),
          fullName: fullName || username,
          photo: photo || '',
          idToken
        })
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success && data.token) {
        return data.token;
      }
    } catch (err) {
      console.warn('Backend phone account sync note:', err);
    }
    return null;
  }

  // =============================================
  // FIREBASE PHONE / SMS AUTHENTICATION
  // =============================================
  function openPhoneAuthModal() {
    if (!firebase || !firebase.apps || !firebase.apps.length) {
      showToast('⚠️ ' + (firebaseConfigError || 'Phone Sign-In is unavailable because Firebase is not configured on this server.'), 4000);
      return;
    }
    const modal = document.getElementById('phoneAuthModal');
    if (!modal) return;
    modal.classList.remove('hidden');
    modal.classList.add('flex');
    document.getElementById('phoneStep1').classList.remove('hidden');
    document.getElementById('phoneStep2').classList.add('hidden');
    setTimeout(() => document.getElementById('phoneNumberInput')?.focus(), 100);
  }

  function closePhoneAuthModal() {
    const modal = document.getElementById('phoneAuthModal');
    if (!modal) return;
    modal.classList.add('hidden');
    modal.classList.remove('flex');
    phoneConfirmationResult = null;
  }

  function resendPhoneOtp() {
    document.getElementById('phoneStep1').classList.remove('hidden');
    document.getElementById('phoneStep2').classList.add('hidden');
  }

  async function handleSendPhoneOtp() {
    const phoneInput = document.getElementById('phoneNumberInput');
    const sendBtn = document.getElementById('sendOtpBtn');
    let phone = phoneInput ? phoneInput.value.trim() : '';

    if (!phone || phone.length < 8) {
      showToast('⚠️ Please enter a valid phone number with country code (e.g. +8801700000000)');
      return;
    }

    if (!phone.startsWith('+')) {
      phone = '+' + phone;
    }

    sendBtn.disabled = true;
    sendBtn.innerHTML = `<span class="spinner" style="display:inline-block;width:12px;height:12px;border:2px solid #003731;border-top-color:transparent;border-radius:50%;animation:spin 0.6s linear infinite;margin-right:6px;"></span> Sending SMS...`;

    try {
      if (typeof firebase === 'undefined' || !firebase.auth) {
        showToast('⚠️ Firebase auth service is loading. Please check your internet connection.');
        return;
      }
      if (!recaptchaVerifier) {
        recaptchaVerifier = new firebase.auth.RecaptchaVerifier('recaptcha-container', {
          size: 'invisible',
          callback: () => {}
        });
      }

      phoneConfirmationResult = await firebase.auth().signInWithPhoneNumber(phone, recaptchaVerifier);
      showToast('📩 SMS verification code sent! Check your messages.');
      document.getElementById('phoneStep1').classList.add('hidden');
      document.getElementById('phoneStep2').classList.remove('hidden');
      setTimeout(() => document.getElementById('phoneOtpInput')?.focus(), 100);
    } catch (err) {
      console.error('Phone Auth Error:', err);
      showToast(`❌ Phone Auth failed: ${err.message || 'Check number format'}`);
      if (recaptchaVerifier) {
        try { recaptchaVerifier.render().then(widgetId => grecaptcha.reset(widgetId)); } catch(e){}
      }
    } finally {
      sendBtn.disabled = false;
      sendBtn.textContent = 'Send SMS Code';
    }
  }

  async function handleVerifyPhoneOtp() {
    const otpInput = document.getElementById('phoneOtpInput');
    const verifyBtn = document.getElementById('verifyOtpBtn');
    const code = otpInput ? otpInput.value.trim() : '';

    if (!code || code.length < 6) {
      showToast('⚠️ Please enter the 6-digit SMS verification code.');
      return;
    }

    if (!phoneConfirmationResult) {
      showToast('⚠️ Session expired. Please request a new code.');
      resendPhoneOtp();
      return;
    }

    verifyBtn.disabled = true;
    verifyBtn.innerHTML = `<span class="spinner" style="display:inline-block;width:12px;height:12px;border:2px solid #fff;border-top-color:transparent;border-radius:50%;animation:spin 0.6s linear infinite;margin-right:6px;"></span> Verifying...`;

    try {
      const result = await phoneConfirmationResult.confirm(code);
      const user = result.user;
      const phoneNum = user.phoneNumber || document.getElementById('phoneNumberInput')?.value || '';
      const cleanPhone = phoneNum.replace(/[^0-9]/g, '');
      const username = 'phone_' + (cleanPhone.slice(-6) || Date.now().toString().slice(-6));

      const token = 'firebase_phone_' + user.uid;
      localStorage.setItem('habbittracker_token', token);
      localStorage.setItem('currentUser', username);
      localStorage.setItem('habbittracker_user', username);
      const phoneProfile = {
        fullName: 'Phone User (' + phoneNum + ')',
        email: phoneNum,
        photo: '',
        bloodGroup: ''
      };
      localStorage.setItem('habbittracker_profile', JSON.stringify(phoneProfile));
      localStorage.setItem('habbittracker_profile_v1', JSON.stringify(phoneProfile));

      // Sync phone account via backend API using verified Firebase ID token (server creates user doc)
      let serverToken = null;
      try {
        const idToken = await user.getIdToken();
        serverToken = await syncUserToFirestore(username, phoneNum, 'Phone User (' + phoneNum + ')', '', '', idToken);
      } catch (_) {}
      if (serverToken) {
        localStorage.setItem('habbittracker_token', serverToken);
      }

      showToast(`🎉 Welcome, @${username}! Phone verification successful.`);
      closePhoneAuthModal();
      setTimeout(() => {
        window.location.replace('index.html?tab=daily');
      }, 600);
    } catch (err) {
      console.error('OTP Verification Error:', err);
      showToast(`❌ Incorrect verification code: ${err.message || 'Please check and try again.'}`);
    } finally {
      verifyBtn.disabled = false;
      verifyBtn.textContent = 'Verify & Sign In';
    }
  }

  // Toggle Password Visibility
  const toggleBtn = document.getElementById('togglePassword');
  const passwordInput = document.getElementById('password');
  const eyeIcon = document.getElementById('eyeIcon');

  if (toggleBtn && passwordInput) {
    toggleBtn.addEventListener('click', () => {
      const isPassword = passwordInput.getAttribute('type') === 'password';
      passwordInput.setAttribute('type', isPassword ? 'text' : 'password');
      
      if (isPassword) {
        eyeIcon.innerHTML = `
          <path stroke-linecap="round" stroke-linejoin="round" d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l18 18" />
        `;
        eyeIcon.classList.add('text-ember');
      } else {
        eyeIcon.innerHTML = `
          <path stroke-linecap="round" stroke-linejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
          <path stroke-linecap="round" stroke-linejoin="round" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
        `;
        eyeIcon.classList.remove('text-ember');
      }
    });
  }



  let loginUsernameTimer = null;

  function resetLoginUsernameFeedback() {
    const inputEl = document.getElementById('username');
    const feedbackEl = document.getElementById('login-username-feedback');
    const iconEl = document.getElementById('login-username-icon');
    if (inputEl) {
      inputEl.classList.remove('border-red-500', 'border-emerald-500');
      inputEl.style.borderColor = '';
      inputEl.style.boxShadow = '';
    }
    if (feedbackEl) {
      feedbackEl.classList.add('hidden');
      feedbackEl.textContent = '';
    }
    if (iconEl) {
      iconEl.classList.add('hidden');
      iconEl.classList.remove('flex');
      iconEl.innerHTML = '';
    }
  }

  async function checkLoginUsernameAvailability() {
    // Only check username availability when creating an account, never during sign-in
    if (authMode !== 'register') {
      resetLoginUsernameFeedback();
      return true;
    }

    const inputEl = document.getElementById('username');
    const feedbackEl = document.getElementById('login-username-feedback');
    const iconEl = document.getElementById('login-username-icon');
    if (!inputEl) return false;

    const rawVal = inputEl.value.trim();
    if (!rawVal) {
      resetLoginUsernameFeedback();
      return false;
    }

    let normalizedUser = rawVal.toLowerCase();
    if (normalizedUser.includes('@')) {
      normalizedUser = normalizedUser.split('@')[0].replace(/[^a-zA-Z0-9_]/g, '');
    }

    const usernameRegex = /^[a-z0-9_]{3,20}$/;
    if (!usernameRegex.test(normalizedUser)) {
      inputEl.style.borderColor = '#ef4444';
      inputEl.style.boxShadow = '0 0 0 1px #ef4444';
      if (iconEl) {
        iconEl.classList.remove('hidden');
        iconEl.classList.add('flex');
        iconEl.innerHTML = `<span class="text-red-400 font-bold text-sm">✕</span>`;
      }
      if (feedbackEl) {
        feedbackEl.classList.remove('hidden');
        feedbackEl.className = 'text-xs mt-1.5 font-medium leading-tight text-red-400';
        feedbackEl.textContent = 'Username must be 3-20 lowercase letters, numbers, or underscores.';
      }
      return false;
    }

    if (iconEl) {
      iconEl.classList.remove('hidden');
      iconEl.classList.add('flex');
      iconEl.innerHTML = `<span class="inline-block w-3 h-3 border-2 border-white/40 border-t-transparent rounded-full animate-spin"></span>`;
    }

    try {
      const res = await fetch(`${API_BASE}/api/auth/check-username?username=${encodeURIComponent(normalizedUser)}`);
      const data = await res.json();

      if (inputEl.value.trim().toLowerCase() !== rawVal.toLowerCase() || authMode !== 'register') return false;

      if (data.available) {
        inputEl.style.borderColor = '#10b981';
        inputEl.style.boxShadow = '0 0 0 1px rgba(16,185,129,0.4)';
        if (iconEl) {
          iconEl.classList.remove('hidden');
          iconEl.classList.add('flex');
          iconEl.innerHTML = `<span class="text-emerald-400 font-bold text-sm">✓</span>`;
        }
        if (feedbackEl) {
          feedbackEl.classList.remove('hidden');
          feedbackEl.className = 'text-xs mt-1.5 font-medium leading-tight text-emerald-400';
          feedbackEl.textContent = '✓ Username available';
        }
        return true;
      } else {
        inputEl.style.borderColor = '#ef4444';
        inputEl.style.boxShadow = '0 0 0 1px #ef4444';
        if (iconEl) {
          iconEl.classList.remove('hidden');
          iconEl.classList.add('flex');
          iconEl.innerHTML = `<span class="text-red-400 font-bold text-sm">✕</span>`;
        }
        if (feedbackEl) {
          feedbackEl.classList.remove('hidden');
          feedbackEl.className = 'text-xs mt-1.5 font-medium leading-tight text-red-400';
          feedbackEl.textContent = data.error || 'Username is already taken';
        }
        return false;
      }
    } catch (err) {
      console.error('Username check error:', err);
    }
  }

  function handleLoginUsernameInput() {
    if (authMode !== 'register') {
      resetLoginUsernameFeedback();
      return;
    }
    clearTimeout(loginUsernameTimer);
    loginUsernameTimer = setTimeout(() => {
      checkLoginUsernameAvailability();
    }, 300);
  }

  function handleLoginUsernameBlur() {
    if (authMode !== 'register') {
      resetLoginUsernameFeedback();
      return;
    }
    clearTimeout(loginUsernameTimer);
    checkLoginUsernameAvailability();
  }

  // Toggle between Login and Register
  function toggleAuthMode() {
    resetLoginUsernameFeedback();
    authMode = authMode === 'login' ? 'register' : 'login';
    const screenTitle = document.getElementById('screenTitle');
    const screenSubtitle = document.getElementById('screenSubtitle');
    const emailLabel = document.getElementById('emailLabel');
    const usernameInput = document.getElementById('username');
    const fullNameGroup = document.getElementById('fullNameGroup');
    const classNameGroup = document.getElementById('classNameGroup');
    const optionsRow = document.getElementById('optionsRow');
    const submitBtnText = document.getElementById('submitBtnText');
    const footerPrompt = document.getElementById('footerPrompt');
    const toggleAuthBtn = document.getElementById('toggleAuthBtn');

    if (authMode === 'register') {
      screenTitle.textContent = 'CREATE ACCOUNT';
      screenSubtitle.textContent = 'Join HabbitTracker. Start building lasting habits.';
      if (emailLabel) emailLabel.textContent = 'USERNAME';
      if (usernameInput) { usernameInput.required = true; usernameInput.autocomplete = 'username'; }
      const pwdInput = document.getElementById('password');
      if (pwdInput) pwdInput.autocomplete = 'new-password';
      fullNameGroup.classList.remove('hidden');
      classNameGroup.classList.remove('hidden');
      document.getElementById('fullName').required = true;
      document.getElementById('className').required = true;
      optionsRow.classList.add('hidden');
      submitBtnText.textContent = 'Create Account';
      footerPrompt.textContent = 'Already have an account?';
      toggleAuthBtn.textContent = 'Sign in here!';
    } else {
      screenTitle.textContent = 'WELCOME BACK';
      screenSubtitle.textContent = 'Welcome back! Please enter your details.';
      if (emailLabel) emailLabel.textContent = 'USERNAME';
      if (usernameInput) usernameInput.required = true;
      const pwdInput = document.getElementById('password');
      if (pwdInput) pwdInput.autocomplete = 'current-password';
      fullNameGroup.classList.add('hidden');
      classNameGroup.classList.add('hidden');
      document.getElementById('fullName').required = false;
      document.getElementById('className').required = false;
      optionsRow.classList.remove('hidden');
      submitBtnText.textContent = 'Sign in';
      footerPrompt.textContent = "Don't have an account?";
      toggleAuthBtn.textContent = 'Sign up for free!';
    }
  }

  // Toast helper
  function showToast(msg, duration = 3000) {
    const toast = document.getElementById('toast');
    toast.textContent = msg;
    toast.classList.remove('hidden');
    setTimeout(() => {
      toast.classList.add('hidden');
    }, duration);
  }

  // Help modal
  function showHelpModal() {
    alert("HabbitTracker Support:\n\n• Enter your username (3-20 lowercase letters, numbers, or underscores) and password.\n• Habits and streaks sync securely across devices when signed in.\n• You can also sign in instantly using Google or Phone SMS.");
  }

  // Forgot Password modal
  function showForgotPassword() {
    const email = prompt("Enter your username to receive reset instructions:");
    if (email) {
      showToast(`Password reset link sent to ${email} (simulated).`);
    }
  }

  // Handle Form Submit
  async function handleAuthSubmit(e) {
    e.preventDefault();
    const username = document.getElementById('username').value.trim().toLowerCase();
    const password = document.getElementById('password').value;
    const submitBtn = document.getElementById('submitBtn');
    const fullName = document.getElementById('fullName').value.trim();
    const className = document.getElementById('className').value.trim();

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
    submitBtn.classList.add('opacity-70');
    const endpoint = authMode === 'login' ? `${API_BASE}/api/auth/login` : `${API_BASE}/api/auth/register`;
    try {
      const res = await fetchWithAuthTimeout(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 409 && data.canRestore) {
          const shouldRestore = confirm(`${data.error}\n\nWould you like to restore your account now?`);
          if (shouldRestore) {
            const restoreRes = await fetchWithAuthTimeout(`${API_BASE}/api/user/restore`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ username, password })
            });
            const restoreData = await restoreRes.json().catch(() => ({}));
            if (restoreRes.ok && restoreData.token) {
              const restoredUser = restoreData.username || username;
              localStorage.setItem('habbittracker_token', restoreData.token);
              localStorage.setItem('currentUser', restoredUser);
              localStorage.setItem('habbittracker_user', restoredUser);
              localStorage.setItem(VERIFIED_DEVICE_USER_KEY, restoredUser);
              showToast('🎉 Account successfully restored! Redirecting...');
              setTimeout(() => { window.location.replace('index.html?tab=daily'); }, 600);
              return;
            } else {
              showToast(`⚠️ ${restoreData.error || 'Restore failed.'}`);
              return;
            }
          }
        }
        const rejected = classifyAuthOutcome({ ok: false, status: res.status, data });
        showToast(`⚠️ ${rejected.message}`);
        return;
      }
      const outcome = classifyAuthOutcome({ ok: res.ok, status: res.status, data });
      if (!outcome.ok) {
        showToast(`⚠️ ${outcome.message}`);
        return;
      }
      localStorage.setItem('habbittracker_token', outcome.token);
      localStorage.setItem('currentUser', outcome.username);
      localStorage.setItem('habbittracker_user', outcome.username);
      localStorage.setItem(VERIFIED_DEVICE_USER_KEY, outcome.username);
      const loggedProfile = { fullName: data.fullName || fullName, className: data.className || className };
      localStorage.setItem('habbittracker_profile', JSON.stringify(loggedProfile));
      localStorage.setItem('habbittracker_profile_v1', JSON.stringify(loggedProfile));
      syncUserToFirestore(outcome.username, '', data.fullName || fullName, '', data.className || className);
      showToast(`🔓 ${authMode === 'login' ? 'Logged in' : 'Account created'} successfully! Redirecting...`);
      setTimeout(() => { window.location.replace('index.html?tab=daily'); }, 600);
    } catch (err) {
      const netOutcome = classifyAuthOutcome({ error: err });
      showToast(`⚠️ ${netOutcome.message}`);
    } finally {
      submitBtn.disabled = false;
      submitBtn.classList.remove('opacity-70');
    }
  }

  // ==========================================
  // GOOGLE SIGN-IN CLIENT LOGIC
  // ==========================================
  let googleClientInitialized = false;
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
      let configFetchError = false;
      try {
        const res = await fetchWithAuthTimeout(`${API_BASE}/api/config`);
        if (res.ok) {
          const config = await res.json().catch(() => ({}));
          if (config && config.googleClientId) clientId = config.googleClientId;
        } else {
          configFetchError = true;
          console.warn('Server /api/config returned HTTP', res.status);
        }
      } catch (cfgErr) {
        configFetchError = true;
        console.warn('Could not fetch server config:', cfgErr);
      }

      if (configFetchError) {
        showToast('⚠️ Could not reach the server to load Google Sign-In. Please check your connection or open the official app URL.');
        return;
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
          auto_select: false,
          cancel_on_tap_outside: true
        });
        googleClientInitialized = true;
      }

      // Prompt GIS One-Tap / Account Chooser for a signed ID token
      google.accounts.id.prompt((notification) => {
        if (notification && (notification.isNotDisplayed() || notification.isSkippedMoment())) {
          showToast('ℹ️ Google One-Tap was dismissed or blocked by browser settings. Please allow third-party sign-in or use username/password.');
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
        localStorage.setItem('habbittracker_token', outcome.token);
        localStorage.setItem('currentUser', outcome.username);
        localStorage.setItem('habbittracker_user', outcome.username);
        showToast(`🎉 Welcome, ${outcome.username}! Redirecting...`);
        setTimeout(() => {
          window.location.replace('index.html?tab=daily');
        }, 600);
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
  window.onAndroidGoogleSignInSuccess = async function(tokenOrEmail, name, idToken) {
    if (!idToken || typeof idToken !== 'string') {
      showToast('❌ Google sign-in did not return a verified ID token. Please try again.');
      return;
    }
    await sendVerifiedGoogleAuth({ credential: idToken });
  };

  // Phone authentication and Firestore support remain active.

  // CSP-compliant event listeners (no inline on* attributes)
  document.getElementById('helpBtn')?.addEventListener('click', () => showHelpModal());
  document.getElementById('authForm')?.addEventListener('submit', (e) => {
    e.preventDefault();
    handleAuthSubmit(e);
  });
  document.getElementById('username')?.addEventListener('input', () => handleLoginUsernameInput());
  document.getElementById('username')?.addEventListener('blur', () => handleLoginUsernameBlur());
  document.getElementById('forgotPasswordLink')?.addEventListener('click', (e) => {
    e.preventDefault();
    showForgotPassword();
  });
  document.getElementById('googleSignInBtn')?.addEventListener('click', () => handleGoogleSignIn());
  document.getElementById('phoneSignInBtn')?.addEventListener('click', () => openPhoneAuthModal());
  document.getElementById('toggleAuthBtn')?.addEventListener('click', () => toggleAuthMode());
  document.getElementById('closePhoneModalBtn')?.addEventListener('click', () => closePhoneAuthModal());
  document.getElementById('sendOtpBtn')?.addEventListener('click', () => handleSendPhoneOtp());
  document.getElementById('verifyOtpBtn')?.addEventListener('click', () => handleVerifyPhoneOtp());
  document.getElementById('resendOtpBtn')?.addEventListener('click', () => resendPhoneOtp());
