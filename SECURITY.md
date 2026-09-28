# Security Policy & Secret Rotation Guide

## 1. Overview
This project has undergone a senior security audit and hardening process. The server enforces strict validation on startup: in production (`NODE_ENV=production`), the application **refuses to boot** if critical secrets are missing, less than 16 characters, or match insecure defaults.

---

## 2. Secrets Requiring Manual User Rotation
Because repository history and local environment files might have contained sensitive credentials, you **must manually rotate** the following keys before deploying to production:

| Secret Name | Location / Service | Action Required |
| :--- | :--- | :--- |
| **Google OAuth Client Secret** | [Google Cloud Console](https://console.cloud.google.com/apis/credentials) | Rotate `GOOGLE_CLIENT_SECRET`. Regenerate client secrets for OAuth 2.0 Web Client `365378782048-q4e8...`. |
| **Gemini AI API Key** | [Google AI Studio](https://aistudio.google.com/app/apikey) | Revoke previous key `AQ.Ab8...` and generate a new key. Restrict it to Gemini 2.5 Flash API calls. |
| **Firebase API Key Restrictions** | [Google Cloud Console > Credentials](https://console.cloud.google.com/apis/credentials) | Add API restrictions to `FIREBASE_API_KEY`: restrict to Cloud Firestore API, Identity Toolkit API, and Token Service API. Restrict application to your web domain (e.g. `*.firebaseapp.com`, custom domain) and Android package (`com.example.habittracker`) with your release SHA-1 fingerprint. |
| **Session Secret (`SESSION_SECRET`)** | Server Host Environment (`.env`) | Generate a fresh 64-character random hex string: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`. Set in host environment variables. |
| **Admin Password (`ADMIN_PASSWORD`)** | Server Host Environment (`.env`) | Replace `secret123` with a strong passphrase containing at least 16 alphanumeric & symbol characters. |
| **Payment Webhook Secret (`PAYMENT_WEBHOOK_SECRET`)** | Server Host & Payment Gateway Dashboard | Generate a cryptographically random secret (e.g. `openssl rand -hex 24`) and register it with your payment gateway's webhook settings. |
| **Android Release Keystore** | Local machine / CI Secret Vault | Ensure `habbittracker-release.jks` and `keystore.properties` are NEVER committed to git. Keep a secure backup in a password manager or cloud key vault. |

---

## 3. Environment Variable Requirements (Production)
In production (`NODE_ENV=production`), the backend verifies the following variables on startup:

- `ADMIN_PASSWORD`: Minimum 16 characters, cannot be a default (e.g., `secret123`, `admin`, `password`).
- `SESSION_SECRET`: Minimum 16 characters (recommended 64 hex characters).
- `PAYMENT_WEBHOOK_SECRET`: Minimum 16 characters.
- `CORS_ORIGIN`: Must be an explicit comma-separated list of allowed origins (e.g. `https://habittracker.app,https://admin.habittracker.app`). Wildcard `*` is blocked in production.

---

## 4. Protected Files (.gitignore)
The following files are strictly ignored and must never be committed:
- `**/.env`, `**/*.env`, `**/.env.*.local`
- `**/*.jks`, `*.jks`, `**/*.keystore`
- `keystore.properties`, `**/keystore.properties`
- `local.properties`, `**/local.properties`
- `**/data/db.json` and backup/temp files
- `*serviceAccountKey*.json`, `**/*serviceAccountKey*.json`

---

## 5. Firebase Admin SDK Architecture & Service Account Initialization

### 5.1 How Firebase Admin is Initialized
The backend initializes `firebase-admin` in two locations depending on functionality:

1. **`server.js` (Token Verification & Identity Proof)**:
   - Used for authenticating Google Sign-In (`POST /api/auth/google`) and verifying identity during offline account sync (`POST /api/auth/sync-offline-account`).
   - Uses `initializeApp({ projectId, credential: cert(...) })`.
   - **ID Token Verification Mode**: If only `FIREBASE_PROJECT_ID` (or `GOOGLE_PROJECT_ID`) is provided, `firebaseAdminAuth.verifyIdToken(idToken)` cryptographically checks the token signature against Google's public JWKS certificates (`https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com`). No private key is required solely to verify user ID tokens.
   - **Full Admin Mode**: If `FIREBASE_SERVICE_ACCOUNT_KEY` or `GOOGLE_APPLICATION_CREDENTIALS` is present, it is parsed via `cert()` for full privileged Admin operations.

2. **`src/database.js` (Backend Cloud Firestore Engine)**:
   - Used when the database runs in Cloud Firestore mode (`mode: 'firestore'`) rather than the local asynchronous JSON engine.
   - Requires a valid service account credential to connect and bypass client security rules.

### 5.2 Environment Variables Required

| Variable | Required For | Format / Value | Description |
| :--- | :--- | :--- | :--- |
| `FIREBASE_PROJECT_ID` (or `GOOGLE_PROJECT_ID`) | Token verification & Firestore | `habbittracker-13150` (string) | Specifies the Firebase/GCP Project ID to validate token `aud` and `iss` claims. |
| `FIREBASE_SERVICE_ACCOUNT_KEY` | Server Firestore DB & privileged admin ops | File path OR raw JSON string | Path to service account JSON (e.g. `./config/serviceAccountKey.json`) OR the inline JSON content itself. |
| `GOOGLE_APPLICATION_CREDENTIALS` | Alternative standard GCP credential path | File path | Path to service account JSON file, standard across Google Cloud SDKs. |

### 5.3 How to Generate and Configure the Service Account
1. Open the [Firebase Console](https://console.firebase.google.com/).
2. Select your project (`habbittracker-13150`).
3. Click the gear icon next to Project Overview > **Project settings**.
4. Go to the **Service accounts** tab.
5. Click **Generate new private key**, then confirm by clicking **Generate key**.
6. Save the downloaded `.json` file securely:
   - **Local development**: Save to `./config/serviceAccountKey.json` and set `FIREBASE_SERVICE_ACCOUNT_KEY=./config/serviceAccountKey.json` in your `.env`. (Make sure it is ignored in `.gitignore`).
   - **Production deployment (Cloud Run, Render, Railway, Fly.io, Heroku)**: Set `FIREBASE_SERVICE_ACCOUNT_KEY` as an environment secret containing the full raw JSON string, or use Google Application Default Credentials (ADC) if deployed inside Google Cloud.

---

## 6. Production Data Storage: Cloud Firestore Single Source of Truth

### 6.1 Architectural Analysis: The Split-Brain Problem
Previously, the codebase suffered from a partial split-brain architecture:
- Server routes (`login`, `sync`, `backup`) used `dbAdapter` which partially connected to Firestore when credentials existed, but other routes (friends, nudges, messages, challenges, user profile) relied on legacy `readDB()` / `writeDB()` touching `data/db.json`.
- The web and Android clients established direct real-time Firestore listeners (`onSnapshot`) on `/users/{username}` and `/nudges` (`where('toUid', '==', auth.uid)`).

### 6.2 Evaluation: Cloud Firestore vs. PostgreSQL
We evaluated Cloud Firestore against PostgreSQL as the single source of truth:

| Criteria | Cloud Firestore (Selected) | PostgreSQL |
| :--- | :--- | :--- |
| **Real-Time Client Sync** | **Native out-of-the-box**: Browser & Android use `onSnapshot` for instant nudge delivery and live streak updates. | **Requires extra infrastructure**: Would need a custom WebSocket server (Socket.io), Redis pub/sub, or Supabase realtime container. |
| **Identity & Auth Synergy** | **Native integration**: Firebase Auth ID tokens, Google OAuth, and Admin SDK already share the same project (`habbittracker-13150`) and cryptographic security rules. | **Disconnected**: Requires duplicating user tables, custom JWT verification pipelines, and row-level security (RLS) policies. |
| **Data Model Fit** | **Native document maps**: Habits, completion matrices, daily tasks, and flexible backup snapshots map directly to Firestore documents and subcollections without schema friction. | **Relational impedance mismatch**: Requires extensive JSONB wrappers or relational normalization with schema migration tooling (`flyway`/`knex`). |
| **Operational Simplicity** | **Zero server management**: Fully managed serverless datastore with automatic scaling, global replication, and high availability. | **Infrastructure overhead**: Requires provisioning Cloud SQL / RDS instances, VPC peering, SSL certificates, connection poolers, and maintenance windows. |

**Verdict**: Cloud Firestore is overwhelmingly simpler, safer, and better aligned with this codebase. `data/db.json` is preserved strictly as an optional, zero-dependency adapter for offline local development (`DB_STORAGE_MODE=local`).

---

## 7. Zero-Data-Loss Migration & Rollback Plan

### 7.1 Automated Pre-Migration Backup Guarantee
Before ANY write operation is performed against Cloud Firestore, `scripts/migrate-database.js` automatically creates an immutable, timestamped backup:
```bash
data/backups/db-backup-<timestamp>.json
```
The script verifies that the backup file exists and has non-zero size before proceeding. The backup directory is excluded from version control in `.gitignore`.

### 7.2 Dry-Run Mode
Always preview planned operations before executing them against production:
```bash
node scripts/migrate-database.js --target=firestore --dry-run
```
Dry-run validates all user records, passwords, active sessions, backups, and message threads, reporting exact document counts without making any writes.

### 7.3 Idempotent Live Migration
Run the live migration:
```bash
node scripts/migrate-database.js --target=firestore
```
The script batches operations in chunks of <= 400 documents and uses `docRef.set(..., { merge: true })`. This guarantees idempotency: re-running the migration is 100% safe and will not duplicate or overwrite newer data.

### 7.4 Instant Rollback Plan

If an unexpected issue arises in production after switching to Firestore:

**Option A — Rollback via migration script (recommended)**
```bash
# Pull all data from Firestore back to data/db.json, then switch mode
node scripts/migrate-database.js --target=local
```
The script creates a timestamped pre-rollback backup of the current `data/db.json` automatically.

**Option B — Manual restore from backup (PowerShell)**
```powershell
# 1. Find the timestamped backup file in data\backups\ and copy it back:
Copy-Item data\backups\db-backup-<exact-timestamp>.json data\db.json

# 2. In your .env (or host environment vars), set:
#    DB_STORAGE_MODE=local
# In PowerShell you CANNOT use KEY=value syntax. Use:
$Env:DB_STORAGE_MODE = "local"   # for the current shell session
# or set it as a permanent user environment variable:
[System.Environment]::SetEnvironmentVariable('DB_STORAGE_MODE','local','User')

# 3. Restart the server
npm start
```

**Note**: `<exact-timestamp>` must be the actual filename from `data\backups\` — never use angle-bracket placeholders literally in PowerShell.

4. **Verification**: The server will immediately boot using the local asynchronous engine (`data/db.json`) with zero downtime and zero data loss.


---

---

## 8. Step-by-Step Production Deployment Checklist

> **Critical ordering rule**: `uid` backfill MUST complete before deploying Firestore rules.
> The rules require `resource.data.uid == request.auth.uid`; any doc without `uid` will be locked out.

Follow this checklist in exact sequence:

- [ ] **Step 1: Set Production Secrets in Environment**
  - Set `NODE_ENV=production`
  - Set `ADMIN_PASSWORD` (>= 16 chars, unique)
  - Set `SESSION_SECRET` (64-character random hex: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`)
  - Set `PAYMENT_WEBHOOK_SECRET`
  - Set `CORS_ORIGIN` to your explicit production domain(s)
  - Set `DB_STORAGE_MODE=firestore`
  - Set `FIREBASE_PROJECT_ID=habbittracker-13150`
  - Set `FIREBASE_SERVICE_ACCOUNT_KEY` to service account JSON file path or raw JSON string
  - Set `GOOGLE_APPLICATION_CREDENTIALS` (alternative)

- [ ] **Step 2: Backup production db.json** (zero-data-loss guarantee)
  ```bash
  # The migration script will also auto-create a timestamped backup,
  # but create a manual copy first as extra insurance:
  Copy-Item data\db.json data\db-manual-backup.json
  ```

- [ ] **Step 3: Dry-run migration — verify counts before writing**
  ```bash
  node scripts/migrate-database.js --target=firestore --dry-run --backfill-uid --exclude-pattern=test_,apitest_
  ```
  Verify the planned user count, session count, backup count. Zero writes are made.

- [ ] **Step 4: Live migration — write users/sessions to Firestore**
  ```bash
  node scripts/migrate-database.js --target=firestore --backfill-uid --exclude-pattern=test_,apitest_
  ```
  Verify output: auto-backup created in `data/backups/`, users split into `/users` (public) + `/_private` (private), sessions stored as SHA-256 hashes.

- [ ] **Step 5: Backfill uid for ALL existing Firestore docs** ← MUST be before rules deploy
  ```bash
  node scripts/migrate-database.js --target=firestore --backfill-uid
  ```
  Idempotent; only writes `uid` where it is missing. Confirm 0 docs remain without `uid` by checking the Firestore console.

- [ ] **Step 6: Run all automated verification test suites**
  ```bash
  npm test              # Security audit & local adapter (32 tests)
  npm run test:rules    # Firestore rules emulator (11 tests, includes migration split + privilege-escalation)
  npm run test:store    # End-to-end Firestore store (6 tests)
  ```
  All 49 tests must pass with exit code 0 before proceeding.

- [ ] **Step 7: Deploy server application & sync web assets**
  - Deploy Node.js server (Cloud Run, Railway, Render, etc.).
  - Sync HTML to Android assets (must be byte-identical):
    ```powershell
    Copy-Item index.html app\src\main\assets\index.html -Force
    Copy-Item login.html app\src\main\assets\login.html -Force
    # Verify SHA-256 hashes match:
    Get-FileHash index.html,app\src\main\assets\index.html,login.html,app\src\main\assets\login.html -Algorithm SHA256
    ```

- [ ] **Step 8: Deploy hardened Firestore Security Rules** ← after uid backfill (Step 5)
  ```bash
  firebase deploy --only firestore:rules
  ```
  Rules enforce:
  - `/users/{userId}`: client writes ONLY `fullName, photo, bloodGroup, habits, activity, habitHistory` (diff-checked via `hasOnly`).
  - `plan, friends, friendRequests, uid, passwordHash, password` are **unwritable by clients**.
  - `/_private/{userId}`: 100% denied to all client reads and writes.
  - `/sessions/{tokenHash}`: 100% denied — tokens stored as SHA-256 hashes.
  - `/nudges/{nudgeId}`: `from == auth.uid`, no self-nudge, emoji <= 10 chars.

- [ ] **Step 9: Smoke test live production endpoints**
  - Test registration and login (`POST /api/auth/login`).
  - Test habit sync (`GET /api/sync`).
  - Send a friend request + nudge between two test accounts.
  - Verify Firestore console:
    - `/users/{user}` has NO `friends`, `password`, `passwordHash`, `friendRequests`.
    - `/_private/{user}` has `friends`, `password` — NOT readable from browser.
    - `/sessions/{hash}` — token key is a 64-char hex hash, not a raw token.

- [ ] **Step 10: Verify privilege escalation is blocked in production**
  - Attempt to update `plan` field via Firestore client SDK from the browser console: must return PERMISSION_DENIED.
  - Attempt to `db.collection('_private').doc('youruser').get()` from the browser: must return PERMISSION_DENIED.
  - Attempt to write `friendRequests` to another user's doc: must return PERMISSION_DENIED.

- [ ] **Step 11: Optional — validate rollback path**
  ```bash
  node scripts/migrate-database.js --target=local --dry-run
  ```
  Confirm the rollback can restore Firestore data to db.json without errors.

---

## 9. Data Architecture: Public vs Private Firestore Collections

| Collection | Who can read/write | Data stored |
|:---|:---|:---|
| `/users/{username}` | Owner (authenticated, uid matches) | `fullName, photo, bloodGroup, plan, habits, activity, uid, email` |
| `/_private/{username}` | **Nobody (Admin SDK only)** | `password, passwordHash, friends, friendRequests, role, isAdmin` |
| `/sessions/{tokenHash}` | **Nobody (Admin SDK only)** | `username, createdAt, expiresAt` (keyed by SHA-256 of token) |
| `/nudges/{nudgeId}` | Sender (write), Recipient (read) | `from, to, toUid, emoji` |
| `/backups/{username}` | Owner (read only, Admin writes) | Full habit backup payload |
