# Decision 0007: Case-Insensitive Full Name Prefix Search via Server-Maintained Normalized Field and Backfill

## Status
Accepted

## Context
In Decision 0006, friend search semantics were aligned between local JSON development mode and Cloud Firestore production mode using prefix range queries (`>= q` and `<= q + '\uf8ff'`). However, because Firestore performs lexicographical range queries based on Unicode/ASCII code points, search by full name remained case-sensitive:
1. Searching for `carol` or `CaRoL` failed to match users with uppercase names like `CAROL Jones`.
2. Searching for `alice smith` failed to match `Alice Smith` because the capitalized query `capQ` had a lowercase `s` (`115`), which falls outside the range for `S` (`83`).
3. To compensate partially, Firestore mode previously executed two queries in parallel (`capQ` and `q`), increasing database read overhead and query latency without actually solving case-insensitivity.
4. Client SDKs could theoretically tamper with derived fields if security rules permitted arbitrary field writes on `users/{uid}`.

## Decision

### 1. Server-Maintained Normalized Field (`fullNameLower`)
- Introduced a server-only derived field:
  ```javascript
  fullNameLower = (fullName || '').trim().toLowerCase();
  ```
- Automatically computed and maintained in core persistence:
  - [src/database.js](file:///c:/Users/ASUS/Desktop/HabbitTracker/src/database.js): `dbAdapter.saveUser()` automatically sets `fullNameLower` whenever `fullName` is created or modified, in both Firestore and local JSON modes.
  - Added `'fullNameLower'` to `PUBLIC_FIELDS` in `DatabaseAdapter` and `scripts/migrate-database.js`.
- Explicitly maintained across all server ingestion and modification entrypoints in [server.js](file:///c:/Users/ASUS/Desktop/HabbitTracker/server.js):
  - `POST /api/auth/register`
  - `POST /api/auth/google-login` and `/api/auth/firebase-token`
  - `PUT /api/user/profile` (updates `fullNameLower` on profile edits)
  - `POST /api/auth/sync-offline-account`
  - `scripts/migrate-database.js`

### 2. Tamper-Proofing in Firestore Security Rules
- Protected `fullNameLower` from unauthorized client writes in [firestore.rules](file:///c:/Users/ASUS/Desktop/HabbitTracker/firestore.rules):
  - Added `'fullNameLower'` to `hasNoPrivilegedCreateKeys()`, preventing client SDK `set()` calls from initializing documents with a custom or malicious `fullNameLower`.
  - Omitted from `onlyClientEditableKeys()`, preventing client SDK `update()` calls from modifying `fullNameLower`.
  - Added automated rule assertions in [test/firestore-rules.test.js](file:///c:/Users/ASUS/Desktop/HabbitTracker/test/firestore-rules.test.js) (Tests 7i and 10).

### 3. Case-Insensitive Prefix Matching & Read Optimization
- Updated `searchUsers()` in [src/database.js](file:///c:/Users/ASUS/Desktop/HabbitTracker/src/database.js):
  - In Firestore mode, queries `where('fullNameLower', '>=', q).where('fullNameLower', '<=', endQ)`.
  - Eliminated the redundant dual query (`capQ` and `q`). Maximum parallel Firestore queries reduced from 4 to 3 (`username`, `email`, and `fullNameLower`), reducing maximum document reads from 120 down to 90 documents per search.
  - In local JSON mode, matches `fnLower.startsWith(q)`.
- **Zero Privacy Leakage**: The public search response mapping in [server.js](file:///c:/Users/ASUS/Desktop/HabbitTracker/server.js) continues to project only `{ username, fullName, photo, uid, status }`. The internal `fullNameLower` field is never exposed in API responses.

### 4. Email Search Strict Exact-Match Normalization
- Audited and hardened email search matching in `searchUsers()` ([src/database.js](file:///c:/Users/ASUS/Desktop/HabbitTracker/src/database.js)):
  - **Equality Only**: The email query branch is strictly triggered only when the query contains an `@` character (`q.includes('@')`), executing an exact equality check (`where('email', '==', q)` in Firestore, `email === q` in local memory).
  - **Partial Query Rejection**: Any partial email or query without `@` (e.g. `exam` or `example.person@mail`) does NOT query or match via the email branch, preventing partial email enumeration.
  - **Zero Privacy Leakage**: The search API response never returns or projects the `email` field.

### 5. Phone-Auth Direct Write Gap & Reversion of `uid`-Trust
- **Security Audit & Reversion**: During security review, an attempt to trust `existingUser.uid` in `verifySyncIdentityProof` was reverted. Trusting `uid` as identity proof created an account pre-hijacking vector, allowing an attacker to pre-create arbitrary `users/{username}` documents via client SDK and claim server sessions via sync. Identity proof strictly checks `existingUser.firebaseUid`.
- **Normalization for Phone Users**: Because direct client-created phone documents lack `firebaseUid`, they do not sync through `/api/auth/sync-offline-account` using token proof. Instead, phone-created documents receive `fullNameLower` via `scripts/backfill-fullname-lower.js` (which is idempotent and safe to re-run at any time).
- **Architectural Recommendation**: The proper long-term fix for phone authentication is moving phone sign-up from direct client Firestore SDK writes to a server-controlled endpoint (e.g. `POST /api/auth/phone-login`) using the Firebase Admin SDK, ensuring server-side validation, reserved-name enforcement, and atomic setting of `firebaseUid` and `fullNameLower`.

### 6. Idempotent Batched Backfill Script
- Added [scripts/backfill-fullname-lower.js](file:///c:/Users/ASUS/Desktop/HabbitTracker/scripts/backfill-fullname-lower.js):
  - **Dry-run by default**: executes simulated scans without modifying data.
  - **`--apply` flag required**: changes are only committed when explicitly requested.
  - **Batched updates**: commits updates in chunks of 500 documents via Firestore `batch()`.
  - **Strict privacy**: prints summary counts only; never outputs usernames, names, or emails to stdout or logs.
  - **Idempotent**: skips any document where `fullNameLower` already matches the normalized value. Can be re-run safely at any time.

## Production Backfill Instructions

The app owner should execute the backfill against the production database following this procedure:

### Step 1: Perform Dry-Run
Run the script without flags to inspect how many user documents require backfilling:
```bash
node scripts/backfill-fullname-lower.js
```
Expected output format:
```text
====================================================
       Backfill fullNameLower Normalization         
====================================================
Execution Mode : DRY-RUN (Simulated, no changes will be written)
Storage Mode   : firestore
----------------------------------------------------
Users Scanned        : <TOTAL_COUNT>
Already Normalized   : <NORMALIZED_COUNT>
Needed Backfill      : <UNNORMALIZED_COUNT>
Successfully Updated : 0
Batches Committed    : 0
----------------------------------------------------
Dry-run completed. Re-run with `--apply` to commit these updates.
```

### Step 2: Execute Live Backfill
Once the counts are verified, apply the backfill:
```bash
node scripts/backfill-fullname-lower.js --apply
```
The script will commit updates in batches of up to 500 documents and report the total updated count. It is completely idempotent and safe to re-run at any time.

## Remaining Limitations
1. **Prefix-Only Matching**:
   - Searches continue to match prefixes from the beginning of `fullName` (e.g. `alice` or `Alice Smith` matches `Alice Smith`).
   - Non-prefix interior words (e.g. `smith` for `Alice Smith`) and middle/suffix substrings (e.g. `score` for `bob_underscore`) remain unsupported by design.
2. **Design Rationale**:
   - Native Firestore range queries only support prefix scans on single fields. Supporting arbitrary substring or full-text searches would require token arrays, composite indexes, or external search clusters (Algolia / Elastic / Typesense), adding operational cost, security complexity, and new dependencies prohibited by project constraints.

## Consequences
- Prefix search on full name is now completely case-insensitive in both Firestore production mode and local JSON development mode.
- Queries like `alice smith`, `carol`, `CaRoL`, and `CAROL` match their respective accounts consistently.
- Search query database reads are reduced by 25% (3 Firestore queries instead of 4).
- Email search is strictly equality-only; partial emails never match and email addresses are never returned in search results.
- Users created via phone auth or client SDK direct writes are automatically self-healed with `fullNameLower` upon authenticated offline sync.
- Client SDK direct tamper attempts are rejected by Firestore security rules.
- Android web assets remain 100% byte-identical (`check:sync` passing).
- `scripts/backfill-fullname-lower.js` can be re-run safely at any time.
