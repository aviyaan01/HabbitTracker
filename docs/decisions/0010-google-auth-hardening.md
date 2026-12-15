# Decision 0010: Harden Google Sign-In Verification, Audience Enforcement, and Test Isolation

## Status
Accepted

## Context
An audit of `POST /api/auth/google` in [server.js](file:///c:/Users/ASUS/Desktop/HabbitTracker/server.js) and the frontend Google sign-in flows in [login.html](file:///c:/Users/ASUS/Desktop/HabbitTracker/login.html) and [index.html](file:///c:/Users/ASUS/Desktop/HabbitTracker/index.html) identified four high-severity authentication flaws:
1. **Confused-deputy `access_token` login path**: The server accepted raw OAuth2 `access_token`s and called Google's `userinfo` endpoint without verifying token audience (`aud`/`azp`) or `email_verified`. Any Google OAuth access token obtained by an unrelated third-party app could log in as the victim.
2. **Optional audience enforcement**: When `GOOGLE_CLIENT_ID` / `GOOGLE_ANDROID_CLIENT_ID` were unset (neither was even documented in `.env.example`), `verifyGoogleIdToken` skipped audience verification entirely.
3. **`NODE_ENV === 'test'` cryptographic bypass**: `verifyGoogleIdToken` skipped signature verification and decoded the base64 JWT payload directly whenever `NODE_ENV === 'test'`. Misconfiguring `NODE_ENV=test` on a real deployment would accept any forged JWT.
4. **Broken Firebase Admin issuer check**: Tokens verified via `firebaseAdminAuth.verifyIdToken()` have `iss === https://securetoken.google.com/<projectId>` and `aud === <projectId>`, which failed the hardcoded Google OAuth issuer check (`accounts.google.com`).

## Decision
1. **Remove `access_token` Login Path**:
   - `POST /api/auth/google` strictly rejects `access_token` payloads with HTTP 400 (`ACCESS_TOKEN_NOT_SUPPORTED`) and requires a signed ID token (`credential`).
   - Updated [login.html](file:///c:/Users/ASUS/Desktop/HabbitTracker/login.html) and [index.html](file:///c:/Users/ASUS/Desktop/HabbitTracker/index.html) to use the Google Identity Services ID-token flow (`google.accounts.id.initialize` + `google.accounts.id.prompt` -> `sendVerifiedGoogleAuth({ credential })`) and removed the OAuth2 `access_token` login client.
   - Removed all usage of unverified `req.body.email` and `req.body.name`; only cryptographically verified token claims are used.
2. **Require `GOOGLE_CLIENT_ID` (Fail Closed with 503)**:
   - If `GOOGLE_CLIENT_ID` is not configured, `POST /api/auth/google` returns HTTP 503 (`GOOGLE_AUTH_NOT_CONFIGURED`) instead of skipping audience validation.
   - Documented `GOOGLE_CLIENT_ID`, `GOOGLE_ANDROID_CLIENT_ID`, and `GOOGLE_AUTH_ENABLED` in [.env.example](file:///c:/Users/ASUS/Desktop/HabbitTracker/.env.example).
   - Updated `validateSecretsConfig` to warn in development when `GOOGLE_CLIENT_ID` is unset and fail fatally in production when `GOOGLE_AUTH_ENABLED=true` (or `GOOGLE_ANDROID_CLIENT_ID` is set without `GOOGLE_CLIENT_ID`).
3. **Replace `NODE_ENV === 'test'` Bypass with Injectable Verifier + Cloud Guard**:
   - Removed the `NODE_ENV === 'test'` unsigned JWT decode branch completely.
   - Added `app._setGoogleTokenVerifier(fn)` for unit tests to inject a mock signature verifier while still exercising all real issuer, audience, expiration, and `email_verified` checks.
   - Added a startup guard in `validateSecretsConfig` that refuses to start (`process.exit(1)`) if `NODE_ENV === 'test'` is combined with production cloud indicators (`RENDER` or `K_SERVICE`).
4. **Source-Specific Issuer & Audience Validation + Mandatory `email_verified`**:
   - Firebase Admin tokens validate `iss === https://securetoken.google.com/<projectId>` and `aud` includes `<projectId>`.
   - Google OAuth2 ID tokens validate `iss` in `['accounts.google.com', 'https://accounts.google.com']` and `aud` in `[GOOGLE_CLIENT_ID, GOOGLE_ANDROID_CLIENT_ID]`.
   - Every path requires a valid non-expired `exp` claim and `email_verified === true` (or `'true'` from Google's `tokeninfo` JSON).

## Consequences
- Third-party OAuth2 access tokens and forged JWTs can no longer be used to hijack accounts via `/api/auth/google`.
- Deployments without `GOOGLE_CLIENT_ID` fail closed (HTTP 503) rather than silently disabling audience verification.
- Both Firebase ID tokens and GIS Google ID tokens are validated cleanly against their respective issuers and audiences.
- Web and Android assets remain byte-identical after syncing (`npm run check:sync`).
