# Security Hardening Sweep — Final Report

- **Branch:** `security/hardening-sweep` (branched from `main` at `40f30d1`)
- **Methodology:** Adversarial Attack-and-Fix Loop (Recon -> Red Attack Test -> Fix/Mutation Check -> 5+ Bypass Variations -> Full Verification + Android Sync)
- **Risk Register:** `docs/security/risk-register.md` (`0` Critical/High `OPEN` risks)
- **Live V1–V11 Replay Evidence:** `docs/security/video-attacks-replay.md`
- **External Console Checklist:** `docs/security/manual-checklist.md`

## 1. Hardening Commits on `security/hardening-sweep`

| Commit | Scope | Summary |
|---|---|---|
| `f930e55` | `test(security)` | Adversarial test harness, route inventory (`docs/security/route-matrix.md`), and baseline risk register |
| `0336605` | `security(secrets)` | Startup `>= 32`-char secret checks, `MESSAGE_EVIDENCE_KEY` separation, uniform 404s, 729-commit history scan & `scan-secrets.js` |
| `31b3328` | `security(authz)` | Closed `/api/friends/:username` existence oracle, UUIDv4 IDs, persistent admin lockout, `_admin_audit`, opt-in RFC 6238 `ADMIN_TOTP_SECRET` |
| `5e8dde7` | `security(api)` | `.strict()` Zod validation across endpoints, `PROTECTED_USER_FIELDS`, deep `__proto__`/`constructor`/`prototype` guard |
| `cb66729` | `security(payments)` | Persisted `_orders`, server-authoritative pricing, webhook signature & refund/dispute revocation, transactional `_coupons` |
| `36846bc` | `security(auth)` | Lockouts on `/api/user/restore` & `sync-offline-account`, breached-password/72-byte bcrypt checks, `/api/auth/logout-all` |
| `7ce4edc` | `security(injection)` | `MAX_JSON_DEPTH=10`, query `$`-operator/HPP guard, `src/net-guard.js` SSRF filter, `sanitizeInternalRedirect`, ANSI/CRLF log neutralization |
| `d8a9c6e` | `security(frontend)` | Strict CSP (`base-uri 'self'`, `form-action 'self'`, `frame-ancestors 'none'`), `esc()` fixes in `js/app.js`, headless Chrome DOM+CSP verification |
| `e2335bf` | `security(uploads)` | `src/media-guard.js` PNG/JPEG/WebP magic-byte + `<= 2048x2048` + polyglot checks, `handleProfilePhotoSelect` hardening |
| `8915bf0` | `security(ai)` | Outbound PII/secret redaction, hardened `systemInstruction`, `sanitizeAiModelOutput` leak filter, `AI_ENABLED` kill switch |
| `0f83e85` | `security(dos)` | Per-user/IP/global SSE caps + 30m max lifetime, Slowloris HTTP timeouts, bcrypt concurrency semaphore, `REGISTRATION_ENABLED` switch |
| `c26afc7` | `security(logic)` | Integer activity invariants (`highestStreak <= 3650`, `todayCompleted <= todayTotal`), non-future completion keys, mirrored `firestore.rules` anti-cheat + emulator tests 19–21 |
| `b572cb4` | `security(privacy)` | Stranger `uid` redaction in search/requests, email/JWT/API-key masking in `src/logger.js`, `_login_attempts` GDPR purge, `privacy-policy.html` bcrypt/Gemini disclosures |
| `b5ecc65` | `security(http)` | Rejected `Origin: null` / `file://` CORS, added `Permissions-Policy`, `Referrer-Policy`, `HSTS includeSubDomains`, `/api/*` `no-store`, prod `/api/health` error masking, `/robots.txt`, `/.well-known/security.txt` |
| `984170f` | `security(supply-chain)` | Pinned GitHub Actions in `.github/workflows/ci.yml` to 40-char commit SHAs, blocking `npm audit --omit=dev`, `npm audit fix` (`0` prod vulns), Android hygiene checks |
| `d67b1f7` | `security(ops)` | `POST /api/csp-report`, `GET /api/admin/security-events`, `MESSAGING_ENABLED` / `PAYMENTS_ENABLED` / `READ_ONLY_MODE` kill switches, monitoring & incident runbooks |

