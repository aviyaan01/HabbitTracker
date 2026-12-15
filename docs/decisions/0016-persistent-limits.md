# ADR 0016: Persistent AI Quotas, Webhook Idempotency, and Per-Account Login Throttling

- **Status:** Accepted
- **Date:** 2026-12-15

## Context
Previously, `aiCoachUsageRecords`, `processedWebhookEvents`, `rateLimitBuckets`, and `activeAdminSessions` were all stored exclusively in in-process JavaScript `Map`/`Set` structures in `server.js`.
1. Restarting the Render service wiped AI daily/monthly/global billing caps (`aiCoachUsageRecords`) and payment webhook deduplication IDs (`processedWebhookEvents`), allowing billing caps to reset or duplicate webhook deliveries to re-apply entitlements.
2. `POST /api/auth/login` relied solely on an in-memory per-IP rate limiter (`authRateLimiter`, 10 req/min), leaving accounts vulnerable to distributed/rotating-IP brute-force attacks and lacking timing equalization between unknown usernames and wrong passwords.
3. `.env.example` documented `ADMIN_SESSION_EXPIRY_HOURS=8` while `server.js` defaulted to `4` hours.

## Decision
For our confirmed **single-instance** deployment model (Render):
1. **Persist AI usage counters (`_usage`)**: Store `user:daily:<username>:<YYYY-MM-DD>`, `user:monthly:<username>:<YYYY-MM>`, and `global:monthly:<YYYY-MM>` in Firestore collection `_usage` using atomic `FieldValue.increment(1)` (and in `db.json`'s `usage` map for local dev).
2. **Persist webhook idempotency IDs (`_webhook_events`)**: Store SHA-256-keyed webhook event records in Firestore collection `_webhook_events` (and `db.json`'s `webhookEvents` map) with a 30-day `expiresAt` timestamp suitable for Firestore TTL cleanup.
3. **Add persistent per-account login throttling (`_login_attempts`) & timing equalization**:
   - Track per-username failed login counts inside a 15-minute sliding window in Firestore `_login_attempts` (transactional) and `db.json`.
   - After 5 failed attempts (`LOGIN_LOCKOUT_THRESHOLD`), enforce exponential backoff (`30s * 2^(failures - 5)`, capped at 30 minutes) returning HTTP `429` with `ACCOUNT_TEMPORARILY_LOCKED` and `Retry-After`.
   - Clear failure counters on successful login.
   - Return identical HTTP `401` (`"Incorrect username or password!"`) for unknown users and wrong passwords, and execute a dummy `bcrypt.compareSync` against a precomputed hash on unknown-user lookups to equalize response timing.
4. **Keep per-IP rate limiting and admin sessions in memory**:
   - `rateLimitBuckets` remains in-memory for cheap, zero-DB-cost per-IP abuse protection.
   - `activeAdminSessions` remains in-memory (admins re-authenticate after a restart), with default expiry standardized to **4 hours** in both `server.js` and `.env.example`.
   - Documented in `docs/architecture.md` that horizontal scaling to multiple instances would require migrating per-IP rate limits and admin sessions to a shared store (Redis/Firestore).

## Consequences
- AI billing quotas, webhook idempotency, and per-account brute-force lockouts survive process restarts.
- Unknown usernames cannot be enumerated via response text or bcrypt timing discrepancy.
- Firestore TTL policies should be enabled on `_webhook_events.expiresAt` (and `sessions.expiresAt`) in production to automatically reclaim expired documents.
