# Contributing to HabbitTracker

Thank you for contributing to HabbitTracker. Follow the guidelines below to keep web, backend, Firestore rules, and Android assets consistent and safe.

## Prerequisites & Setup

- **Node.js:** `>= 20` (`package.json` `engines.node`)
- **Java 17 + Firebase CLI** *(optional, required only for `npm run test:rules` and `npm run test:store`)*

```bash
git clone <your-repo-url>
cd HabbitTracker
npm ci
cp .env.example .env
# Set DB_STORAGE_MODE=local in .env for zero-dependency local dev
npm start
```

## Branching & Commit Conventions

- Create a feature/fix branch from `main` (for example: `feat/habit-tags`, `fix/nudge-badge`, `docs/readme-master`). Never commit directly to `main`.
- Use **Conventional Commits** (`feat(...)`, `fix(...)`, `security(...)`, `docs(...)`, `test(...)`, `chore(...)`).

## Project Engineering Rules

1. **Secrets:** Never commit secrets, `.env`, service account JSONs, or `.jks`/`.keystore` files. Pre-commit hooks run `scripts/scan-secrets.js`.
2. **Backend Endpoints:** Every new or updated route needs `.strict()` Zod validation, `requireAuth` / `requireAdmin` where appropriate, and automated tests.
3. **Firestore Rules:** Any change to `firestore.rules` must include emulator tests in `test/firestore-rules.test.js`.
4. **Strict CSP:** No inline `<script>`, `<style>`, or `on*=` attributes in HTML/JS templates. Use `data-action` delegation and external `js/` / `css/` files.
5. **Web ↔ Android Asset Sync:** After any frontend change (`index.html`, `login.html`, `css/`, `js/`, `sw.js`, `manifest.json`), run:
   ```bash
   npm run sync:android
   npm run check:sync
   ```
   and bump the cache version in `sw.js`.
6. **Architecture Decisions:** Document non-trivial architectural changes under `docs/decisions/NNNN-title.md`.

## Verification Checklist Before Opening a PR

- `npm run check:sync` passes (all 10 synced web/Android files byte-identical)
- `npm test` passes with zero failures
- `npm run test:rules` and `npm run test:store` pass (if Firestore rules/database code changed)
- `npm audit --omit=dev --audit-level=high` passes cleanly
