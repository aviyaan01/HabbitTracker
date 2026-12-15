# HabitTracker Hosting Architecture & Capacity Analysis

## 1. Current Infrastructure Overview

| Layer | Service / Provider | Tier / Configuration | Region |
|---|---|---|---|
| **Backend API** | [Render](https://render.com) Web Service (`habbittracker-1.onrender.com`) | Free Instance (0.1 CPU, 512 MB RAM) | Oregon, US-West |
| **Database** | Google Cloud Firestore | Spark Tier (Free Default DB: `(default)`) | `us-central1` |
| **Authentication** | Username/password (bcrypt) + Firebase phone auth | Spark Free Tier | Global |
| **AI Habit Coach** | Google AI Studio (Gemini 2.5 Flash API) | Free Tier (Rate-limited, 15 RPM) | Global |
| **Android Client** | Kotlin Native WebView APK | Side-loaded (debug/release APK) | Client Device |
| **Web PWA** | Static Web Assets on Backend / Netlify / Vercel | Free Tier | Edge CDN |

---

## 2. Health Checks & Process Lifecycle

### 2.1 Render Health Check Endpoint
- **URL Path:** `/api/health` and `/health`
- **Method:** `GET` (unauthenticated)
- **Status Codes:**
  - `200 OK`: Server process running AND database probe succeeded (`database.healthy === true`).
  - `503 Service Unavailable`: Server running, but database connection timed out (>3s) or failed.
- **Probe Logic:** In Firestore mode, probes `/_private/__health_probe__` using the Firebase Admin SDK to ensure credentials, network, and quota are functional before traffic is routed.
- **Render Dashboard Configuration:** Set **Health Check Path** to `/api/health`.

### 2.2 Graceful Shutdown & Zero-Downtime Deploys
- **Signal Handling:** Listens for `SIGTERM` (emitted by Render on deploy/restart) and `SIGINT`.
- **Drain Behavior:** Stops accepting new connections (`server.close()`), finishes in-flight requests, flushes pending database state, and exits with code 0.
- **Timeout Safety:** Includes a 10-second hard fallback (`unref()` timer) to prevent hanging containers during deploys.

---

## 3. Environment & Single-Project Risk Assessment

### 3.1 Single Firebase Project (`habbittracker-13150`)
- **Current Risk Level:** **HIGH** if shared across testing/staging and production.
- **Analysis:**
  - Currently, development and automated CI use the offline Firebase Emulator (`FIRESTORE_EMULATOR_HOST=127.0.0.1:8080`) or local `db.json`, preventing accidental data deletion during unit tests.
  - However, there is only **one** live cloud Firebase project (`habbittracker-13150`). If a remote staging server or test script connects without the emulator, it directly reads and writes the production database.
  - A bug in a data migration script (`scripts/migrate-database.js`) or testing user deletions would directly delete production user accounts.
- **Recommendation:**
  - **Phase 1 (Immediate / Under 50 users):** Acceptable only while the app is side-loaded among internal testers, provided all developers and CI use the local emulator.
  - **Phase 2 (Before Public / Play Store Release):** Create a separate Google Cloud/Firebase project (`habbittracker-staging`). Separate project IDs isolate Auth user pools, security rules, indexes, and quota limits.

---

## 4. Cost Estimates: Current vs. 10x Scale

### 4.1 Current Scale (~50 Daily Active Users)
| Resource | Current Usage | Monthly Cost |
|---|---|---|
| Render Web Service | Free Tier (sleeps after 15m inactivity) | $0.00 |
| Cloud Firestore Reads | ~2,500 reads/day (< 50,000 free quota) | $0.00 |
| Cloud Firestore Writes | ~500 writes/day (< 20,000 free quota) | $0.00 |
| Cloud Firestore Storage | ~15 MB (< 1 GB free quota) | $0.00 |
| Firebase Authentication | Free tier (Google OAuth & identity tokens) | $0.00 |
| Gemini AI Coach | < 100 requests/day | $0.00 |
| **Total Current Cost** | | **$0.00 / month** |

### 4.2 10x Scale (~500 Daily Active Users)
| Resource | Estimated Usage | Monthly Cost |
|---|---|---|
| Render Web Service (Starter) | Must upgrade to **Starter ($7/mo)** to prevent spin-down delays | $7.00 |
| Cloud Firestore Reads | ~25,000–40,000 reads/day (within 50,000/day free tier) | $0.00 |
| Cloud Firestore Writes | ~5,000–8,000 writes/day (within 20,000/day free tier) | $0.00 |
| Cloud Firestore Storage | ~150 MB (within 1 GB free tier) | $0.00 |
| Firebase Authentication | Free | $0.00 |
| Gemini AI Coach | ~1,000 calls/day (requires Paid API tier if > 15 RPM burst) | ~$1.00–$3.00 |
| **Total 10x Cost** | | **~$7.00 – $10.00 / month** |

---

## 5. What Breaks First at 10x Scale?

Ranked by likelihood of failure:

### 1. Render Free-Tier Spin-Down Delay (P0 - Immediate User Impact)
- **Problem:** Render's free tier spins down the container after 15 minutes of inactivity. When a user opens the app or widget, the cold start takes **30–50 seconds**. During cold start, mobile requests time out, causing the Android app or PWA to display offline/error banners.
- **Fix:** Upgrade Render instance from **Free** to **Starter ($7/month)** for an always-on process.

### 2. In-Memory Session & Rate Limiting Concurrency (P1)
- **Problem:** When Render scales to multiple instances or restarts, `sessions` in memory cache and the in-memory `rateLimiter` maps are not shared across processes. A user routed to instance B could experience unexpected 401s if sessions aren't read from Firestore every time.
- **Fix:** Ensure `DatabaseAdapter` session lookups read from Firestore (`sessions` collection) with caching, and move rate limiting to Redis if multi-instance clustering is enabled.

### 3. Firestore Daily Read Quota (P2)
- **Problem:** The Firestore Spark plan provides **50,000 free document reads/day**. Unbounded list queries (e.g. querying leaderboard or friends list repeatedly on every tab switch without client caching) can exhaust 50,000 reads with just 100 active users making 500 queries each.
- **Fix:**
  - Client-side cache headers (`ETag`, `Cache-Control`) for `/api/leaderboard`.
  - Upgrade Firebase plan to **Blaze (Pay-as-you-go)** so quota overages cost pennies ($0.06 per 100,000 reads) rather than hard-failing with `RESOURCE_EXHAUSTED`.

### 4. Gemini AI Coach Rate Limit (P3)
- **Problem:** Free-tier Gemini API keys have a strict **15 requests-per-minute (RPM)** limit. If 20 users ask the AI coach simultaneously, requests fail with HTTP 429.
- **Fix:** Add a client-side cooldown on the AI coach button (already present) and switch to a pay-as-you-go Gemini key with auto-billing.

---

## Firestore Session Hygiene (TTL Policy + Scheduled Purge)

To prevent unbounded growth of the `sessions` collection in Cloud Firestore:

1. **Enable Native Firestore TTL Policy (Recommended)**:
   - In Google Cloud Console -> **Firestore -> Time-to-live (TTL)**, create a TTL policy on collection group `sessions` targeting a Firestore `Timestamp` field (e.g., `expiresAt` once migrated from ISO strings to native `Timestamp` values, or a companion `expireAt` Timestamp field).
   - Firestore automatically deletes expired session documents asynchronously within 24 hours with zero application compute cost.
2. **Scheduled Purge Job Fallback (Active Today)**:
   - `npm run purge:deleted` (`scripts/purge-deleted-accounts.js`) now cleans up both expired soft-deleted accounts AND expired/invalid session documents (including any malformed session lacking a valid `expiresAt`).
   - Run `npm run purge:deleted -- --dry-run` to preview counts before scheduling it daily (e.g. via Render Cron Job or GitHub Actions).
