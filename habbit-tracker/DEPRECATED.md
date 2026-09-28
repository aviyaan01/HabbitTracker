# DEPRECATION NOTICE: `habbit-tracker/` Directory

**Status: DEPRECATED / INACTIVE**

### Architecture Clarification
- The **LIVE BACKEND** for this project is root `server.js` (managed by root `package.json`).
- Root `server.js` serves all Express REST API endpoints (`/api/auth/*`, `/api/friends/*`, `/api/habits/*`, `/api/backup`, `/api/admin/*`, `/api/payments/*`), handles PWA static hosting, and interfaces with `src/database.js`.
- The `habbit-tracker/` folder was generated as an initial Firebase Functions scaffolding containing only boilerplate comments, and is **NOT** used by the web app, Android app, or deployment pipelines.

Do not deploy or modify `habbit-tracker/` unless migrating backend endpoints to Firebase Functions V2 in the future.
