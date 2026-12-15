# ADR 0017: Atomic Array Updates, Partial User Saves, Batched Search, and Paginated Admin Listing

- **Status:** Accepted
- **Date:** 2026-12-15

## Context
1. Social and nudge operations (`sendFriendRequest`, `acceptFriendRequest`, `rejectFriendRequest`, `cancelFriendRequest`, `removeFriend`, nudge queueing, and `deliverPendingNudges`) previously performed a read-modify-write cycle on the full merged user object and called `saveUser(username, fullUser)`. Under concurrent requests, this caused lost array updates (e.g., concurrent friend requests overwriting one another) and allowed a stale write to overwrite unrelated fields such as a newly updated `password` hash.
2. `handleUserSearch` executed an N+1 query (`dbAdapter.getUser(u.username)` per result) even though `searchUsers` already returned all public user fields.
3. `getAllUsersForAdmin` read the entire `users` collection unconditionally without pagination.

## Decision
1. **Atomic array mutations on `_private` docs**:
   - `sendFriendRequest`, `acceptFriendRequest`, `rejectFriendRequest`, `cancelFriendRequest`, and `removeFriend` now use Firestore transactions with `FieldValue.arrayUnion` / `FieldValue.arrayRemove` targeting ONLY `_private/{username}` (`friends` / `friendRequests`), never touching `password` or public user documents.
   - `sendFriendRequest` enforces a cap of **200** pending friend requests per user.
   - `queuePendingNudge` uses a Firestore transaction on `_private/{target}` updating ONLY `pendingNudges` (capped at **50**).
   - Local `async-local` adapter applies matching targeted mutations directly on the live cached object.
2. **Partial `saveUser` semantics**:
   - `saveUser(username, partialUpdates)` ignores `undefined` fields and writes to `users/{key}` and/or `_private/{key}` only when fields belonging to that split are actually provided.
   - Audited and updated all `dbAdapter.saveUser` call sites in `server.js` (login/restore password re-hash, profile updates, `/api/sync`, `/api/backup`, `sync-offline-account`, `/api/nudges/deliver-pending`, and `/api/payments/webhook`) to pass only changed fields.
3. **Eliminate N+1 in user search**:
   - Added `dbAdapter.getUsersPrivateBatch(usernames)` using Firestore `getAll(...refs)` on `_private` docs in a single RPC. `handleUserSearch` combines `searchUsers` results with the batched `_private` map without re-reading public user docs.
4. **Paginate admin user listing**:
   - Updated `getAllUsersForAdmin({ limit, startAfter })` to order by document ID (`FieldPath.documentId()`), fetch `limit + 1` docs, compute `nextCursor` / `hasMore`, and query `count()` for `totalUsers`.
   - `GET /api/admin/stats` remains backwards-compatible (`{ success, totalUsers, users, nextCursor, hasMore }`) and `admin.html` adds a "Load More Users" cursor pagination button (`admin.html` is intentionally web-only and not bundled into Android `app/src/main/assets/`).

## Consequences
- Concurrent friend requests and nudges no longer suffer lost updates or clobber concurrent password changes.
- Search latency and Firestore read costs drop from `1 + 2N` reads to `search + 1` batched RPC.
- Admin dashboard scales cleanly as user count grows.
