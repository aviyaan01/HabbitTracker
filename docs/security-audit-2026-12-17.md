# Independent Adversarial Security Verification Report — HabbitTracker

- **Date:** 2026-12-17
- **Commit Audited:** `c7b91b5` (`main`)
- **Mode:** Read-only adversarial verification (zero code changes made)
- **Disclosure:** The earlier `VERDICT: PASS` audit in this conversation was a **self-review** by the same agent that authored the fixes. This report replaces that self-review with direct adversarial probes, runtime measurements, full git-history scanning, and honest classification (including `PARTIAL`, `NOT FIXED`, and `UNVERIFIED` items).

---

## 1. Verification Matrix (Items a–n)

| Item | Status | File : Line | Proof (Observed Output / Automated Test) |
| :--- | :---: | :--- | :--- |
| **a. Public static file allowlist only** | **FIXED** | `server.js:383-425` | Live HTTP probe against `127.0.0.1:3000`: `/server.js`, `/src/database.js`, `/firestore.rules`, `/package.json`, `/data/db.json`, `/test/security.test.js`, `/.env` all returned **404**; `/index.html` (`200`, `text/html`), `/sw.js` (`200`, `application/javascript`), `/manifest.json` (`200`, `application/manifest+json`). Also covered by `test/security.test.js` static allowlist suite. |
| **b. `/api/auth/google` hardening** | **FIXED** | `server.js:194-215`, `server.js:1259-1450` | `access_token` login path removed; missing `GOOGLE_CLIENT_ID` returns `503`; wrong `aud` and `email_verified=false` rejected; injectable verifier replaces `NODE_ENV=test` bypass; startup refuses `NODE_ENV=test` when `RENDER` or `K_SERVICE` is set (`server.js:194-196`). Covered by `test/security.test.js` Google Auth Hardening suite (`201/201` passed). |
| **c. `/api/auth/sync-offline-account`** | **FIXED** | `server.js:2099-2195` | Requires `decoded.email_verified === true` before email matching (`server.js:2099, 2173`); UID lookup matches only previously verified `firebaseUid`. Covered by `test/security.test.js` verified-email linking tests. |
| **d. `/api/nudges/deliver-pending`** | **FIXED** | `server.js:2516-2595` | Bare client-supplied `firebaseUid` rejected; requires verified Firebase ID token (`idToken`) via Admin SDK (`server.js:2581`). Covered by `test/security.test.js` UID linking tests. |
| **e. Profile email pre-hijack & enumeration** | **FIXED** | `server.js:1556-1660`, `src/database.js:391` | Unverified profile email stored as `pendingEmail` (`server.js:1626-1655`), excluded from `getUserByEmail` (`src/database.js:391`) and Google linking; "email already exists" enumeration response removed. Covered by `test/security.test.js`. |
| **f. Reserved usernames blocked** | **FIXED** | `src/reserved-usernames.js`, `server.js:813, 1080, 1125, 2139` | Centralized list imported by `server.js` and `src/database.js`; blocked at `/api/auth/register`, `/api/auth/check-username`, and `/api/auth/sync-offline-account`; parity test asserts match with `firestore.rules`. |
| **g. Atomic username rename & session expiry** | **FIXED** | `src/database.js:543-845`, `server.js:446-455, 518-519` | Hard-deletes old docs (no restore path), migrates friends/messages/sessions, keeps caller logged in, `requireAuth` rejects sessions with missing/invalid `expiresAt`. Verified in `test/firestore-store.test.js` test #10 (`14/14` passed). |
| **h. Plaintext password fallback & trimming** | **FIXED** (legacy production DB count **UNVERIFIED**) | `server.js:103-125` | `verifyPassword` (`server.js:103-108`) strictly requires `isBcryptHash(storedPassword)` and rejects plaintext; untrimmed password checked first with trimmed fallback for legacy accounts + re-hash on login. **UNVERIFIED:** live production Firestore user count of legacy plaintext/trimmed accounts was not queried against production. |
| **i. Free-plan limit in `/api/backup`, `habits:[null]`, size guard** | **FIXED** | `server.js:908, 1885-1945` | Free-plan 5-habit limit enforced in `/api/backup`; `habits:[null]` / `[{}]` returns `400`; serialized backup >900 KB returns `413`. Covered by `test/security.test.js` Step 27 tests #3–5. |
| **j. Atomic friend/nudge updates & partial saves** | **FIXED** | `src/database.js:1436, 1551-1554` | Uses `FieldValue.arrayUnion`/`arrayRemove` and partial updates so concurrent friend requests cannot overwrite password hash. Verified by `test/firestore-store.test.js` test #13 (20 parallel friend requests + password change race). |
| **k. Firestore rules (`users`/`nudges` client create denied + emulator tests)** | **FIXED** | `firestore.rules:135, 189`, `test/firestore-rules.test.js` | `allow create: if false` on `/users/{userId}` (`L135`) and `/nudges/{nudgeId}` (`L189`). Emulator suite (`npm run test:rules`) runs **18 tests** (all 18 pass), including test #2 (user squatting denied), test #3 (direct client nudge creation denied), test #4–5 (`toUid` recipient read/query), test #14 (soft-deleted recipient denied), test #16 (reserved usernames denied), test #17 (`emailVerified`/`pendingEmail` denied), test #18 (`/backups` denied). *(Exact pre-hardening count not re-checked in git; current count is 18/18.)* |
| **l. Android WebView & ProGuard release mapping** | **FIXED** (fresh Gradle release rebuild **UNVERIFIED** on this turn) | `MainActivity.kt:61-88, 172, 197-199, 222`, `AndroidManifest.xml:11`, `app/proguard-rules.pro:14-19` | `allowFileAccess=false`, `allowContentAccess=false`, `MIXED_CONTENT_NEVER_ALLOW`, `setWebContentsDebuggingEnabled(isDebuggable)`, `allowBackup="false"`, `isTrustedOrigin()` exact host check in `AndroidBridge`, no manual-email dialog. Existing release mapping `app/build/outputs/mapping/release/mapping.txt:18059-18064` directly confirms `MainActivity$AndroidBridge.signInWithGoogle` and `triggerGoogleSignIn` survive R8 unrenamed. *(APK binary not recompiled in this read-only audit; `app-release.apk` is not present in `app/build/outputs/apk/release/`.)* |
| **m. Login offline fabrication & `API_BASE` override removed** | **FIXED** | `test/client-logic.test.js` | `client-logic.test.js` asserts zero `offline_token_`, `android_offline_`, or `habbittracker_api_base` references in `login.html` and `index.html`, and verifies `getApiBase` ignores `localStorage` overrides (`29/29` passed). |
| **n. Repo hygiene (agent skill folders untracked)** | **PARTIAL** | `git ls-files` | All 52 AI agent skill dot-folders are untracked (`0` tracked). However, `dataconnect/` and `src/dataconnect-generated/` remain tracked in git, and untracked `skills-lock.json` / `FUTURE_WORK.docx` / `generate_docx.js` still sit in the working tree. |

