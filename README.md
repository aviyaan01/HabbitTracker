# HabbitTracker

**An offline-first habit tracking PWA and Android WebView app with social accountability, real-time direct messaging, local alarms, and an optional Gemini-powered AI Coach.**

![CI Status](https://img.shields.io/badge/CI-GitHub%20Actions-2088FF?logo=githubactions&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js-%3E%3D20-339933?logo=nodedotjs&logoColor=white)
![Platform](https://img.shields.io/badge/Platform-Web%20PWA%20%2B%20Android-0284C7)
![License](https://img.shields.io/badge/License-Not%20Specified-lightgrey)

**Language:** **English** | [বাংলা (Bengali)](README.bn.md)

---

## Overview

HabbitTracker helps students and everyday builders turn daily routines into consistent habits without requiring constant internet access. Every habit check-in works immediately offline in the browser or Android app and syncs to an Express + Cloud Firestore backend when online. Beyond solo tracking across Daily, Weekly, Monthly, and History views, HabbitTracker includes mutual friend accountability, emoji nudges, a friend leaderboard, real-time direct chat, and an optional AI Habit Coach.

| Feature | Summary | Status |
|---|---|---|
| Daily, Weekly, Monthly & History | Habit/task check-ins, custom day schedules, streaks, 52-week/monthly calendar & history | **Stable** |
| Local Alarms & Ringtones | Scheduled reminder windows, 5 Web Audio synthesizer presets, custom audio upload | **Stable** |
| Multi-Method Auth | Username/password (`bcrypt` cost 12), Google Sign-In ID token, Firebase Phone OTP | **Stable** |
| Social Accountability | Mutual friends, friend search, 8-emoji nudges, friends-only leaderboard | **Stable** |
| Direct Messaging | Real-time SSE chat, unread badges, reply quotes, reactions, edit (15m), unsend (60m), report | **Stable** |
| AI Habit Coach | Gemini API (`gemini-2.5-flash` default) with PII redaction + offline fallback engine | **Stable** |
| Cloud Backup & JSON Snapshot | Cloud backup/restore (`<= 900 KB`) plus local JSON export/import | **Stable** |
| Themes & Offline PWA | 6 themes (`Ember & Tide`, `Daylight`, `Sakura`, `Ocean`, `Sunset`, `Matrix`), `sw.js` cache | **Stable** |
| Android WebView App | Kotlin `WebViewAssetLoader` wrapper with Credential Manager Google Sign-In | **Stable** |
| Admin TOTP 2FA | Optional RFC 6238 TOTP check on `/api/admin/login` via `ADMIN_TOTP_SECRET` | **Beta** *(opt-in)* |
| Paid Pro Subscriptions | Catalog & webhook/coupon plumbing built; `/api/upgrade` disabled (`GATEWAY_NOT_CONFIGURED`) | **Planned** |
| Remote Push Notifications (FCM) | Background server push notifications beyond local alarms/in-app listeners | **Planned** |

---

## Table of Contents

- [Screenshots](#screenshots)
- [Get the Most Out of HabbitTracker](#get-the-most-out-of-habbittracker)
- [Quick Start for Developers & Self-Hosters](#quick-start-for-developers--self-hosters)
- [Architecture Overview](#architecture-overview)
- [Security & Privacy Summary](#security--privacy-summary)
- [Testing & Quality](#testing--quality)
- [Android App Build & Asset Sync](#android-app-build--asset-sync)
- [Deployment (Render & Firebase)](#deployment-render--firebase)
- [Roadmap](#roadmap)
- [Contributing, License & Contact](#contributing-license--contact)

---

## Screenshots

Captured at mobile viewport (`390x844`) with seeded demo data:

| Daily (Ember & Tide) | Daily (Daylight) | Weekly View | Friends & Leaderboard |
|---|---|---|---|
| ![Daily Dark](docs/images/daily-dark.webp) | ![Daily Light](docs/images/daily-light.webp) | ![Weekly View](docs/images/weekly.webp) | ![Friends View](docs/images/friends.webp) |

| Side Navigation Drawer | Direct Chat | Settings Sheet |
|---|---|---|
| ![Side Drawer](docs/images/drawer.webp) | ![Direct Chat](docs/images/chat.webp) | ![Settings Sheet](docs/images/settings.webp) |

---

## Get the Most Out of HabbitTracker

### 5-Minute Quick Start
1. **Create an account** on `login.html` using a username (`3–20` lowercase letters/numbers/underscores), full name, optional group/class label, and password (`>= 6` characters, common passwords blocked), or sign in with **Google** or **Phone OTP**.
2. **Add 2–3 starter habits** on the **Daily** tab (Free accounts support up to `5` active habits).
3. **Set a reminder time** by tapping the alarm icon next to a habit and choosing specific days (`Mon–Sun`) if it is not every day.
4. **Check off habits** as you finish them to build your active streak and today's progress bar.
5. **Explore views** using the bottom tabs (**Daily**, **Weekly**, **Monthly**, **Friends**) and open the **☰ menu** for **Profile**, **Leaderboard**, **History**, **Alarms & Notifications**, **Upcoming Hub**, and **Help**.

### Recommended Daily & Weekly Routine
- **Morning (1 min):** Open **Daily**, review today's scheduled habits and one-off daily tasks, and check any overnight friend nudges.
- **During the day:** Respond to reminder alarms and tap check-ins as soon as each habit finishes so completion timestamps stay accurate.
- **Evening (2 min):** Complete any remaining check-ins, send a quick **nudge** or **chat message** to an accountability partner, and trigger a **Cloud Backup** in **⚙️ Settings** if you added new habits.
- **Weekly review (5 min):** Switch to **Weekly** to review your weekly focus and reward, and open **Monthly** or **History** (`☰ -> History`) to spot which days of the week slip most often.

### Habit-Building Tips Mapped to App Features
- **Start small:** Stick to `2–3` core habits first rather than filling all 5 free slots on day one.
- **Attach to existing cues:** Set each habit's **reminder time** right after an anchor routine (e.g., `07:30` after breakfast, `22:00` before sleep).
- **Protect momentum:** Watch your **highest streak** and **Monthly** calendar heatmap to keep visual continuity.
- **Recover after a missed day:** Use **Weekly** / **History** to adjust unrealistic weekday schedules instead of abandoning the habit.

### Social Features Used Well
- **Mutual Friends:** Search by exact username or verified email in **Friends**; connections require mutual acceptance.
- **Nudges:** Send one of 8 preset encouragement emojis (`🔥`, `👏`, `💪`, `⭐`, `⚡`, `🎯`, `🏆`, `✨`) to confirmed friends.
- **Leaderboard:** Compares streaks and today's progress **only among confirmed friends** (never strangers).
- **Direct Messages (`💬` topbar icon):** Real-time chat with unread badge counts, reply quotes, emoji reactions, **Edit** (within `15` minutes, max `10` edits), **Delete for me** (with 5-second Undo), **Delete for everyone / Unsend** (within `60` minutes), and **Report**.
- **Privacy Tips:** Strangers cannot see your friends list, messages, email, blood group, class label, or Firebase UID. You can remove a friend or report inappropriate messages directly from the chat action menu (`···` / long-press).

### AI Coach (Optional)
- Open **AI Coach** from **☰ -> Upcoming Hub** (or `/api/ai/coach`) to ask routine questions.
- **What it uses:** Only your prompt and up to `20` sanitized habit names (capped at `60` chars each). Outbound emails, phone numbers, and secret-like tokens are automatically redacted before contacting Google Gemini (`gemini-2.5-flash`).
- **What it cannot do:** It never reads your passwords, private chat threads, or payment records, and falls back gracefully to an offline behavioral coaching engine if Gemini is unconfigured or unavailable.

### Themes, Alarms, PWA Install & Android
- **6 Built-in Themes:** Switch anytime in **⚙️ Settings -> Appearance** between *Ember & Tide*, *Daylight*, *Sakura*, *Ocean*, *Sunset*, and *Matrix*.
- **Alarms & Notifications:** Open **☰ -> Alarms & Notifications** (or link inside **⚙️ Settings**) to choose from 5 Web Audio synthesizer melodies (`ember`, `zen`, `cyber`, `energize`, `cascade`) or upload a custom ringtone.
- **Install as PWA:** In Chrome/Edge/Safari, use **Install App / Add to Home Screen** (`manifest.json` + `sw.js` cache offline assets).
- **Android App:** Loads identical web assets locally over `https://appassets.androidplatform.net` inside `WebView` with native Credential Manager Google Sign-In.

### Backup, Restore & 30-Day Account Recovery
- **Cloud Backup:** Save your full snapshot (habits, completions, daily tasks, weekly metadata, habit history) in **⚙️ Settings -> Backup & Data** (enforces a `900 KB` serialized limit to fit Cloud Firestore's `1 MiB` document limit).
- **JSON Export/Import:** Download a portable `.json` backup or restore locally without cloud sync.
- **Account Deletion & Recovery:** Deleting an account soft-deletes it with a **30-day recovery window** (`POST /api/user/restore` with username + password, or restore during Google Sign-In) before permanent purge removes user data, friends links, messages, sessions, and login-throttle records.

### Keyboard & Accessibility Tips
- Press `Escape` to close the navigation drawer, Settings sheet, Messages hub, or Help modal (focus returns to the trigger button).
- Press `Enter` in the Daily habit input to add a habit immediately.
- On Android, the hardware **Back** button closes open sheets/drawers first, returns from non-Daily tabs to **Daily**, and exits only from Daily.

### FAQ
- **Does it work offline?** Yes. Habit check-ins and cached UI views work offline in `localStorage` and Service Worker cache (`sw.js`), syncing when connectivity returns.
- **Is my data safe?** Passwords use `bcrypt` (cost 12), sessions use random tokens stored as SHA-256 hashes, and Firestore rules deny cross-user reads/writes. See [Security & Privacy Summary](#security--privacy-summary).
- **Forgot password?** If your account has a verified Google email linked, sign in with Google; otherwise password-reset email delivery is not yet integrated (see [Roadmap](#roadmap)).
- **Can I change my username?** Yes, in **⚙️ Settings -> Account & Privacy -> Edit Profile**. Renaming atomically migrates friends, messages, sessions, and caches while keeping you signed in.
- **Why does a friend not appear in search?** Search matches exact username, display name prefix (`>= 3` chars), or **verified** email only; deactivated and system-reserved accounts are excluded.
- **Why was a nudge not delivered?** Both users must be confirmed friends, rate-limited at `15` nudges/minute, and recipients without a linked verified Firebase UID receive nudges on next login/delivery sync.

---

## Quick Start for Developers & Self-Hosters

### Prerequisites
- **Node.js `>= 20`** (`package.json` `engines.node`) and `npm`
- **Java 17 + Firebase CLI** *(optional — only needed to run local Firestore Emulator tests `npm run test:rules` and `npm run test:store`)*

### Run Locally (Zero-Dependency Local DB Mode)

```bash
git clone <your-repo-url>
cd HabbitTracker
npm ci
cp .env.example .env
```

Set minimal local development values in `.env` (keep `DB_STORAGE_MODE=local` so no Firebase credentials are needed):

```env
PORT=3000
NODE_ENV=development
DB_STORAGE_MODE=local
DB_PATH=./data/db.json
CORS_ORIGIN=http://localhost:3000
SESSION_SECRET=dev-local-session-secret-change-me-32chars
ADMIN_PASSWORD=dev-local-admin-password-16chars
PAYMENT_WEBHOOK_SECRET=dev-local-webhook-secret-32chars!!
MESSAGE_EVIDENCE_KEY=dev-local-evidence-key-32chars!!
```

Start the server and verify:

```bash
npm start
# Open http://localhost:3000/login.html in your browser
# Or check health endpoint:
curl http://localhost:3000/api/health
```

> **Production Secret Enforcement (`server.js`):** In `NODE_ENV=production`, the server **refuses to start** (`process.exit(1)`) if `SESSION_SECRET`, `PAYMENT_WEBHOOK_SECRET`, or `MESSAGE_EVIDENCE_KEY` is missing, shorter than `32` chars, or matches a placeholder/weak default, or if `ADMIN_PASSWORD` is shorter than `16` chars, or if `NODE_ENV=test` is combined with `RENDER` / `K_SERVICE`.

### All Environment Variables

<details>
<summary>Full Environment Variable Reference (from <code>.env.example</code> and <code>server.js</code>)</summary>

| Variable | Required? | Default | Sensitivity | Description |
|---|---|---|---|---|
| `PORT` | No | `3000` | Public | HTTP server listen port |
| `NODE_ENV` | Recommended | `development` | Public | `development`, `test`, or `production` (never `test` on Render/Cloud Run) |
| `CORS_ORIGIN` | Prod Yes | Render origins | Public | Comma-separated allowed origins (wildcards `*` rejected in prod) |
| `DB_STORAGE_MODE` | Recommended | Auto-detect | Public | `firestore` (production) or `local` (dev fallback `data/db.json`) |
| `DB_PATH` | No | `./data/db.json` | Private | Local JSON database path when `DB_STORAGE_MODE=local` |
| `FIRESTORE_EMULATOR_HOST` | Emulator | Unset | Public | Host:port for Firestore emulator (e.g. `127.0.0.1:8080`) |
| `SESSION_SECRET` | **Yes** | None | **Keep Private** | Session/HMAC signing secret (`>= 32` chars required in prod) |
| `SESSION_EXPIRY_HOURS` | No | `24` | Public | User session TTL in hours |
| `ADMIN_PASSWORD` | **Yes** | None | **Keep Private** | Admin portal passphrase (`>= 16` chars required) |
| `ADMIN_TOTP_SECRET` | Optional | Unset | **Keep Private** | Base32 RFC 6238 TOTP secret for admin 2FA |
| `ADMIN_SESSION_EXPIRY_HOURS` | No | `4` | Public | Admin session lifetime in hours |
| `PAYMENT_WEBHOOK_SECRET` / `STRIPE_WEBHOOK_SECRET` | **Yes (Prod)** | None | **Keep Private** | Webhook HMAC-SHA256 verification secret (`>= 32` chars in prod) |
| `MESSAGE_EVIDENCE_KEY` | **Yes (Prod)** | None | **Keep Private** | AES-256-GCM key (`>= 32` chars, distinct from `SESSION_SECRET`) |
| `MESSAGE_EVIDENCE_KEY_PREV` | Optional | Unset | **Keep Private** | Comma-separated retired evidence keys for key rotation |
| `MESSAGE_UNSEND_WINDOW_MINUTES` | No | `60` | Public | Minutes after send during which sender may unsend for everyone |
| `MESSAGE_EDIT_WINDOW_MINUTES` | No | `15` | Public | Minutes after send during which sender may edit a message |
| `MESSAGE_EVIDENCE_RETENTION_DAYS` | No | `30` | Public | Days to retain encrypted moderation evidence before purge |
| `GOOGLE_PROJECT_ID` / `FIREBASE_PROJECT_ID` | Firestore/Auth | Unset | Public | Firebase/GCP Project ID for ID-token `aud`/`iss` verification |
| `GOOGLE_CLIENT_ID` | For Google Auth | Unset | Public | Google Web OAuth Client ID (required for `/api/auth/google`) |
| `GOOGLE_ANDROID_CLIENT_ID` | For Android Google | Unset | Public | Additional Google OAuth audience for Android Credential Manager |
| `GOOGLE_AUTH_ENABLED` | No | `false` | Public | Set `true` in prod to require `GOOGLE_CLIENT_ID` at startup |
| `FIREBASE_SERVICE_ACCOUNT_KEY` / `GOOGLE_APPLICATION_CREDENTIALS` | Firestore Prod | Unset | **Keep Private** | Service account file path or inline JSON string |
| `FIREBASE_API_KEY`, `FIREBASE_AUTH_DOMAIN`, `FIREBASE_STORAGE_BUCKET`, `FIREBASE_MESSAGING_SENDER_ID`, `FIREBASE_APP_ID`, `FIREBASE_CONFIG` | Client Firebase | Unset | Public Client Config | Served to client via `GET /api/config` |
| `GEMINI_API_KEY` | Optional (AI) | Unset | **Keep Private** | Google AI Studio key sent via `x-goog-api-key` header |
| `AI_ENABLED` | No | `true` | Public | Set `false` to disable `/api/ai/coach` (`503 AI_DISABLED`) |
| `GEMINI_MODEL` | No | `gemini-2.5-flash` | Public | Gemini model ID for AI Coach |
| `GEMINI_TIMEOUT_MS` | No | `15000` | Public | Gemini HTTP request timeout (ms) |
| `AI_COACH_DAILY_LIMIT` / `AI_COACH_MONTHLY_LIMIT` / `AI_COACH_GLOBAL_MONTHLY_CAP` | No | `20` / `100` / `1000` | Public | Persistent AI Coach usage caps in `_usage` |
| `LOGIN_LOCKOUT_THRESHOLD` / `WINDOW_MS` / `BASE_MS` / `MAX_MS` | No | `5` / `900000` / `30000` / `1800000` | Public | Persistent per-account login backoff tuning |
| `REGISTRATION_ENABLED` | No | `true` | Public | Emergency signup kill switch (`false` -> `503`) |
| `MESSAGING_ENABLED` | No | `true` | Public | Emergency message-mutation kill switch (`false` -> `503`) |
| `PAYMENTS_ENABLED` | No | `true` | Public | Emergency payment/coupon/upgrade kill switch (`false` -> `503`) |
| `READ_ONLY_MODE` | No | `false` | Public | Maintenance kill switch (`true` -> `503` on user writes) |
| `SSE_MAX_PER_USER` / `SSE_MAX_PER_IP` / `SSE_MAX_GLOBAL` / `SSE_MAX_LIFETIME_MS` | No | `5` / `15` / `500` / `1800000` | Public | `/api/messages/events` connection and lifetime caps |
| `MAX_CONCURRENT_BCRYPT` / `MAX_QUEUED_BCRYPT` | No | `8` / `64` | Public | Bcrypt worker semaphore caps (`503 AUTH_BUSY` when saturated) |
| `HTTP_REQUEST_TIMEOUT_MS` / `HTTP_HEADERS_TIMEOUT_MS` / `HTTP_KEEPALIVE_TIMEOUT_MS` | No | `30000` / `15000` / `60000` | Public | Node HTTP Slowloris & proxy keep-alive timeouts |
| `DISABLE_AUTH_RATE_LIMIT` / `TEST_AUTH_RATE_LIMIT` / `DEBUG` | Test/Dev only | Unset | Public | Test rate-limit and debug flags |

</details>

---

## Architecture Overview

See [docs/architecture.md](docs/architecture.md) for all **7 Mermaid diagrams** (System Context, Container/Component, Authentication Sequence, Messaging/SSE Sequence, Firestore Data Model ER Diagram, Deployment/Sync Pipeline, and Defense-in-Depth Security Layers).

### Key Diagrams (System Context & Data Model)

```mermaid
flowchart LR
    User["User (Mobile / Desktop)"]
    PWA["Web PWA (index.html, login.html, sw.js)"]
    Android["Android WebView App (MainActivity.kt)"]
    API["Express API Server (server.js on Render)"]
    FS["Cloud Firestore (Production DB)"]
    FA["Firebase Auth and Google Sign-In"]
    Gemini["Google Gemini API (AI Coach, Optional)"]

    User --> PWA
    User --> Android
    PWA -->|"HTTPS REST and SSE"| API
    Android -->|"HTTPS REST, SSE, and Credential Bridge"| API
    PWA -->|"Client SDK (Phone Auth, Nudge Listener)"| FA
    PWA -->|"Client SDK (Read Nudges)"| FS
    API -->|"Admin SDK"| FS
    API -->|"Verify ID Tokens"| FA
    API -->|"POST generateContent (x-goog-api-key)"| Gemini
```

```mermaid
erDiagram
    users ||--|| _private : "1:1 public/private split"
    users ||--o{ sessions : "hashed tokenHash"
    users ||--o| backups : "max 900KB snapshot"
    users ||--o| userData : "sync payload"
    users ||--o{ nudges : "toUid notifications"
    users ||--o{ _login_attempts : "lockout counters"
    messages ||--o{ _message_evidence : "AES-256-GCM on unsend"
    _orders ||--o{ _webhook_events : "idempotent claims"
    _coupons ||--o{ redemptions : "per-user cap"
```

### Tech Stack

| Layer | Technology / Version | Purpose |
|---|---|---|
| Runtime | Node.js `>= 20` | Server runtime & built-in `node:test` runner |
| Backend API | `express` `^4.19.2` | REST API, allowlisted static serving, SSE |
| Validation & Security | `zod` `^4.6.5`, `helmet` `^8.3.0`, `cors` `^2.8.5`, `bcryptjs` `^3.0.3` | Strict schemas, CSP/HSTS, CORS, async password hashing |
| Database & Auth | `firebase-admin` `^14.5.0`, `dotenv` `^17.4.2` | Cloud Firestore & Firebase ID token verification (plus local JSON dev adapter) |
| Frontend | Vanilla HTML/CSS/JS + Service Worker (`sw.js` `v21`) | Offline-first PWA with declarative `data-action` delegation |
| Android Wrapper | Kotlin `WebView` + `WebViewAssetLoader` + Credential Manager | Native Android container loading byte-identical web assets |
| CI & Hooks | GitHub Actions (`.github/workflows/ci.yml`), `husky` `^9.1.7` | Secret scan, audit gate, unit/adversarial/emulator tests |

### Repository Structure

```text
HabbitTracker/
├── server.js                  # Express API gateway, middleware stack, SSE hub & route handlers
├── src/                       # Backend modules (database.js, logger.js, media-guard.js, net-guard.js, reserved-usernames.js, common-passwords.js)
├── index.html, login.html     # Web PWA pages (strict CSP, zero inline event handlers)
├── admin.html                 # Admin portal shell (noindex, no-store)
├── privacy-policy.html        # Public privacy policy
├── css/, js/, sw.js, manifest.json  # External styles, app/auth/admin scripts & PWA service worker
├── app/                       # Android Kotlin WebView project (synced assets in app/src/main/assets/)
├── firestore.rules            # Deny-by-default Firestore security rules
├── firestore.indexes.json     # Firestore index configuration
├── scripts/                   # DB migration, 30-day purge, secret scanner & test runners
├── test/                      # Unit, flow, client-logic, emulator rules/store & adversarial tests + fuzzer
├── docs/                      # Architecture, permissions, hosting, decisions (ADRs) & security reports
├── .github/workflows/ci.yml   # SHA-pinned CI workflow
└── .env.example               # Complete environment variable template
```

### API Overview

<details>
<summary>Route Groups, Auth Requirements & Rate Limiters (from <code>server.js</code>)</summary>

| Route Group | Auth Required | Rate Limiter / Guard | Purpose |
|---|---|---|---|
| `GET /`, `/login`, `/privacy-policy.html`, `/sw.js`, `/manifest.json`, `/css/*`, `/js/*` | Public (Allowlist) | Strict `PUBLIC_STATIC_FILES` map | Serve public PWA assets only (`404` for everything else) |
| `POST /api/auth/register`, `login`, `google`, `sync-offline-account`, `GET check-username` | Public | `authRateLimiter` (`10/min/IP`) + DB account lockout | Account creation, password/Google login & offline sync |
| `POST /api/auth/logout`, `logout-all`, `GET /api/config` | Optional / `requireAuth` | `SESSION_SECRET` / token hash | Session revocation & public Firebase/Google client config |
| `GET/PUT /api/user/profile`, `DELETE /api/user/account`, `POST /api/user/restore` | `requireAuth` / Password | Zod `.strict()` + atomic rename + `authRateLimiter` on restore | Profile edits, username rename, soft delete & 30-day restore |
| `GET/POST /api/sync`, `GET/POST /api/backup` | `requireAuth` | Plan limit (`<=5` free), `900 KB` backup ceiling | Habit registry sync & cloud snapshot backup/restore |
| `GET /api/users/search`, `GET/POST /api/friends/*`, `POST /api/friends/nudge` | `requireAuth` | `userSearchRateLimiter` (`30/min`), `friendActionRateLimiter` (`20/min`), `nudgeRateLimiter` (`15/min`) | Directory lookup, friend requests & emoji nudges |
| `GET /api/messages/events`, `conversations`, `/:friend`, `POST/PATCH/DELETE/react/report` | `requireAuth` | SSE caps (`5/user`, `15/IP`), `messageRateLimiter` (`40/min`), mutation limiters | Real-time SSE + persistent chat with edit/unsend/evidence |
| `GET /api/leaderboard`, `GET /api/challenges`, `POST /api/challenges/start` | `requireAuth` / Public catalog | Bounded activity stats | Friends-only leaderboard & challenge packs |
| `POST /api/ai/coach` | `requireAuth` | `aiCoachBurstLimiter` (`5/min`) + persisted `_usage` quotas | Optional Gemini AI Coach + offline fallback |
| `POST /api/payments/create-order`, `/api/coupons/redeem`, `/api/payments/webhook`, `/api/upgrade` | `requireAuth` / HMAC | `couponRateLimiter` (`25/min`) + `PAYMENTS_ENABLED`; `/api/upgrade` `403` | Order/coupon/webhook plumbing (`upgrade` disabled until gateway configured) |
| `POST /api/admin/login`, `logout`, `GET /api/admin/stats`, `security-events`, `messages/:id/evidence` | `requireAdmin` | `authRateLimiter` + persistent `__admin__` lockout + opt-in TOTP | Paginated admin stats, security telemetry & evidence review |
| `POST /api/csp-report`, `GET /api/health`, `/robots.txt`, `/.well-known/security.txt` | Public | `cspReportRateLimiter` (`30/min`), `16 KB` cap | CSP telemetry, health probe, crawler rules & security contact |

</details>

Key architecture decisions are documented in [docs/decisions/](docs/decisions/README.md).

---

## Security & Privacy Summary

- **Browser & Transport Protection:** Helmet strict CSP (no `unsafe-inline` or `unsafe-eval` in `script-src`, `frame-ancestors 'none'`, `base-uri 'self'`, `form-action 'self'`), HSTS (`includeSubDomains`), `Permissions-Policy`, `Referrer-Policy`, `/api/*` `Cache-Control: no-store`, and strict origin allowlisting (blocking `Origin: null` and `file://`).
- **Authentication & Access Control:** Async `bcrypt` (cost 12) behind a concurrency semaphore, persistent per-account lockouts (`_login_attempts`), Google ID token audience/email verification, SHA-256 hashed 24h session tokens, and `requireAuth`/`requireAdmin` checks on protected routes.
- **Validation & Data Rules:** Strict `.strict()` Zod schemas, JSON nesting limit (`<= 10`), prototype-pollution and query-operator guards, SSRF URL filtering, PNG/JPEG/WebP magic-byte avatar validation, public/private Firestore collection split (`users` vs `_private`), and deny-by-default `firestore.rules`.
- **Honest Scope:** Messages are protected in transit (HTTPS) and at rest by the platform, **not** end-to-end encrypted (the Express server reads messages to enforce permissions, unread counts, and moderation evidence).

See [SECURITY.md](SECURITY.md) for responsible disclosure and [privacy-policy.html](privacy-policy.html) for user privacy commitments.

---

## Testing & Quality

| Command | Scope | Verified Result |
|---|---|---|
| `npm run check:sync` | Verifies all 10 synced web & Android files are byte-identical (SHA-256) | **10/10** synced |
| `npm test` | Runs all unit, security, app-flow, client-logic & adversarial suites + 240-req fuzzer | **284/284** tests across **51** suites passing |
| `npm run test:rules` | Firestore Security Rules tests against local Firestore Emulator (Java 17) | **21/21** passing |
| `npm run test:store` | Firestore store integration & concurrency race tests against Emulator | **14/14** passing |
| `npm run test:adversarial` | Runs `test/adversarial/*.test.js` directly | Included in `npm test` |

GitHub Actions ([.github/workflows/ci.yml](.github/workflows/ci.yml)) pins all external actions to 40-char commit SHAs, scans tracked files via `scripts/scan-secrets.js --all`, runs blocking `npm audit --omit=dev --audit-level=high` (`0` production advisories), executes `npm test`, `npm run test:rules`, `npm run test:store`, and verifies Web ↔ Android asset parity.

---

## Android App Build & Asset Sync

The Android wrapper (`app/`) loads byte-identical copies of the web assets from `app/src/main/assets/` via `WebViewAssetLoader` (`https://appassets.androidplatform.net`) inside [MainActivity.kt](app/src/main/java/com/example/habittracker/MainActivity.kt).

1. After editing web files (`index.html`, `login.html`, `css/`, `js/`, `sw.js`, `manifest.json`), sync and verify:
   ```bash
   npm run sync:android
   npm run check:sync
   ```
2. Build locally with Gradle (never commit `keystore.properties`, `*.jks`/`*.keystore`, or real `app/google-services.json`):
   ```bash
   ./gradlew assembleDebug
   ./gradlew assembleRelease
   ```
   *(Note: replace the placeholder `applicationId "com.example.habittracker"` in `app/build.gradle.kts` before Play Store publishing.)*

---

## Deployment (Render & Firebase)

> **Hosting Note:** HabbitTracker requires the Node.js/Express server for auth, sessions, SSE, AI Coach, and Cloud Firestore orchestration. Static-only hosts (Vercel static, Netlify static, GitHub Pages) cannot run the `/api/*` backend.

1. **Render Web Service:**
   - **Build Command:** `npm ci`
   - **Start Command:** `npm start`
   - **Health Check Path:** `/api/health`
   - **Required Production Env Vars:** `NODE_ENV=production`, `DB_STORAGE_MODE=firestore`, `CORS_ORIGIN`, `SESSION_SECRET`, `ADMIN_PASSWORD`, `PAYMENT_WEBHOOK_SECRET`, `MESSAGE_EVIDENCE_KEY`, `FIREBASE_PROJECT_ID`, `FIREBASE_SERVICE_ACCOUNT_KEY`, `GOOGLE_CLIENT_ID` (plus Firebase web SDK config for `/api/config` and optional `GEMINI_API_KEY`).
2. **Firebase Project Setup:**
   - Deploy rules and indexes: `npx firebase-tools deploy --only firestore:rules,firestore:indexes`
   - Enable Google Identity Services and/or Phone Auth in Firebase Authentication.
   - Configure Firestore **TTL policies** on `expiresAt` for `sessions`, `_webhook_events`, and `_message_evidence` (see [docs/hosting.md](docs/hosting.md) and [docs/security/manual-checklist.md](docs/security/manual-checklist.md)).
3. **Post-Deploy Smoke Test:**
   - `GET /api/health` returns `200 { "status": "ok" }`
   - `GET /login.html` loads cleanly with zero CSP console errors
   - `GET /.env` and `GET /server.js` return `404`

---

## Roadmap

Items below are **Planned** and derived from [FUTURE_WORK.md](FUTURE_WORK.md):
- **Planned:** Real payment gateway checkout integration (Stripe / SSLCommerz / bKash / Google Play IAP) to enable Pro upgrades (`/api/upgrade`).
- **Planned:** Firebase Cloud Messaging (FCM) remote push notifications for background reminders and social alerts.
- **Planned:** Transactional email delivery for `pendingEmail` verification and self-service password resets.

---

## Contributing, License & Contact

- **Contributing:** See [CONTRIBUTING.md](CONTRIBUTING.md) for branching, Conventional Commits, CSP rules, and PR verification requirements.
- **License:** Not yet specified *(no `LICENSE` file is currently present in the repository)*.
- **Security Contact:** `<SECURITY_CONTACT_EMAIL>` (see [SECURITY.md](SECURITY.md)).
