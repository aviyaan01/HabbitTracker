# Decision 0008: Restrict Static File Serving to Explicit Public Asset Allowlist

## Status
Accepted

## Context
Previously, [server.js](file:///c:/Users/ASUS/Desktop/HabbitTracker/server.js) mounted `app.use(express.static(__dirname));`, which exposed the entire repository root directory over HTTP. Although Express ignores dotfiles by default, every non-dotfile in the repository returned HTTP 200 to unauthenticated clients, including:
- Backend source code (`/server.js`, `/src/database.js`, `/scripts/*`)
- Local database fallback (`/data/db.json`, containing user accounts, bcrypt password hashes, and active session tokens)
- Security rules and Firebase config (`/firestore.rules`, `/app/google-services.json`)
- Project metadata, tests, and documentation (`/package.json`, `/test/*`, `/docs/*`, `/CLAUDE.md`, `/README.md`)

Moving the frontend assets into a separate `public/` directory was considered, but rejected for this change because the Android Gradle `syncWebAssets` task and `npm run check:sync` depend on `index.html`, `login.html`, `sw.js`, and `manifest.json` remaining at the repository root.

## Decision
1. **Remove Blanket Static Root Serving**: Removed `app.use(express.static(__dirname));` from [server.js](file:///c:/Users/ASUS/Desktop/HabbitTracker/server.js).
2. **Explicit Public Asset Allowlist**: Replaced it with explicit `app.get(...)` routes backed by a `PUBLIC_STATIC_FILES` allowlist mapping only the required public web assets:
   - `/` and `/index.html` -> `index.html`
   - `/login` and `/login.html` -> `login.html`
   - `/admin.html` -> `admin.html`
   - `/privacy-policy.html` -> `privacy-policy.html`
   - `/sw.js` -> `sw.js` (served with `Content-Type: application/javascript; charset=utf-8` and `Cache-Control: no-cache` for PWA service worker registration and updates)
   - `/manifest.json` -> `manifest.json` (served with `Content-Type: application/manifest+json; charset=utf-8`)
   - `/icon-192.png` -> `icon-192.png`
   - `/icon-512.png` -> `icon-512.png`
3. **Default Deny (HTTP 404)**: Any path not explicitly allowlisted or matched by an API route falls through to HTTP 404.
4. **Regression Tests**: Added automated tests in [test/security.test.js](file:///c:/Users/ASUS/Desktop/HabbitTracker/test/security.test.js) (Step 20) verifying that all 10 allowlisted routes return HTTP 200 with expected `Content-Type` headers, and that sensitive/non-public paths (`/server.js`, `/src/database.js`, `/firestore.rules`, `/app/google-services.json`, `/package.json`, `/data/db.json`, `/CLAUDE.md`, `/test/security.test.js`, `/scripts/clear-test-data.js`, `/.env`, etc.) return HTTP 404.

## Consequences
- Source code, Firestore rules, local database files, scripts, tests, docs, and Android configuration files are no longer accessible over HTTP.
- All PWA assets (including `sw.js`, `manifest.json`, and app icons) continue to be served with proper MIME types and without moving files from the repo root.
- Android WebView asset sync (`npm run check:sync`) remains unaffected and byte-identical.
- Any new public static asset added in the future must be explicitly added to `PUBLIC_STATIC_FILES` in [server.js](file:///c:/Users/ASUS/Desktop/HabbitTracker/server.js).
