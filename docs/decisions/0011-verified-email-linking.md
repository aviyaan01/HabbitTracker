# Decision 0011: Require Verified Email Before Account Linking and Remove Email Enumeration

## Status
Accepted

## Context
Three email-related account-takeover and privacy flaws were identified:
1. **Google Sign-In pre-hijacking**: `PUT /api/user/profile` allowed any user to set an arbitrary unverified `email`, and `POST /api/auth/google` linked accounts via `getUserByEmail(email)`. An attacker could pre-set a victim's email on their own password account; when the victim later signed in with Google, they would land inside the attacker's account.
2. **Unverified Firebase token sync hijack**: `POST /api/auth/sync-offline-account` checked `decoded.email === existingUser.email` without requiring `decoded.email_verified === true` or `existingUser.emailVerified === true`.
3. **Email enumeration**: `PUT /api/user/profile` returned HTTP 400 `"An account with this email already exists!"`, allowing authenticated attackers to enumerate registered emails.

## Decision
1. **`emailVerified` & `pendingEmail` User Fields**:
   - Password registrations (`POST /api/auth/register`) initialize `emailVerified: false`.
   - Google Sign-In (`POST /api/auth/google`) sets `emailVerified: true` from cryptographically verified ID token claims.
   - `firestore.rules` blocks clients from writing `emailVerified` or `pendingEmail` on both create and update. `pendingEmail` is persisted exclusively in Firestore `_private` (server-only).
2. **Verified-Only Account Linking**:
   - `dbAdapter.getUserByEmail(email, options)` defaults to `verifiedOnly: true`, excluding any account where `emailVerified !== true`.
   - `POST /api/auth/google` only links to an existing account with `emailVerified === true`; otherwise it creates a separate Google account rather than logging the victim into an unverified account.
3. **Non-Enumerating Profile Email Changes**:
   - `PUT /api/user/profile` stores email change requests in `pendingEmail` (without promoting to active `email`) when eligible, and returns the exact same generic `200 OK` message (`emailVerificationRequired: true`) regardless of whether another verified account already owns that email.
4. **`sync-offline-account` Strict Verification**:
   - `verifySyncIdentityProof` requires `decoded.email_verified === true` AND `existingUser.emailVerified === true` before matching by email; UID matching strictly uses `existingUser.firebaseUid`.
5. **Verified-Only Exact-Email Search**:
   - `dbAdapter.searchUsers()` only matches exact-email queries when `emailVerified === true` (both Firestore and local modes).
6. **One-Off Migration Script**:
   - Added [scripts/backfill-email-verified.js](file:///c:/Users/ASUS/Desktop/HabbitTracker/scripts/backfill-email-verified.js) (dry-run by default, `--confirm` to apply) that sets `emailVerified: true` ONLY for accounts where `authProvider === 'google'`.

## Consequences
- Account pre-hijacking via unverified profile emails or unverified Firebase ID tokens is prevented.
- `PUT /api/user/profile` no longer leaks email registration status.
- Existing Google accounts in production should be backfilled once via `node scripts/backfill-email-verified.js --confirm` (after reviewing dry-run output) so returning Google users seamlessly link to their existing accounts.
