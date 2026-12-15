# Decision 0013: Deny Client Creates on `/users` and `/nudges`, Unify Nudge `toUid` Reads, and Lock Down `/backups`

## Status
Accepted

## Context
A review of [firestore.rules](file:///c:/Users/ASUS/Desktop/HabbitTracker/firestore.rules) identified four client-access weaknesses:
1. **Username squatting on `/users/{userId}`**: `allow create` permitted any authenticated Firebase user to create `/users/<any unused username>` with their own `uid`, blocking legitimate registrations through the API.
2. **Unmediated `/nudges` creation**: `allow create` allowed any authenticated user to write nudges directly to any `toUid`, bypassing server-side friendship checks, rate limiting, and the 8-emoji whitelist.
3. **Inconsistent nudge recipient check**: `allow get` and `allow list` checked both `resource.data.toUid == request.auth.uid` and `resource.data.to == request.auth.uid`, even though `to` is stored as a username.
4. **Dead `/backups` read rule**: `/backups/{userId}` checked `resource.data.uid == request.auth.uid`, even though server-written backups never contain a `uid` field and no client code reads `/backups` directly from Firestore.

## Decision
1. **Server-Only User Creation (`allow create: if false`)**:
   - Denied all direct client `create` operations on `/users/{userId}` in [firestore.rules](file:///c:/Users/ASUS/Desktop/HabbitTracker/firestore.rules).
   - Updated [login.html](file:///c:/Users/ASUS/Desktop/HabbitTracker/login.html) phone-auth OTP verification to sync the new account via `POST /api/auth/sync-offline-account` using the verified Firebase ID token (`user.getIdToken()`) instead of writing directly to `/users`.
   - Updated `firestoreSyncUserData` in [index.html](file:///c:/Users/ASUS/Desktop/HabbitTracker/index.html) to use `.update(userDoc)` instead of `.set(userDoc, { merge: true })`.
2. **Server-Mediated Nudges (`allow create: if false`)**:
   - Added `dbAdapter.createNudge()` in [src/database.js](file:///c:/Users/ASUS/Desktop/HabbitTracker/src/database.js) and wired it into `POST /api/friends/nudge` in [server.js](file:///c:/Users/ASUS/Desktop/HabbitTracker/server.js) so the server writes nudge documents via Admin SDK after verifying friendship, rate limits, and the 8-emoji whitelist.
   - Updated `sendNudgeAction` in [index.html](file:///c:/Users/ASUS/Desktop/HabbitTracker/index.html) to call `POST /api/friends/nudge` only (retaining the real-time `onSnapshot(where('toUid', '==', auth.uid))` reader).
3. **Consistent `toUid` Recipient Matching**:
   - Updated `/nudges/{nudgeId}` `allow get` and `allow list` to match strictly on `resource.data.toUid == request.auth.uid`, while keeping `isRecipientActive(resource.data.get('to', ''))` on `get`.
4. **Server-Only `/backups/{userId}`**:
   - Set `/backups/{userId}` to `allow read, write: if false;` to match actual usage (`/api/backup` only).
5. **Emulator & Integration Tests**:
   - Updated and expanded [test/firestore-rules.test.js](file:///c:/Users/ASUS/Desktop/HabbitTracker/test/firestore-rules.test.js) (Tests 2, 3, 4, 5, 14, 16, 18) and added Test 11 in [test/firestore-store.test.js](file:///c:/Users/ASUS/Desktop/HabbitTracker/test/firestore-store.test.js).

## Consequences
- Username squatting and direct client nudge spam via Firestore SDK are blocked at the security rules boundary.
- Real-time nudge delivery continues working seamlessly because the server writes to `/nudges` via Admin SDK and clients keep listening on `where('toUid', '==', auth.uid)`.
- Legacy client-side Firestore `set()` calls on `/users` and `/nudges` are eliminated; Android WebView assets are re-synced and byte-identical.
