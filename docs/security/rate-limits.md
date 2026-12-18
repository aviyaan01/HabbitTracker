# Rate Limits, Quotas & DoS Protection Matrix

Last verified: Step 10 (`security/hardening-sweep`)

## 1. Per-Endpoint Rate Limiters (`server.js`)

| Scope | Endpoint(s) | Limit | Key | Notes |
|---|---|---|---|---|
| Auth & Registration | `/api/auth/register`, `/api/auth/login`, `/api/auth/google`, `/api/auth/sync-offline-account`, `/api/user/restore` | `10 / min` (`5 / min` when `TEST_AUTH_RATE_LIMIT=true`) | `auth:<clientIp>` | Uses `app.set('trust proxy', 1)` so proxy-appended right hop determines client IP (leftmost spoofed `X-Forwarded-For` ignored) |
| Per-Account Login Lockout | `/api/auth/login` | Threshold `5` failed logins / `15 min` -> exponential backoff (`30s` doubling up to `30 min`) | DB `_login_attempts/{username}` | Persists across restarts (`src/database.js`) |
| Nudge Flood | `/api/friends/nudge`, `/api/nudge` | `15 / min` | `nudge:<username>` | Also checks confirmed friendship |
| User Search | `/api/users/search` | `30 / min` | `search:<username>` | Exact username/verified-email lookup only |
| Friend Actions | `/api/friends/*` | `20 / min` | `friend:<username>` | Prevents friend-request spam |
| Coupon Redemption | `/api/payments/redeem-coupon` | `25 / min` | `coupon:<username>` | Combined with atomic DB single-use claim |
| Chat Messages (Send) | `POST /api/messages` | `40 / min` | `msg:<username>` | Enforces 4,000-char + schema bounds |
| Chat Mutations | `PATCH/DELETE/react/report /api/messages/*` | `40 / min` per user, `20 / min` per conversation | `msgmut_u`, `msgmut_c` | Optimistic concurrency (`409` on race) |
| AI Coach Burst | `POST /api/ai/coach` | `5 / min` | `ai-burst:<username>` | Front-line burst protection |

## 2. Persistent Billing Quotas (`_usage` collection / local fallback)

- `AI_COACH_DAILY_LIMIT` (default `20 / user / day`)
- `AI_COACH_MONTHLY_LIMIT` (default `100 / user / month`)
- `AI_COACH_GLOBAL_MONTHLY_CAP` (default `1000 / month` platform-wide)
- `AI_ENABLED` (default `true`; `false` disables `/api/ai/coach` with `503 AI_DISABLED`)
- `REGISTRATION_ENABLED` (default `true`; `false` pauses new registrations with `503 REGISTRATION_DISABLED` without disrupting existing logins)

## 3. SSE Stream Caps (`/api/messages/events`)

- `SSE_MAX_PER_USER` = `5` concurrent connections per account (`429 SSE_LIMIT_EXCEEDED`, `Retry-After: 15`)
- `SSE_MAX_PER_IP` = `15` concurrent connections per IP (`429 SSE_LIMIT_EXCEEDED`, `Retry-After: 15`)
- `SSE_MAX_GLOBAL` = `500` total streams (`429 SSE_LIMIT_EXCEEDED`, `Retry-After: 30`)
- `SSE_MAX_LIFETIME_MS` = `1800000` (30 min max connection lifetime, emits `event: reconnect` and tears down sockets + timers)
- Sends `X-Accel-Buffering: no`, `Cache-Control: no-cache, no-transform`, and `25s` keepalive frames (`.unref()`).

## 4. Slowloris, Bcrypt CPU & Memory Bounds

- **HTTP Timeouts (`configureServerTimeouts`)**: `headersTimeout = 15s`, `requestTimeout = 30s`, `keepAliveTimeout = 60s` (`HTTP_HEADERS_TIMEOUT_MS`, `HTTP_REQUEST_TIMEOUT_MS`, `HTTP_KEEPALIVE_TIMEOUT_MS`).
- **Bcrypt Concurrency Semaphore (`runWithBcryptSemaphore`)**: caps concurrent `bcrypt` hash/compare workers (`MAX_CONCURRENT_BCRYPT=8`) and queue depth (`MAX_QUEUED_BCRYPT=64`), returning fast `503 AUTH_BUSY` (`Retry-After: 5`) under credential-stuffing/DoS storms rather than exhausting the libuv threadpool.
- **Payloads**: Global `express.json({ limit: '2mb' })`, max JSON nesting `MAX_JSON_DEPTH = 10` (`400 JSON_TOO_DEEP`), `/api/backup` hard serialized guard at `900 KB` (`413`).
- **Pagination**: Admin listing uses cursor pagination (`limit`/`startAfter`); `/api/messages` and `/api/users/search` enforce bounded limits.
