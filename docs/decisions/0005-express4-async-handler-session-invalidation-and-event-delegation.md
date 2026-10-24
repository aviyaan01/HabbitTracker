# Decision 0005: Express 4 Async Error Handling, Session Invalidation, and Event Delegation

## Status
Accepted

## Context
1. In Express 4, asynchronous errors thrown inside route handlers without explicit try/catch do not automatically route to Express's centralized error middleware, leaving HTTP requests to hang and triggering unhandled promise rejections on the Node.js runtime.
2. When a user updates their password (`PUT /api/user/profile`) or restores a soft-deleted account (`POST /api/user/restore`), any lingering or previously established session tokens could remain active unless explicitly revoked across all devices.
3. In Firestore mode, `getUserByEmail()` performed sequential operations when checking user records.
4. `index.html` contained inline `onclick="..."` attributes. To prepare for tightening Content Security Policy (CSP) and eventually removing `'unsafe-inline'`, a declarative event delegation architecture was required.

## Decision
1. **Express 4 Async Handler & Process Guards**:
   - Implemented an `asyncHandler` wrapper on `app` routing methods (`get`, `post`, `put`, `delete`, `patch`) in [server.js](file:///c:/Users/ASUS/Desktop/HabbitTracker/server.js).
   - Added `process.on('unhandledRejection')` and `process.on('uncaughtException')` process safety handlers.
2. **Session Invalidation**:
   - Implemented `deleteUserSessions(username, exceptToken = null)` in [src/database.js](file:///c:/Users/ASUS/Desktop/HabbitTracker/src/database.js) for both Firestore and local memoryCache.
   - Wired `deleteUserSessions` into `PUT /api/user/profile` (when `newPassword` changes) and `POST /api/user/restore` (upon account restoration), ensuring old sessions are invalidated and only fresh tokens remain valid.
3. **Parallel Reads in `getUserByEmail()`**:
   - Refactored `getUserByEmail()` in [src/database.js](file:///c:/Users/ASUS/Desktop/HabbitTracker/src/database.js) to leverage `Promise.all` across email field query and direct document key reads.
4. **Event Delegation Dispatcher**:
   - Added a centralized `document.addEventListener('click', ...)` dispatcher in [index.html](file:///c:/Users/ASUS/Desktop/HabbitTracker/index.html) and [app/src/main/assets/index.html](file:///c:/Users/ASUS/Desktop/HabbitTracker/app/src/main/assets/index.html) handling `data-action` attributes (`toggle-habit`, `edit-habit`, `delete-habit`, `save-habit-edit`, `cancel-habit-edit`, `add-habit`, `open-alarm`, `toggle-task`, `edit-task`, `delete-task`, `save-task-edit`, `cancel-task-edit`, `export-backup`, `import-backup`, `close-modal`), migrating habit and task cards away from inline `onclick` attributes.

## Consequences
- Guaranteed zero unhandled promise rejections crashing the Express process or hanging client requests.
- Prevented unauthorized session persistence after credentials or account lifecycle state changes.
- Maintained exact byte-identical integrity between `index.html` and `app/src/main/assets/index.html`.
