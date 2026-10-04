# HabitTracker

## What this product does
HabitTracker — a personal habit-tracking app with social accountability
(friends, nudges, leaderboard, challenges). Individual user accounts, not
team/organization accounts.

## Stack (do not change without asking)
- Backend: Node.js + Express (server.js)
- Database: Google Cloud Firestore (production), data/db.json (local dev fallback only)
- Auth: Custom username/password sessions (bcrypt) + Firebase phone auth and Firestore.
- Frontend: Vanilla JS PWA (index.html, login.html)
- Android: Kotlin WebView app loading the same web assets (app/src/main/assets/)
- Hosting: Render (backend)

## Rules
- Never commit secrets. All secrets in environment variables, documented in .env.example.
- Every new API endpoint needs: input validation (zod), requireAuth where needed, tests.
- Every Firestore rules change needs an emulator test in test/firestore-rules.test.js.
- Keep index.html and app/src/main/assets/index.html byte-identical after any web change
  (run the sync + sha256 check and show me the hashes).
- Run npm test, npm run test:rules, npm run test:store before saying a task is done.
- Ask before adding a new dependency.
- Never weaken an existing security control (CORS, Firestore rules, auth) without
  flagging it to me explicitly first.

## Commands
- Dev: npm start
- Test: npm test
- Rules test: npm run test:rules
- Store test: npm run test:store
- Migrate: node scripts/migrate-database.js

## Architecture decisions
Log every non-trivial decision in /docs/decisions/NNNN-title.md going forward.