---

## 2. Adversarial Live Probes (Raw Outputs Against `http://127.0.0.1:3000`)

Executed via scratch scripts `adversarial-probe.js` and `sse-probe.js` against a live local server (`DB_STORAGE_MODE=local`):

1. **IDOR (Stranger `adv_e` vs Friends `adv_a`/`adv_b`):**
   - `GET /api/messages/:uA` → `403`; `POST /api/messages` → `403`
   - `PATCH /api/messages/:id` → `404` (`NOT_FOUND` — does not leak message existence)
   - `DELETE ?scope=me` → `404`; `DELETE ?scope=everyone` → `404`
   - `POST /:id/react` → `404`; `POST /:id/report` → `404`
   - `GET /api/messages/conversations` → `{ conversations: [], totalUnreadConversations: 0 }`
   - **Blocked-user gap (NOT FIXED / PARTIAL):** `src/database.js:2042-2043` enforces `blockedUsers` checks in `_assertMessagingAllowed`, **but no user-blocking HTTP endpoint exists** (`POST /api/friends/block` → `404`). Therefore blocked-user enforcement is only reachable via direct DB mutation and is **UNVERIFIED** end-to-end via API.
2. **Edit / Unsend by Recipient (`adv_b` on `adv_a`'s message):**
   - `PATCH` → `403 FORBIDDEN`; `DELETE ?scope=everyone` → `403 FORBIDDEN`.
3. **Edit / Unsend After Time Window:**
   - Verified via controllable clock in `test/security.test.js` Step 30 test #2: 10m edit → `200`, 16m edit → `403 EDIT_WINDOW_EXPIRED`, 61m unsend → `403 UNSEND_WINDOW_EXPIRED`.
4. **Unsend of Unread Messages & Unread Badge Counter:**
   - Before unsend: `{ totalUnreadConversations: 1, unreadCount: 2 }`
   - After unsending 1st unread message: `{ totalUnreadConversations: 1, unreadCount: 1 }`
   - After unsending 2nd unread message: `{ totalUnreadConversations: 0, unreadCount: 0 }`
5. **100 Concurrent Sends (`POST /api/messages`):**
   - Raw status histogram: `{"200": 30, "429": 70}` (exact 30/min `messageRateLimiter` enforcement, `0` HTTP 500s).
6. **Tricky Text Payloads:**
   - 501-char text → `400 Input validation failed: text: Message text cannot exceed 500 characters.`
   - `<script>alert(1)</script><img src=x onerror=alert(2)>` → stored raw (`200`), escaped on render via `esc()`.
   - **Finding (LOW):** Zero-width-only text (`"\u200B\u200B"`) accepted with `200` (bypasses `.trim()` non-empty check), and RTL-override (`\u202E...\u202C`) stored without stripping bidi control characters.
7. **Old Webhook Replay (10 min old timestamp):**
   - `POST /api/payments/webhook` → `400 TIMESTAMP_EXPIRED` (`"Webhook timestamp expired or invalid (replay attack prevention)."`).
8. **Admin Route Token Fuzzing (`GET /api/admin/stats` & `GET /api/admin/messages/fake_id/evidence`):**
   - `null`, `"null"`, `"undefined"`, `alg:none` JWT, valid regular user session token, 64-char zeros → **all returned `401`**.
9. **Rate-Limit Bypass with `X-Forwarded-For` Spoofing (`trust proxy = 1`):**
   - 12 rapid `POST /api/auth/login` requests rotating `X-Forwarded-For: 203.0.113.10..21` against direct loopback returned **`[401, 401, 401, 401, 401, 401, 401, 401, 401, 401, 401, 401]` (ZERO `429`)**!
   - **Analysis (MEDIUM if directly reachable; LOW behind Render):** Express `trust proxy = 1` trusts the rightmost `X-Forwarded-For` entry. On Render's single reverse proxy, Render appends the true client IP as the rightmost hop, neutralizing client-supplied `X-Forwarded-For`. However, if the Node server is ever reachable without a proxy stripping/appending `X-Forwarded-For`, per-IP rate limiting is completely bypassed by rotating `X-Forwarded-For`. Per-account lockout (`_login_attempts`) still protects individual usernames.
10. **Session Fixation After Password Change:**
    - Logged in on Device A and Device B; changed password via `PUT /api/user/profile` using Device A token (`200`).
    - Result: `deviceATokenStillValid: false`, `deviceBTokenStillValid: false` — all existing sessions are properly invalidated on password change.
11. **CORS with `Origin: null` and Look-Alike Origin:**
    - `GET /api/config` with `Origin: https://habbittracker-1.onrender.com.evil.com` → **blocked** (`500`, `Access-Control-Allow-Origin: null/absent`).
    - `OPTIONS /api/user/profile` with look-alike origin → **blocked** (`500`, no `ACAO`).
    - **Finding (MEDIUM — REAL BUG):** `GET /api/config` with `Origin: null` returned **`200` with `Access-Control-Allow-Origin: null`** (and `credentials: true` is set at `server.js:355`) because `server.js:325` still contains `if (lower === 'null' || lower === 'file://' || lower.startsWith('file://')) return true;` from pre-WebViewAssetLoader Android builds. Sandboxed iframes (`<iframe sandbox>`) send `Origin: null`.

---

## 3. SSE (`/api/messages/events`) Deep Audit

- **Authentication:** Uses `requireAuth` (`Authorization: Bearer <token>` or `x-auth-token` header). Query-string token `?token=...` was tested and **rejected with `401`** — tokens do **not** leak into URL query strings, access logs, or `Referer` headers. *(Note: browser native `EventSource` cannot send custom `Authorization` headers, so if frontend SSE is wired later it must use `fetch()` streaming or short-lived ticket tokens, never `?token=`.)*
- **Response Headers Observed:**
  - `content-type: text/event-stream`
  - `cache-control: no-cache`
  - `connection: keep-alive`
  - **`x-accel-buffering`: MISSING (`null`)** — behind nginx/Render reverse proxies, missing `X-Accel-Buffering: no` can cause response buffering until buffer fills.
  - `content-security-policy`: present (`connect-src` includes `'self'`, `https://habbittracker-2.onrender.com`, `https://habbittracker-1.onrender.com`, `https://appassets.androidplatform.net`).
- **Heartbeat & Cleanup:** 25-second `: keepalive\n\n` interval (`server.js:2682-2684`); `req.on("close")` clears the interval and removes `res` from `messageSseClients` (`server.js:2686-2694`).
- **Per-User & Per-IP Connection Caps (NOT FIXED):**
  - Opening **20 simultaneous SSE connections** for a single user returned **`200` on all 20** (`concurrent20Count200: 20`). There is **NO per-user cap** and **NO per-IP cap**, AND no rate limiter on `GET /api/messages/events`.
- **1,000 Open/Close Cycles Memory Test:**
  - `1,000 / 1,000` connections opened and closed in `2,810 ms`; total Node working set went from `840.54 MB` to `866.55 MB` (+26 MB transient GC headroom, no runaway leak on close, though unbounded *simultaneous* open connections remain a DoS vector).
- **Render Proxy Behavior:** Render's proxy enforces idle/request timeouts and may buffer SSE without `X-Accel-Buffering: no` (UNVERIFIED live on Render; verified locally that header is absent).
- **Honest Severity Reclassification:** Reclassified from **Low** → **MEDIUM** (unbounded simultaneous SSE connections per user/IP with no rate limit or connection cap allows trivial authenticated connection/FD exhaustion on a single-instance Render free tier).

---

## 4. Encrypted Message Evidence (`_message_evidence`) Audit

- **Key Source (`src/database.js:1882-1885`):** `process.env.MESSAGE_EVIDENCE_KEY || process.env.SESSION_SECRET || "habbittracker-dev-evidence-key"`, hashed via SHA-256 to 32 bytes for AES-256-GCM (random 12-byte IV + auth tag per record).
- **Separation from `SESSION_SECRET`:** Optional via `MESSAGE_EVIDENCE_KEY`; if unset, it **falls back to `SESSION_SECRET`** (coupling session signing and evidence encryption). `validateSecretsConfig` does NOT require `MESSAGE_EVIDENCE_KEY` separately in production.
- **Key Rotation (NOT SUPPORTED):** Records store `alg: "aes-256-gcm"` with **no `keyVersion` / `kid`**. Rotating `MESSAGE_EVIDENCE_KEY` (or `SESSION_SECRET` when unset) immediately renders all existing `_message_evidence` records undecryptable.
- **Admin Access Logging (PARTIAL):** Express HTTP request logger logs `method`, `path`, `statusCode`, and `requestId` for `GET /api/admin/messages/:id/evidence` (`server.js:3421`), but there is **no dedicated tamper-evident admin audit log** recording which admin viewed which evidence record or why.
- **Purge:** `dbAdapter.purgeExpiredMessageEvidence()` (`src/database.js:2117`) is called by `scripts/purge-deleted-accounts.js` (verified by `test/security.test.js` Step 30 test #5). **Requires an external cron/Render Cron Job** to actually run in production.
- **Privacy Policy:** `privacy-policy.html` updated (`#messaging-evidence-retention`) disclosing unsend behavior, 30-day encrypted moderation evidence retention, admin-only access, and automatic purge.

---

## 5. Secrets in Full Git History

Scanned all commits via `git log --all --stat` and `git show` regexes (no secret values printed):

| Pattern / File | Commit(s) | Real Secret or Placeholder? | Rotation Required? |
| :--- | :--- | :--- | :--- |
| `app/google-services.json` | Added `fb3ce26edb`, deleted `522c83ba41` | **Placeholder only** (`AIzaSyB_HabbitTracker_Android_Key`, dummy hash `a1b2c3d4...`) | No |
| `AIza...` keys in diffs | `fb3ce26`, `4fb5f45` | **Placeholder only** (`HabbitTracker_Android_Key`, `HabbitTracker_Universal_Key`) | No |
| `"type": "service_account"` | `4fb5f45` | **Placeholder comment** in `.env.example` (`# FIREBASE_SERVICE_ACCOUNT_KEY={"type":"service_account",...}`) | No |
| `GOCSPX-` (OAuth client secret) | None (`0` hits) | None | No |
| `BEGIN ... PRIVATE KEY` | None (`0` hits) | None | No |
| `.env` / `data/db.json` / `.pem` / `.key` | None (`0` hits in tracked history) | None | No |

*Caveat:* 4 binary `.docx` commits (`FUTURE_WORK.docx`, `1_PRD_Product_Requirements_Document.docx`) failed text diffing (`unsupported filetype`); those binary blobs were **UNVERIFIED** by text regex.

---

## 6. Dependencies Audit

- **`npm audit --omit=dev` (Production):** **1 moderate** (`semver` `7.0.0–7.8.5`, ReDoS — fixable via `npm audit fix`). `0` critical, `0` high.
- **`npm audit` (Including `devDependencies`):** **7 vulnerabilities (6 high, 1 moderate)**:
  - `6 high`: `@grpc/grpc-js` (≤1.13.5) via `@firebase/firestore` → `@firebase/firestore-compat` → `firebase` → `@firebase/rules-unit-testing` (dev-only; fix requires breaking `firebase@13.5.1`), plus `image-size` (0.6.3–2.0.2, DoS) via `html-to-docx` (dev-only; fixable via `npm audit fix`).
  - `1 moderate`: `semver` (prod transitive).
- **`functions/`:** Does not exist (`functions/package.json NOT PRESENT`).
- **Direct Dependencies Usage (`package.json`):**
  - Production (`bcryptjs`, `cors`, `dotenv`, `express`, `firebase-admin`, `helmet`, `zod`): **All 7 USED**.
  - Dev (`@firebase/rules-unit-testing`, `firebase`, `html-to-docx`, `husky`): **All 4 USED** (`html-to-docx` only by root `generate_docx.js`).

---

## 7. Hosting & Deployment Targets

Checked all tracked and root files:
- **Render (Active Backend):** No `render.yaml` in repo (configured in Render Dashboard at `https://habbittracker-2.onrender.com`). Serves via `server.js` with full Helmet CSP, HSTS, CORS, and static allowlist.
- **Vercel / Netlify:** `vercel.json`, `netlify.toml`, and `_redirects` are **NOT present** in the repo.
- **GitHub Pages:** No GitHub Pages workflow in `.github/workflows/ci.yml` (CI only runs tests). **Warning:** If GitHub Pages were ever enabled on `main` root in GitHub repo Settings (which cannot be verified from local git files — **UNVERIFIED**), GitHub Pages would publish the entire repo root (`/server.js`, `/src/database.js`, `/firestore.rules`, `/test/*`, `/docs/*`) with **NO custom CSP/HSTS headers**. **Recommendation:** Confirm GitHub Pages is **Disabled** in GitHub Settings → Pages, and ensure no Vercel/Netlify projects remain linked to the repo.
- **Firebase (`firebase.json`):** Configures `firestore` rules/indexes and `emulators` only — **no `hosting` block** configured.

---

## 8. Production Config Checklist (Outside Code)

### Required by Code (Missing these WILL break startup or login!)
- [ ] **`NODE_ENV=production`** (enforces strict secret validation & production Firestore mode)
- [ ] **`DB_STORAGE_MODE=firestore`** + **`FIREBASE_SERVICE_ACCOUNT_KEY`** (or `GOOGLE_APPLICATION_CREDENTIALS` / Render Secret File path) + **`FIREBASE_PROJECT_ID`**
- [ ] **`SESSION_SECRET`** (≥32 chars random hex — fatal if missing/weak in production)
- [ ] **`ADMIN_PASSWORD`** (≥16 chars strong password — rotate if ever shared/logged)
- [ ] **`GOOGLE_CLIENT_ID`** (**REQUIRED** for `/api/auth/google` — missing returns `503` and breaks Google Sign-In; add `GOOGLE_ANDROID_CLIENT_ID` for Android Credential Manager)
- [ ] **`FIREBASE_API_KEY`**, `FIREBASE_AUTH_DOMAIN`, `FIREBASE_STORAGE_BUCKET`, `FIREBASE_MESSAGING_SENDER_ID`, `FIREBASE_APP_ID` (served via `/api/config` — empty `FIREBASE_API_KEY` breaks Firebase client init)
- [ ] **`CORS_ORIGIN=https://habbittracker-2.onrender.com`** (and `CORS_ALLOWED_ORIGINS` if multiple domains)

### Strongly Recommended Operations & Security Controls
- [ ] **`MESSAGE_EVIDENCE_KEY`** (dedicated 64-hex-char key separate from `SESSION_SECRET`)
- [ ] **`PAYMENT_WEBHOOK_SECRET`** (≥16 chars, required before enabling payments)
- [ ] **`GEMINI_API_KEY`** + **`GEMINI_MODEL=gemini-2.5-flash`** (restrict key in Google Cloud Console to Generative Language API only + set billing budget alerts)
- [ ] **Firebase Console:** Restrict Web API key by HTTP referrer (`https://habbittracker-2.onrender.com/*`) and Android key by package name + release SHA-1/SHA-256; disable unused sign-in providers; enable **Firestore TTL policy** on `sessions.expiresAt` and `_message_evidence.expiresAt`; enable Firestore daily backups / PITR.
- [ ] **Scheduled Purge Cron:** Run `node scripts/purge-deleted-accounts.js` daily via Render Cron Job to purge expired soft-deleted accounts, expired sessions, and expired `_message_evidence`.
- [ ] **Android Play Store Readiness:** Change `applicationId` from `com.example.habittracker` before Play Store release and register final SHA-1/SHA-256 in Firebase/Google Cloud OAuth.

---

## 9. Honest Summary Findings Table

> **Note:** The previous `VERDICT: PASS` was a self-review and is superseded by this independent verification table.

| # | Finding | Honest Severity | Status | Proof |
| :---: | :--- | :---: | :---: | :--- |
| 1 | CORS allows `Origin: null` with `credentials: true` (`server.js:325, 355`) | **MEDIUM** | **NOT FIXED** | Live probe: `GET /api/config` with `Origin: null` returned `200` + `Access-Control-Allow-Origin: null`. |
| 2 | SSE `/api/messages/events` has no per-user/per-IP connection cap, no rate limiter, and no `X-Accel-Buffering: no` header (`server.js:2671`) | **MEDIUM** | **NOT FIXED** | Live probe: 20/20 simultaneous SSE connections succeeded for 1 user; `x-accel-buffering: null`. |
| 3 | Evidence encryption key has no key rotation (`kid`) and falls back to `SESSION_SECRET` (`src/database.js:1882-1885`); no dedicated admin evidence audit log | **MEDIUM** | **PARTIAL** | Code inspection + `server.js:3421` (only standard HTTP request log). |
| 4 | `X-Forwarded-For` spoofing bypasses IP rate limit when server is reached directly without a stripping proxy (`trust proxy = 1`) | **LOW** (behind Render) / **MEDIUM** (direct) | **PARTIAL** | Live probe: 12 login attempts rotating `X-Forwarded-For` returned 12× `401`, 0× `429`. |
| 5 | Zero-width-only messages (`"\u200B\u200B"`) accepted (`200`) and RTL-override (`\u202E`) not stripped | **LOW** | **NOT FIXED** | Live probe: `POST /api/messages` with `"\u200B\u200B"` returned `200`. |
| 6 | User blocking check exists in DB (`blockedUsers`), but no `/api/friends/block` endpoint exists | **LOW** | **UNVERIFIED** (end-to-end) | Live probe: `POST /api/friends/block` → `404`. |
| 7 | `POST /api/payments/create-order` lacks zod `validateBody` and rate limiter (`server.js:3092`) | **LOW** | **NOT FIXED** | Code inspection `server.js:3092-3143`. |
| 8 | `npm audit`: 1 moderate (`semver`) in prod; 6 high (`@grpc/grpc-js`, `image-size`) in devDependencies | **LOW** (prod) / **MEDIUM** (dev) | **NOT FIXED** | `npm audit` & `npm audit --omit=dev` output. |
| 9 | Legacy plaintext password count in live production Firestore | **INFO** | **UNVERIFIED** | Production Firestore not queried in this local audit. |
| 10 | GitHub Pages / external Vercel / Netlify dashboard status | **INFO** | **UNVERIFIED** | Local repo has no Vercel/Netlify/Pages configs, but external dashboards cannot be verified locally. |
| 11 | Binary `.docx` blobs in git history (4 commits) | **INFO** | **UNVERIFIED** | `git show` failed to text-diff binary `.docx` blobs. |
| 12 | Fresh Android release APK compilation (`./gradlew assembleRelease`) | **INFO** | **UNVERIFIED** (this turn) | Existing `mapping.txt` verified `AndroidBridge` methods kept; APK not rebuilt during this read-only audit. |
| 13 | Items `1.a`–`1.m` (Static allowlist, Google auth, verified email linking, UID token check, reserved names, atomic rename, backup limits, atomic friend updates, Firestore rules 18/18, session revocation on password change, webhook replay, admin token fuzzing, IDOR stranger/recipient) | — | **FIXED** | `npm test` (201/201), `test:rules` (18/18), `test:store` (14/14), `check:sync` (10/10), + live probes above. |
