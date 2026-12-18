# Manual Production & Console Security Checklist

Items below **cannot** be automated inside repository code and must be configured or verified by the repository owner in external consoles before deploying.

## 1. Render Environment Variables (REQUIRED before next deploy)

Because startup secret enforcement was hardened (`V10`):

- [ ] `SESSION_SECRET`: >= 32 random chars (separate from all other keys).
- [ ] `PAYMENT_WEBHOOK_SECRET` (or `STRIPE_WEBHOOK_SECRET`): >= 32 random chars.
- [ ] `MESSAGE_EVIDENCE_KEY`: **NEWLY REQUIRED in production**, >= 32 chars, distinct from `SESSION_SECRET`.
- [ ] `ADMIN_PASSWORD`: strong unique password (>= 16 chars; rotate from any prior temporary value).
- [ ] `CORS_ORIGIN`: exact production origin (`https://habbittracker-2.onrender.com`, no `*` wildcard).
- [ ] `DB_STORAGE_MODE=firestore`
- [ ] `FIREBASE_PROJECT_ID=habbit-tracker-11111` (and `FIREBASE_SERVICE_ACCOUNT_KEY` JSON kept strictly in Render secret/env, never in git).
- [ ] `GOOGLE_CLIENT_ID` (and `GOOGLE_ANDROID_CLIENT_ID` if Android app is shipped) & `GOOGLE_AUTH_ENABLED=true`.
- [ ] `GEMINI_API_KEY` (if AI Coach enabled) + `GEMINI_MODEL=gemini-2.5-flash`.
- [ ] *(Opt-in, ask before enabling)* `ADMIN_TOTP_SECRET`: RFC 6238 TOTP 2FA for `/api/admin/login` is built & tested (disabled by default so existing admin login keeps working). To turn it on, generate a Base32 secret, enroll it in an authenticator app, and set `ADMIN_TOTP_SECRET` in Render.
- [ ] *(Decision needed from owner)* `MIN_PASSWORD_LENGTH` is currently `6` (`src/common-passwords.js` now rejects common/breached passwords and >72 UTF-8 byte inputs). Confirm if we should raise `MIN_PASSWORD_LENGTH` from `6` to `8`.
- [ ] *(Decision needed from owner)* **Anti-Bot Registration / Firebase App Check & CAPTCHA**: `/api/auth/register` enforces `authRateLimiter` (10/min/IP) and supports `REGISTRATION_ENABLED=false` emergency circuit breaker, plus per-account lockout and AI caps. Adding Cloudflare Turnstile / hCaptcha / Firebase App Check requires external console keys & client SDK approval (zero-dependency rule). Confirm whether to enable Firebase App Check and/or CAPTCHA on web signup.
- [ ] *(Decision needed from owner)* **Minors / COPPA & `className` Field (`docs/security/minors.md`)**: `className` is hidden from strangers, search, and leaderboards. Confirm whether to add a 13+ / guardian-consent checkbox on registration or rename `className` to "Group / Track (Optional)".

## 2. Google Cloud Billing & Quota Alerts

- [ ] Configure Google Cloud Billing **Budget Alerts** (50%, 80%, 100%) on project `habbit-tracker-11111` (covers Firestore reads/writes and Gemini API quota spend).
- [ ] Set an explicit daily request quota cap on `GEMINI_API_KEY` in Google Cloud Console -> Credentials alongside server-side `AI_COACH_GLOBAL_MONTHLY_CAP=1000`.

*(Additional items for Firebase Console, GitHub Branch Protection, Dead Vercel/GitHub Pages removal, and Android Signing will be appended in Steps 11–15.)*
