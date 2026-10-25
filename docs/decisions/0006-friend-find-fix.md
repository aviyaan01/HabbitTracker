# Decision 0006: Friend Find UI Error Handling, Query Normalization, and Search Consistency

## Status
Accepted

## Context
During investigation of the Friend Find feature (documented in `FRIEND_FIND_NOTES.md`), four related issues were identified across UI error handling, query validation, and database search execution:
1. **Cause 1 (UI Error Handling)**: When an unauthenticated visitor or offline guest user clicked "Search", `apiFetch('/api/users/search?q=...')` returned HTTP 401 or was called without a server session. The frontend caught this error and displayed "Could not reach server. Please check your connection", misleading users into believing the backend was offline when the actual failure was lack of authentication.
2. **Cause 4 (Query Validation)**: In `server.js`, input validation ran before trimming and before stripping leading `@` characters. If a user searched `@alice`, it could trigger unexpected validation errors or fail to match usernames stored without `@`.
3. **Cause 2 (Search Engine Divergence)**:
   - Local JSON development mode previously used `.includes(q)` substring matching across `username`, `fullName`, and `email`.
   - Production Cloud Firestore mode uses lexicographical range queries (`>= q` and `<= q + '\uf8ff'`), which only match prefixes. Developers saw substring and non-prefix word searches work in local dev, which silently failed in production Firestore.
   - FullName matching in Firestore mode is case-sensitive against the stored casing (using `capQ` and `q`). Queries like `alice smith` or `carol` failed against `Alice Smith` and `CAROL Jones` due to ASCII byte range ordering.
   - In Firestore mode, `.limit(maxResults)` was applied directly on the database query before filtering out self, soft-deleted accounts, and system accounts in JavaScript. In dense result sets with deleted accounts, valid users could be starved from the top 20 results.
4. **Proposed Feature Addition**: A proposal was considered to return habit streaks in the user search result payload.

## Decision

### 1. UI Error Handling (Cause 1)
- Updated `apiFetch` and `executeFriendSearch` in [index.html](file:///c:/Users/ASUS/Desktop/HabbitTracker/index.html) to distinguish HTTP 401 / UNAUTHORIZED and offline guest tokens from real network disconnects.
- Rendered a user-friendly authentication prompt (`"Please sign in or create an account to search for friends."`) with a direct link to `login.html`, reserving `"Could not reach server"` strictly for true network failures.

### 2. Validation & Normalization (Cause 4)
- Normalized search queries consistently between client and server: trimmed leading/trailing whitespace and stripped leading `@` before enforcing the 2-to-30 character length constraint.

### 3. Search Engine Parity & Limit Buffering (Cause 2)
- Aligned local JSON development mode in [src/database.js](file:///c:/Users/ASUS/Desktop/HabbitTracker/src/database.js) to match Firestore prefix range semantics:
  - `username` matches via `.startsWith(q)`.
  - `fullName` matches via `.startsWith(capQ) || .startsWith(q)`.
  - `email` matches exact email when `@` is present, or prefix matching via `.startsWith(q)`.
  - Removed all `.includes(q)` substring matching.
- Buffered Firestore query limit with a small constant: `const queryLimit = Math.min(maxResults + 10, 30)` in [src/database.js](file:///c:/Users/ASUS/Desktop/HabbitTracker/src/database.js). This prevents soft-deleted users, caller self-account, and system accounts from starving valid active users, without requiring composite indexes or extra database roundtrips.
- Updated user-facing UI labels, placeholders, and empty-state guidance in [index.html](file:///c:/Users/ASUS/Desktop/HabbitTracker/index.html) to explicitly describe supported search behavior: `"Search by username (starts with) or exact email..."`.
- Synchronized [app/src/main/assets/index.html](file:///c:/Users/ASUS/Desktop/HabbitTracker/app/src/main/assets/index.html) to preserve byte-identical SHA-256 parity with `index.html`.

### 4. Rejected Proposals
- **Adding streak to search results**: Rejected. Habit streak information is private activity data. Computing streaks for up to 20 candidate users per search query would require reading habit logs across 20 user documents, causing massive Firestore read amplification, latency spikes, and potential privacy leaks.
- **Adding word-token or substring search to Firestore**: Rejected. Firestore does not support native substring search. Implementing word token arrays or full-text search requires additional composite indexes, data migrations, or third-party search engines (Algolia/Typesense), which introduces unnecessary complexity and operational overhead for a personal habit tracking app.

## What Remains Unsupported
The following query patterns are explicitly unsupported by design in both local and production environments:
1. **Substring search**: Queries matching middle or end of username (e.g. `score` will not match `bob_underscore`).
2. **Non-prefix word search**: Searching for secondary words in full name (e.g. `smith` will not match `Alice Smith`).
3. **Interior word capitalization mismatch**: Searching `alice smith` will not match `Alice Smith` because `capQ` (`Alice smith`) has lowercase `s` (ASCII 115) which falls outside the range for uppercase `S` (ASCII 83).
4. **All-caps full names**: Searching `carol` will not match `CAROL Jones` because `capQ` (`Carol`) has lowercase `a` (ASCII 97) while `CAROL` has uppercase `A` (ASCII 65).

## Consequences
- Local JSON development mode and Google Cloud Firestore production mode now produce identical, deterministic search results across all query types.
- Users receive clear guidance on what search inputs are supported, eliminating confusion over prefix vs substring matching.
- Unauthenticated users receive a clear prompt to log in rather than an inaccurate network failure message.
- Zero extra dependencies, zero Firestore security rules changes, and zero schema migrations required.