## 2. Verification Summary (All Checks Passing)

- `npm run check:sync`: **10/10** synced byte-identical web & Android assets
- `npm test`: **284/284** passed across **51** suites (`0` failed, `0` skipped)
- `npm run test:rules` (Firestore Emulator): **21/21** passed (`0` failed)
- `npm run test:store` (Firestore Emulator): **14/14** passed (`0` failed)
- `node --test test/adversarial/fuzzer.test.js`: **1/1** passed (**240** randomized mutating requests, `0` 5xx, `0` stack/secret leaks, `0` prototype pollution)
- `npm audit --omit=dev`: **0** vulnerabilities

## 3. Full 64-Char SHA-256 Hashes of Synced Web & Android Assets

- `index.html`: `3cb589b88e976b4a26e2a067721bab84f9446c600ab1a9c5b6ed360b10a43bf3`
- `login.html`: `8e6a5490938e1c89df04317fff435df892c57f8c69fd434ec230e49507cca2d7`
- `sw.js`: `b7eb46392b2b939a654d84be562ababf7641bb8b829cfbe25c5761d7bd13d7e4`
- `manifest.json`: `10017a5ba6a447eaca88fba62aaac2dcd66126eacb62085b1db473c00797b101`
- `css/app.css`: `e354db9dd25616101a8dc7a16188221449a51e3577217b63cbfb215d2afba366`
- `css/login.css`: `82517f0762877e77d0cab2f3941044d2fda92c4290fab28053068ae6de3a08bd`
- `js/auth-guard.js`: `e4f5d6dfcfa3619adf4b74246090c906d6787e9f5bd3b556c845d3c8a4d190a4`
- `js/app.js`: `56fcb4ad534d272ce8e604a72a3c27e8adac5c7be8e799167b92bb162c1d20e8`
- `js/login-guard.js`: `5cdee0886a85cb5d14266ceafdc581dd6d37e9f259da170937b0fba8d68ee9de`
- `js/auth.js`: `81adfb285db626025be67835ee338363b248207da34a3b09006624bd246043d0`

## 4. Open Owner Decisions & Manual Console Actions (`docs/security/manual-checklist.md`)

1. **Render Env Vars**: Set `SESSION_SECRET`, `PAYMENT_WEBHOOK_SECRET`, `MESSAGE_EVIDENCE_KEY` (all `>= 32` chars, distinct), `ADMIN_PASSWORD` (`>= 16` chars), `GOOGLE_CLIENT_ID`, `CORS_ORIGIN`, `DB_STORAGE_MODE=firestore`, and `FIREBASE_SERVICE_ACCOUNT_KEY` before next deploy.
2. **Admin TOTP 2FA**: `ADMIN_TOTP_SECRET` is implemented and tested, currently opt-in (unset by default); decide whether to enroll and enable it in Render.
3. **Password Minimum Length**: Currently `6` (`src/common-passwords.js` blocks common passwords & >72-byte inputs); decide whether to raise `MIN_PASSWORD_LENGTH` to `8`.
4. **Auth Token Storage (`docs/decisions/0021-token-storage-and-csp.md`)**: Web keeps `localStorage` bearer tokens so Android `WebView` + Render cross-origin auth remain unified; decide if web should later migrate to `HttpOnly` cookies.
5. **Firebase App Check / Signup CAPTCHA**: Decide whether to enable reCAPTCHA Enterprise / Play Integrity App Check.
6. **Minors / `className` Field (`docs/security/minors.md`)**: Decide whether to add a 13+ / guardian-consent checkbox on registration or rename `className`.
7. **Android Release ID & Keystore**: Replace `com.example.habittracker` in `app/build.gradle.kts` before Play Store release and register release SHA-1/SHA-256 in Firebase Console.
8. **Dev Dependency Major Upgrade**: Decide whether to upgrade dev-only `@firebase/rules-unit-testing` / `firebase@13` (production `npm audit --omit=dev` has `0` advisories).
9. **Git History Secret Rotation**: Rotate any historical Firebase/Gemini/admin keys flagged in `docs/security/secret-rotation.md`; history was NOT rewritten.
