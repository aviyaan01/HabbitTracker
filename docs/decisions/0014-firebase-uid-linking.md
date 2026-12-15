# Decision 0014: Require Cryptographically Verified Firebase ID Token Before Linking `uid`

## Status
Accepted

## Context
Two Firebase UID integrity bugs were identified in [server.js](file:///c:/Users/ASUS/Desktop/HabbitTracker/server.js):
1. **Unverified client-supplied `firebaseUid`**: `POST /api/nudges/deliver-pending` accepted a bare `firebaseUid` string from `req.body` and stored it on any account that did not yet have a linked UID (performing only a regex check). An attacker could claim another user's UID and receive or redirect their nudges.
2. **Writing Google OAuth `sub` as Firebase `uid`**: `backfillFirestoreUserUid()` was called from `POST /api/auth/google` with `googleSub` (a 21-digit numeric Google OAuth subject ID), which is NOT a Firebase Auth UID. Because Firestore ownership rules (`resource.data.uid == request.auth.uid`) and nudge delivery (`where('toUid', '==', auth.uid)`) compare against Firebase Auth UIDs, writing `googleSub` into `uid` broke Firestore access and silently overwrote existing UIDs.

## Decision
1. **Cryptographic `idToken` Verification for UID Linking**:
   - `POST /api/nudges/deliver-pending` rejects bare `req.body.firebaseUid` payloads with HTTP 400 (`BARE_UID_NOT_ALLOWED`).
   - Linking requires a Firebase ID token (`req.body.idToken`), verified via `firebaseAdminAuth.verifyIdToken(idToken)`.
   - Initial linking requires `decoded.email_verified === true` AND `user.emailVerified === true` AND `decoded.email.toLowerCase() === user.email.toLowerCase()` (otherwise HTTP 403 `TOKEN_ACCOUNT_MISMATCH`).
2. **No Silent Overwrites & 1:1 UID Uniqueness**:
   - If the account already has a linked UID different from `decoded.uid`, `deliver-pending` returns HTTP 409 (`UID_CONFLICT`).
   - Added `dbAdapter.getUserByFirebaseUid(uid, { excludeUsername })` in [src/database.js](file:///c:/Users/ASUS/Desktop/HabbitTracker/src/database.js); if another account already owns `decoded.uid`, linking returns HTTP 409 (`UID_ALREADY_LINKED`).
3. **Never Write `googleSub` as Firebase `uid`**:
   - Removed `googleSub` from `backfillFirestoreUserUid()` call sites in `POST /api/auth/google` (only passes verified Firebase UIDs when `verification.source === 'firebase'` or already linked on the user).
   - Hardened `backfillFirestoreUserUid()` to ignore numeric Google-sub-like values (`/^\d{18,25}$/`) and never overwrite an existing `data.uid`.
4. **Read-Only Audit Diagnostic**:
   - Added [scripts/audit-uids.js](file:///c:/Users/ASUS/Desktop/HabbitTracker/scripts/audit-uids.js) (strictly read-only) to flag any existing accounts with Google-sub-like UIDs or duplicate UIDs across accounts.

## Consequences
- Clients can no longer spoof or hijack another user's Firebase UID via `deliver-pending`.
- A Firebase Auth UID is strictly bound 1:1 to a single account and cannot be silently overwritten.
- Google OAuth sign-ins no longer corrupt `users/{username}.uid` with non-Firebase `googleSub` values.
