# Security Risk Register

Status legend:
- `VERIFIED-EXISTING`: Existing control attacked & mutated to confirm real protection.
- `FIXED`: Vulnerability reproduced with red attack test -> fixed -> re-tested with 5+ bypass variations.
- `NEEDS-MANUAL`: Requires user action in external console (Firebase / Render / GitHub / GCP). Documented in `docs/security/manual-checklist.md`.
- `UNVERIFIED`: Not fully verified (must explain gap).
- `OPEN`: Baseline pending verification.

## Part A: Video Top-11 Risks (V1–V11)
| ID | Risk | Severity | Baseline Status | Proof / Test | Commit |
|---|---|---|---|---|---|
| V1 | Unprotected `/admin` page & admin APIs by URL guessing | High | VERIFIED-EXISTING / FIXED | `test/adversarial/step2-authz.test.js` (`requireAdmin` verified; added `X-Robots-Tag: noindex`, `no-store`) | Step 2 |
| V2 | IDOR (sequential/guessable IDs leaking other users' data) | Critical | FIXED | `test/adversarial/step2-authz.test.js` (closed `/api/friends/:username` existence oracle 404 vs 403 + verified all IDOR routes) | Step 2 |
| V3 | Price tampering (client modifies amount/plan in payment flow) | Critical | FIXED | `test/adversarial/step4-payments.test.js` (`CreateOrderInputSchema.strict()`, persisted `_orders`, integer minor-unit verification) | Step 4 |
| V4 | Coupon/promo abuse (unlimited/race redemptions) | High | FIXED | `test/adversarial/step4-payments.test.js` (transactional `_coupons` + 20x concurrency race + global/per-user limits + `docs/security/payments.md`) | Step 4 |
| V5 | Mass assignment (`role:admin`, `plan:pro`, `emailVerified:true`, `__proto__`) | Critical | FIXED | `test/adversarial/step3-mass-assignment.test.js` (`.strict()` on all Zod schemas, removed `.passthrough()`/`z.any()`, centralized `PROTECTED_USER_FIELDS`) | Step 3 |
| V6 | OTP / password brute force (missing rate limit / lockout) | High | FIXED | `test/adversarial/step5-auth.test.js` (persistent per-account lockout added to `/api/auth/login`, `/api/user/restore`, `/api/auth/sync-offline-account`) | Step 5 |
| V7 | AI prompt injection / system-prompt leak / token exfiltration | Medium | FIXED | Separated `systemInstruction`, `sanitizeAiModelOutput` (canary/secret/script leak fallback), outbound PII redaction & `AI_ENABLED` kill switch (`step9-ai.test.js`) | Step 9 |
| V8 | Stored XSS (`<script>alert('hacked')</script>`, SVG/img/attr payloads) | High | FIXED | `test/adversarial/step7-xss-csp.test.js` (real headless Chrome DOM+CSP verification across all tabs/chat/history, `esc()` on `renderHistory`/`renderDaily`/`renderAccountPage`, safe `importData()` sanitizer) | Step 7 |
| V9 | Unrestricted file upload (`shell.php`, SVG/polyglot, magic-byte bypass) | High | FIXED | `src/media-guard.js` (PNG/JPEG/WebP magic-byte + <=2048x2048 dim + polyglot checks), `docs/security/uploads-design.md`, `test/adversarial/step8-uploads.test.js` | Step 8 |
| V10 | Exposed `/.env`, `/.git/*`, DB/rules files, hardcoded/weak secrets, history leaks | Critical | FIXED | `test/adversarial/step1-secrets.test.js` (66 paths + startup >=32 char secrets + evidence key + canary log test) | Step 1 |
| V11 | SQL/NoSQL injection & exposed DB consoles (`/adminer`, `/console`, operator injection) | High | FIXED | `test/adversarial/step6-injection.test.js` + `docs/security/sql-rules.md` (query operator/HPP array guard + uniform 404 console paths) | Step 6 |

## Part A.2: Additional Security & Privacy Risks
| ID | Risk | Severity | Step | Status | Proof | Commit |
|---|---|---|---|---|---|---|
| A2-01 | Sequential / guessable object IDs | Medium | Step 2 | FIXED | `src/database.js` (`msg_` & `nudge_` use `crypto.randomUUID()`), verified in `test/adversarial/step2-authz.test.js` | Step 2 |
| A2-02 | Missing function-level authorization & spoofed headers | High | Step 2 | VERIFIED-EXISTING | `test/adversarial/step2-authz.test.js` (spoofed `X-Admin`/`X-Original-URL`/query params ignored across protected routes) | Step 2 |
| A2-03 | Prototype pollution & unsafe object lookups | High | Step 3 | FIXED | Deep `__proto__`/`constructor`/`prototype` key blocker + `isPrototypePollutionKey` username check in `test/adversarial/step3-mass-assignment.test.js` | Step 3 |
| A2-04 | Client-trusted streaks / completions / leaderboard cheating | Medium | Step 11 | FIXED | Bounded `validateAndNormalizeActivity` (`highestStreak <= 3650`, `todayCompleted <= todayTotal`, free `todayTotal <= 50`) + future-date guard in `CompletionsSchema` + mirrored `firestore.rules` bounds (`step11-logic.test.js`, `firestore-rules.test.js` #19-#21) | Step 11 |
| A2-05 | Plan & habit-limit bypass across sync/backup/import/restore | High | Step 11 | FIXED | `checkHabitPlanLimit` enforced across `/api/sync`, `/api/backup`, `/api/auth/sync-offline-account`, `firestoreSyncUserData`, and `firestore.rules` (`isFreeUserPlan()` max 5 habits) (`step11-logic.test.js`, `firestore-rules.test.js` #19) | Step 11 |
| A2-06 | Username / friend / message race conditions & TOCTOU | High | Step 11 | FIXED | Transactional username rename (8-racer 1-winner test), 10x parallel friend-request test, and unsend-beats-edit message race verified in `step11-logic.test.js` & `firestore-store.test.js` #10/#13 | Step 11 |
| A2-07 | Webhook replay, currency/amount mismatch & missing refund handling | Critical | Step 4 | FIXED | `test/adversarial/step4-payments.test.js` (atomic `claimWebhookEvent`, order/currency/amount binding, `charge.refunded`/`dispute` revocation) | Step 4 |
| A2-08 | Path traversal (`%2e%2e`, double encoding, null byte, backslash) & CSP hardening | High | FIXED | Early URL decode/dotfile/backslash/null-byte guard (`step1-secrets.test.js`) + `base-uri 'self'`, `form-action 'self'`, `frame-ancestors 'none'` + Bidi/C0 guard (`step7-xss-csp.test.js`) | Step 7 |
| A2-09 | Command injection / `eval` / `Function` usage | High | Step 6 | VERIFIED-EXISTING | Zero `eval`/`Function`/`child_process`/`vm` sinks in runtime code (`test/adversarial/step6-injection.test.js`) | Step 6 |
| A2-10 | SSRF & unsafe external avatar/URL fetching | Medium | Step 6/8 | FIXED | `src/net-guard.js` blocks loopback/RFC1918/metadata/numeric-IP/internal hosts in `SafePhotoSchema` + `step6-injection.test.js` | Step 6 |
| A2-11 | Open redirect on login/query params | Medium | Step 6 | FIXED | No dynamic Location redirects + `sanitizeInternalRedirect` helper verified in `test/adversarial/step6-injection.test.js` | Step 6 |
| A2-12 | Log injection & PII/token leakage in logs | Medium | Step 6/12 | FIXED | `src/logger.js` strips CRLF/C0-C1/ANSI escapes, redacts `email`/`phone`/`apikey`/`secret` keys + inline email/token patterns, and masks URL query emails (`step6-injection.test.js`, `step12-privacy.test.js`) | Step 12 |
| A2-13 | ReDoS & huge/deep JSON / HPP parameter pollution | Medium | Step 6/10 | FIXED | Max JSON nesting depth <=10 (`JSON_TOO_DEEP`), HPP array/object query guard & ReDoS <50ms check (`step6-injection.test.js`) | Step 6 |
| A2-14 | Weak passwords, common-password list, inconsistent trimming & timing side-channels | High | Step 5 | FIXED | `src/common-passwords.js` (breached password list, username==password check, 72-byte UTF-8 bcrypt limit), timing parity verified | Step 5 |
| A2-15 | Username/email/password-reset enumeration | Medium | Step 5 | FIXED | `test/adversarial/step5-auth.test.js` (`login` + `restore` uniform 401 & dummy bcrypt parity, `/api/friends/:username` uniform 403) | Step 5 |
| A2-16 | Session fixation & tokens surviving password change / logout | High | Step 5 | FIXED | Added `POST /api/auth/logout-all`, session rotation & revocation on password change/restore/delete verified in `step5-auth.test.js` | Step 5 |
| A2-17 | Admin account lockout, TOTP 2FA option & admin audit logging | High | Step 2 | FIXED | Persistent `__admin__` lockout, `_admin_audit` log, opt-in RFC 6238 `ADMIN_TOTP_SECRET` in `server.js` + `step2-authz.test.js` | Step 2 |
| A2-18 | Over-exposed API fields & stranger PII leaks (`uid`, `email`, `bloodGroup`) | High | Step 12 | FIXED | Masked `uid` for strangers & pending requests in `/api/users/search` + `getFriendRequests`/`getOutgoingFriendRequests`; verified zero forbidden keys & GDPR `_login_attempts` purge (`step12-privacy.test.js`) | Step 12 |
| A2-19 | Minors' data privacy (school `className` field, privacy defaults, COPPA/GDPR-K) | Medium | Step 12 | PARTIAL | Verified `className`/`bloodGroup`/`email` withheld from strangers/leaderboard; documented COPPA/GDPR-K analysis & owner signup age-gate decision in `docs/security/minors.md` & `manual-checklist.md` | Step 12 |
| A2-20 | AI data sharing disclosure & PII exclusion in prompts | Medium | Step 9/12 | FIXED | Outbound email/phone/token redaction + `AI_ENABLED` kill switch live (`step9-ai.test.js`); updated `privacy-policy.html` with accurate `bcrypt (cost 12)` and Google Gemini AI disclosure (`step12-privacy.test.js`) | Step 12 |
| A2-21 | Denial-of-wallet (AI caps, SSE connection caps, Firestore scans, GCP budget alerts) | High | Step 10 | FIXED | Per-user/IP/global SSE caps + 30m lifetime + 1,000-cycle leak test, bcrypt semaphore, Slowloris timeouts, persisted `_usage` AI caps (`step10-dos.test.js`, `docs/security/rate-limits.md`); GCP billing budget alert in `manual-checklist.md` | Step 10 |
| A2-22 | Fake-account spam & missing registration/App-Check/CAPTCHA guidance | Medium | Step 10 | PARTIAL | IP rate limiter (`authRateLimiter`), `REGISTRATION_ENABLED` switch & reserved-name checks verified (`step10-dos.test.js`); client CAPTCHA / Firebase App Check requires third-party console setup & owner decision (`manual-checklist.md`) | Step 10 |
| A2-23 | Secrets in git history & missing CI secret scanning | High | Step 1 | FIXED | 729-commit scan (`docs/security/secret-rotation.md`), `scripts/scan-secrets.js`, `.husky/pre-commit`, CI `secret-scan` job | Step 1 |
| A2-24 | Unpinned GitHub Actions & CI dependency audit gates | Medium | Step 14 | OPEN | — | — |
| A2-25 | Branch protection, 2FA & disabling dead Vercel/GitHub Pages deploys | High | Step 14 | OPEN | — | — |
| A2-26 | Firebase API key restrictions, App Check, TTL & PITR backups | High | Step 14 | OPEN | — | — |
| A2-27 | Android keystore hygiene, exported components, deep links & WebView security | High | Step 14 | OPEN | — | — |
| A2-28 | Missing security monitoring, CSP reports, kill switches & restore drills | Medium | Step 15 | OPEN | — | — |
| A2-29 | Security headers (`CSP`, `HSTS`, `no-store`, `CORS Origin: null`, error masking) | High | Step 13 | FIXED | Rejected `Origin: null`/`file://` CORS (`403 CORS_FORBIDDEN`), added `Permissions-Policy`, `Referrer-Policy`, `HSTS includeSubDomains`, `/api/*` `no-store`, prod `/api/health` error masking, `/robots.txt` & `security.txt` (`step13-http.test.js`) | Step 13 |
