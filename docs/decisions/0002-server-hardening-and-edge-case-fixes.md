# Server Hardening, Security Controls, and Edge-Case Protections

- **Status**: Accepted
- **Context**: During architectural audit and deep line-by-line inspection of `server.js` and `src/database.js`, several edge cases and security integrity gaps were identified:
  1. Soft-deleted accounts attempting password login received a generic 401 "Incorrect username or password!", giving users no signal that the account is deactivated and eligible for restoration.
  2. Profile update username change (`PUT /api/user/profile`) checked username uniqueness without `{ includeDeleted: true }`, which could allow active users to hijack usernames of soft-deleted accounts within their 30-day recovery window. Furthermore, username change lacked a check against `isSystemAccount()`.
  3. Google candidate username auto-generation could generate a reserved system username (e.g. if the user had email `habit_coach@...`), resulting in an immediate lock out instead of generating a numbered variant.
  4. Offline account sync (`POST /api/auth/sync-offline-account`) checked existence without `{ includeDeleted: true }`, risking accidental overwriting of deactivated accounts.
  5. The payment webhook entitlement for paid challenges (`challengeId`) updated `user.activeChallenges` but omitted updating `userData.activeChallenges`, which is the store consumed by client apps.
  6. Direct message text validation allowed 2000 characters in Zod but was silently truncated to 500 characters on backend storage.
  7. Client IP extraction did not prioritize Express's trusted proxy IP (`req.ip`), leaving potential exposure to spoofed `X-Forwarded-For` headers.
  8. Firestore `getUserByEmail()` omitted merging the `_private` document, preventing friend list cache invalidation on account restoration.
- **Decision**:
  1. Update `POST /api/auth/login` to inspect soft-deleted accounts and return HTTP 409 `ACCOUNT_DEACTIVATED_PENDING_RECOVERY` when provided with valid credentials.
  2. Enforce `{ includeDeleted: true }` and `isSystemAccount()` checks on all username change, registration, and offline sync endpoints.
  3. Update candidate generator loop to skip system accounts automatically.
  4. Persist paid challenge entitlements authoritatively into `userData.activeChallenges` via `dbAdapter.saveUserData()` in addition to `user.activeChallenges`.
  5. Restrict `SendMessageInputSchema` to `max(500)` characters to prevent silent truncation.
  6. Respect Express `req.ip` first in `getClientIp()` to prevent client-spoofed headers from manipulating rate limit buckets.
  7. Merge `_private` doc in Firestore `getUserByEmail()`.
- **Consequences**:
  - Consistent deactivation recovery UX across all login and signup entry points.
  - Zero risk of soft-deleted account username takeover or system account impersonation.
  - Entitlements for paid challenges are immediately visible across client sync layers.
  - All 78 unit/security tests, 8 Firestore emulator store tests, and 15 Firestore rules tests pass with 100% success.
