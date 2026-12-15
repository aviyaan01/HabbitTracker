# Decision 0012: Atomic Username Rename, Session Expiry Hardening, and Session Purge

## Status
Accepted

## Context
Previously, `dbAdapter.changeUsername(oldUsername, newUsername)` copied the user record to `newKey` and called `deleteUser(oldKey)` (a soft delete). This caused five severe integrity and security bugs:
1. **Immortal sessions & forced logout**: `deleteUser` deleted all sessions of `oldKey`; in Firestore mode, `PUT /api/user/profile` then called `updateSessionUsername` which ran `set({ username }, { merge: true })`, re-creating a session doc **without `expiresAt`**. Because `new Date(undefined) < new Date()` evaluates to `false`, `requireAuth` treated that session as never expiring.
2. **Broken friendships & requests**: Other users' `friends` and `friendRequests` arrays still referenced `oldKey`, causing friendships to vanish.
3. **Duplicate account via restore**: Because `oldKey` was soft-deleted, calling `POST /api/user/restore` with the old username and password restored a duplicate account.
4. **Orphaned messages, nudges & caches**: Direct message threads (`pairKey = [a,b].sort().join(':')`), `from`/`to` message fields, pending nudges, and leaderboard caches were not migrated or invalidated for both old and new names.
5. **Concurrent rename race**: Non-atomic check-then-write allowed two concurrent renames to the same target username to overwrite each other.

## Decision
1. **Atomic Core Rename + Hard Delete of Old Docs**:
   - **Firestore mode**: `changeUsername` executes a `firestore.runTransaction()` that verifies `oldKey` exists (and is not soft-deleted) and `newKey` does not exist, atomically creates `users/{newKey}` (`tx.create`), copies `_private`, `backups`, and `userData`, and **hard-deletes** all four old docs (`tx.delete`). Concurrent renames to the same `newKey` fail with `{ ok: false, reason: 'TAKEN' }` (HTTP 409).
   - **Async-local mode**: Performs the existence check and full in-memory migration synchronously before any `await`, guaranteeing single-winner concurrency semantics.
   - **Old username availability**: By default, hard-deleting the old docs makes the old username immediately available for fresh registration while ensuring it can never be logged into or restored.
2. **Relational Migration**:
   - **Sessions**: All active sessions of `oldKey` (current device + other devices) are re-pointed to `newKey` via `update({ username: newKey })`, strictly preserving `createdAt` and `expiresAt`; expired sessions are deleted.
   - **Friends, Requests & Nudges**: Every peer whose `friends` or `friendRequests` contains `oldKey` (plus the user's own friends/request peers) has `oldKey` replaced with `newKey`, and any `pendingNudges` with `from === oldKey` are rewritten to `newKey`.
   - **Messages**: Every thread whose `pairKey` includes `oldKey` is re-keyed to `[newKey, peer].sort().join(':')` with `from`/`to` rewritten to `newKey`, and the old thread doc is deleted.
   - **Leaderboard Cache**: `PUT /api/user/profile` invalidates `leaderboardCache` for `oldKey`, `newKey`, and all `affectedFriends`.
3. **Session Expiry Defense-in-Depth**:
   - `updateSessionUsername` now reads the session first and updates only if it exists and has a valid future `expiresAt` (never `set(..., { merge: true })`).
   - `requireAuth` parses `expiresAt` with `Date.parse()` and rejects any missing, `NaN`, or expired `expiresAt` with `401 SESSION_EXPIRED` (deleting the malformed session).
4. **Expired Session Cleanup**:
   - Added `dbAdapter.purgeExpiredSessions()` and wired it into `scripts/purge-deleted-accounts.js`. Documented native Firestore TTL policy setup in [docs/hosting.md](file:///c:/Users/ASUS/Desktop/HabbitTracker/docs/hosting.md).

## Consequences
- Renaming a username keeps the user (and their other active devices) logged in with their original session expiration intact.
- Friendships, pending friend requests, direct messages, backups, and userData remain intact under the new username.
- The old username cannot log in or be restored; concurrent renames to the same target username deterministically allow only one winner.
- Sessions lacking a valid `expiresAt` are rejected by `requireAuth` and cleaned up by `scripts/purge-deleted-accounts.js`.
