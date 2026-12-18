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

*(Additional items for Firebase Console, GitHub Branch Protection, Dead Vercel/GitHub Pages removal, and Android Signing are listed below:)*

## 3. Firebase Console & Cloud Firestore Hardening (`A2-26`)

- [ ] **Firestore TTL Policies**: Enable Time-to-Live automatic deletion on:
  - Collection `sessions`, field `expiresAt`
  - Collection `_webhook_events`, field `expiresAt`
  - Collection `_message_evidence`, field `expiresAt` (backup alongside `scripts/purge-deleted-accounts.js` cron)
- [ ] **Firestore Backups / PITR**: Enable Point-in-Time Recovery (PITR) and scheduled daily exports for `habbit-tracker-11111`.
- [ ] **API Key Restrictions**: In Google Cloud Console -> Credentials, restrict Web API key by HTTP referrer (`https://habbittracker-2.onrender.com/*`) and Android key by package + SHA-1/SHA-256.
- [ ] **Disable Unused Auth Providers**: Keep Phone Auth + Google Identity Services enabled; disable unused Email/Password or Anonymous providers in Firebase Authentication.
- [ ] **Firebase App Check**: Enable Play Integrity (Android) and reCAPTCHA Enterprise (Web) once client SDK keys are approved.

## 4. GitHub Repository, Branch Protection & Dead Deploys (`A2-25`)

- [ ] **2FA**: Confirm hardware key / TOTP two-factor authentication on GitHub repository owner and all collaborators.
- [ ] **Branch Protection on `main`**: Require pull requests, require passing CI checks (`Secret Scan`, `Test Suite`), dismiss stale approvals, block force pushes and branch deletion.
- [ ] **External Deploys**: Repo `vercel.json`, `netlify.toml`, `_redirects` are gone, and confirm GitHub Pages, Vercel, and Netlify dashboard integrations are disabled so static mirrors never expose `.rules`/HTML outside Render.

## 5. Android Release Keystore & Application ID (`A2-27`)

- [ ] *(Decision needed from owner)* Replace placeholder `applicationId "com.example.habittracker"` in `app/build.gradle.kts` with your final unique reverse-domain package ID before Play Store publishing.
- [ ] Store release `.jks` signing keystore and passwords strictly outside git (`*.jks`/`*.keystore` are gitignored) with offline encrypted backup, then register release SHA-1 and SHA-256 in Firebase Console (`app/google-services.json` is gitignored) and Google Cloud OAuth Android client (`GOOGLE_ANDROID_CLIENT_ID`).

## 6. Dependency Upgrade Decision (`A2-24`)

- [ ] *(Decision needed from owner)* Production `npm audit --omit=dev` has **0 vulnerabilities**. Dev-only test dependencies (`@firebase/rules-unit-testing` -> `firebase@12` -> `@grpc/grpc-js`, `image-size`) report 6 high advisories fixable only via a breaking major upgrade (`firebase@13`). Confirm before running a breaking dev dependency major upgrade.

*(Additional items for monitoring & incident drills will be appended in Step 15.)*
