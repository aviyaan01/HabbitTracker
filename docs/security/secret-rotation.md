# Secret History Scan & Rotation Plan

**Last full scan:** 2026-12-18 (729 commits across full git history, plus tracked files).

## 1. Git History Scan Results (Summary — No Secret Values Printed)

Scanned all 729 commits across `git log --all` with `scratch/scan-history.js` for:
- Google / Firebase API keys (`AIza...`)
- Google OAuth client secrets (`GOCSPX-...`)
- Stripe secret keys (`sk_live_...`, `rk_live_...`)
- OpenAI secret keys (`sk-...`, `sk-proj-...`)
- GitHub personal access tokens (`ghp_...`, `github_pat_...`)
- AWS access keys (`AKIA...`)
- PEM private key blocks (`-----BEGIN ... PRIVATE KEY-----`)
- Database connection URIs with embedded credentials
- Tracked sensitive files (`.env`, `google-services.json`, `serviceAccountKey.json`, `.jks`, `.keystore`, local `db.json` files)

### Findings
- **0 real production keys / private keys / live tokens** were found anywhere in git history.
- **2 hygiene findings in historical commits:**
  1. `fb3ce26e` — committed placeholder `app/google-services.json` (dummy values `AIzaSyB_HabbitTracker_Android_Key` and `a1b2c3d4...`). Removed in `522c83ba` and replaced with `app/google-services.json.example`.
  2. `6735b839..4fb5f45d` — ephemeral local test database file `test/test-app-flow-db.json` (subsequently deleted; test suite now uses isolated OS temp directories).

### Important Caveat
Git history was **NOT rewritten** (per policy). Because no live credentials were detected in git history, history rewrite is unnecessary unless a live credential was ever entered locally or shared outside git. If any key was ever exposed outside git, rotate it using the checklist below.

## 2. Production Secret Requirements (Updated)

In `NODE_ENV=production`, `server.js` fails closed on startup unless all core secrets meet minimum strength and are absent from the deny-list:

| Variable | Minimum Length | Purpose | Rotation Strategy |
|---|---|---|---|
| `SESSION_SECRET` | 32 chars | Session token hashing / fallback dev evidence | Rotate on compromise (invalidates/expires sessions if derived, or schedule outage window) |
| `PAYMENT_WEBHOOK_SECRET` (or `STRIPE_WEBHOOK_SECRET`) | 32 chars | Webhook HMAC verification | Update webhook secret in payment provider & Render atomically |
| `MESSAGE_EVIDENCE_KEY` | 32 chars | Separate AES-256-GCM key for `_message_evidence` | Zero-downtime rotation: move old key to `MESSAGE_EVIDENCE_KEY_PREV` (comma-separated) and set new `MESSAGE_EVIDENCE_KEY` |
| `ADMIN_PASSWORD` | 16 chars | Admin dashboard login | Rotate immediately in Render env + invalidate active admin sessions |

## 3. Rotation & Optional History Rewrite Procedure (If Ever Needed)

1. **Generate fresh random keys** (never reuse dev/example values):
   ```bash
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```
2. **Evidence key zero-downtime rotation:** set `MESSAGE_EVIDENCE_KEY=<new-key>` and `MESSAGE_EVIDENCE_KEY_PREV=<old-key>` until old 30-day `_message_evidence` records expire via `scripts/purge-deleted-accounts.js`.
3. **Optional git history scrub (ONLY with explicit repository owner approval + force-push coordination):**
   ```bash
   # Requires git-filter-repo installed locally
   git filter-repo --path app/google-services.json --invert-paths
   git filter-repo --path test/test-app-flow-db.json --invert-paths
   ```
   Rotate all secrets BEFORE/AFTER rewriting history and re-run `node scripts/scan-secrets.js --all`.
