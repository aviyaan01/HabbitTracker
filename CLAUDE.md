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

## Commit conventions (Conventional Commits)
All commits MUST follow the Conventional Commits format:
```
<type>(<scope>): <short summary>

[optional body]
[optional footer(s)]
```

**Types:**
| Type | When to use |
|------|-------------|
| `feat` | New user-facing feature |
| `fix` | Bug fix |
| `chore` | Maintenance, dependency updates, CI config |
| `docs` | Documentation only |
| `refactor` | Code change with no behavior change |
| `test` | Adding or fixing tests |
| `perf` | Performance improvement |
| `security` | Security hardening (no functional change) |

**Scopes (optional but recommended):**
`auth`, `db`, `api`, `frontend`, `android`, `firestore`, `ci`, `deps`

**Examples:**
```
feat(api): add /api/habits/archive endpoint with zod validation
fix(db): prevent full collection scan in searchUsers
security(auth): enforce 16-char minimum on ADMIN_PASSWORD
chore(ci): add GitHub Actions workflow with Firestore emulator
docs(arch): update architecture.md with Firestore index audit
```

**Rules:**
- Summary line ≤ 72 characters, lowercase, no trailing period
- Breaking changes: add `!` after type (`feat!:`) and `BREAKING CHANGE:` in footer
- Reference issues with `Closes #N` or `Fixes #N` in the footer
- Never commit to `main` directly — open a PR

## CI / CD
- **CI:** `.github/workflows/ci.yml` runs on every push/PR
  - Stage 1: `npm test` (unit + integration, ~30 s)
  - Stage 2: `npm run test:rules` via Firebase emulator (Firestore rules)
  - Stage 3: `npm run test:store` via Firebase emulator (store integration)
- **Pre-commit hook:** `.husky/pre-commit` — secret scan + `npm test` before every commit
- **Required env vars in CI:** set as GitHub Actions repository secrets (see `.env.example`)

