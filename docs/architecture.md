# System Architecture: HabitTracker (As-Is State)

**Document Version:** 1.0.0  
**Status:** Current State Baseline  
**Date:** 2026-10-01  
**Author:** Senior Product Engineering Assessment  

---

## 1. Current System Component Diagram

The diagram below reflects the current architectural reality across the frontend surfaces, the Express backend, persistence engines, authentication flows, and external cloud services.

```mermaid
flowchart TB
    subgraph Client_Surfaces ["Client Surfaces"]
        direction TB
        subgraph Web_PWA ["Web PWA (Vanilla JS)"]
            HTML_WEB["index.html / login.html\n(558 KB Monolith)"]
            SW["sw.js (Service Worker)\nCache Storage"]
            LOCAL_STORE["Client Storage\nlocalStorage & IndexedDB Vault"]
            HTML_WEB --- SW
            HTML_WEB --- LOCAL_STORE
        end

        subgraph Android_App ["Android Native Container (Kotlin)"]
            MAIN_ACT["MainActivity.kt\n(WebViewAssetLoader)"]
            ASSETS["app/src/main/assets/\n(Byte-identical web mirror)"]
            MAIN_ACT --- ASSETS
        end
    end

    subgraph Backend_Gateway ["Express Backend Gateway (Node.js on Render)"]
        direction TB
        SERVER["server.js (Monolithic API Controller)"]
        MIDDLEWARE["Security Middlewares\n- Helmet, CORS, RateLimiter\n- requireAuth (Session Verifier)\n- Zod Request Validators\n- Error Masking Handler"]
        MODULES["API Endpoints\n- /api/auth/*\n- /api/sync\n- /api/friends/*\n- /api/backup\n- /api/ai/coach\n- /api/admin/*"]
        SERVER --- MIDDLEWARE
        MIDDLEWARE --- MODULES
    end

    subgraph External_Auth ["Identity & External Integrations"]
        DRIVE["Google Drive API\nPrivate app-data backup authorization"]
        GEMINI["Google Gemini AI API\n(GEMINI_MODEL, default: gemini-2.5-flash)\nHeader Auth (x-goog-api-key) + 15s Timeout\nFallback: Rule-Based Engine (degraded: true)"]
    end

    subgraph Persistence_Layer ["Unified Database Engine (src/database.js)"]
        direction TB
        ADAPTER["DatabaseAdapter\n(Mode: firestore vs async-local)"]
        
        subgraph Production_DB ["Production Path"]
            FS_ADMIN["Firebase Admin SDK"]
            FIRESTORE[("Google Cloud Firestore\nProduction Database\n(users, sessions, activity, friends, backups)")]
            RULES["firestore.rules\n(Client-side Security Rules)"]
            FS_ADMIN --> FIRESTORE
            FIRESTORE --- RULES
        end

        subgraph Dev_Fallback ["Local Fallback Path"]
            MEM_CACHE["In-Memory Map Cache\n(Write Queue Engine)"]
            LOCAL_FILE[("data/db.json\nAtomic Disk File")]
            MEM_CACHE --> LOCAL_FILE
        end

        ADAPTER -->|DB_STORAGE_MODE=firestore| FS_ADMIN
        ADAPTER -->|DB_STORAGE_MODE=local / fallback| MEM_CACHE
    end

    subgraph Dormant_Artifacts ["Dormant / Deprecated Folders"]
        HABBIT_DUP["habbit-tracker/\n(Deprecated Firebase Functions Scaffold)"]
        SCRATCH["scratch/\n(14 Ad-hoc Verification Scripts)"]
        DATACONNECT["dataconnect/ & functions/\n(Unused experimental stubs)"]
    end

    %% Client to Backend Connections
    HTML_WEB -->|HTTPS / REST API| SERVER
    ASSETS -->|WebView Bridge / REST API| SERVER
    BRIDGE -->|Native Intent| GIS

    %% Backend to External & DB
    MODULES -->|Token Verify| GIS
    MODULES -->|POST generateContent| GEMINI
    MODULES -->|CRUD Operations| ADAPTER

    classDef prod fill:#e8f5e9,stroke:#2e7d32,stroke-width:1.5px,color:#1b5e20;
    classDef dev fill:#fff8e1,stroke:#f57f17,stroke-width:1.5px,color:#e65100;
    classDef retired fill:#ffebee,stroke:#c62828,stroke-width:1.5px,color:#b71c1c;

    class HTML_WEB,SW,LOCAL_STORE,MAIN_ACT,ASSETS,SERVER,MIDDLEWARE,MODULES,FS_ADMIN,FIRESTORE,RULES,GIS prod;
    class MEM_CACHE,LOCAL_FILE dev;
    class HABBIT_DUP,SCRATCH,DATACONNECT retired;
```

---

## 2. Component Health, Status & Lifecycle Assessment

| Component | Path / Location | Current Role | Lifecycle Classification | Detailed Assessment & Action Plan |
| :--- | :--- | :--- | :--- | :--- |
| **Web PWA** | `index.html`, `login.html`, `sw.js` | Primary UI, local habit state engine, offline caching | **Production-Ready (Needs Refactor)** | Highly functional, responsive, and dependency-free. However, maintaining a single 558 KB file with embedded CSS and JS creates high cognitive load and code churn risk. |
| **Android WebView App** | `app/src/main/` | Native Android wrapper with asset loader | **Production-Ready** | Clean implementation using AndroidX `WebViewAssetLoader and back navigation callbacks. |
| **Express Backend** | `server.js` | REST API, authentication, validation, rate limiting | **Production-Ready (Single-Instance)** | Well hardened with Helmet, strict CORS, Zod schema validation, sanitized error logging, and constant-time secret checks. Runs on a single Render instance; billing-critical AI quotas (`_usage`), webhook idempotency IDs (`_webhook_events`), and per-account login throttling (`_login_attempts`) are persisted in Firestore/db.json. Per-IP burst rate limiting (`rateLimitBuckets`) and admin sessions (`activeAdminSessions`, default 4h expiry via `ADMIN_SESSION_EXPIRY_HOURS`) remain in-memory for cheap abuse protection and low latency; they reset on restart and would require a shared store (Firestore/Redis) if horizontally scaled. |
| **Database Adapter (Firestore Mode)** | `src/database.js` | Production persistence abstraction | **Production-Ready** | Uses official `firebase-admin` SDK; manages collections (`users`, `sessions`, `activity`, `friends`, `backups`, `_usage`, `_webhook_events`, `_login_attempts`) properly. `POST /api/backup` enforces a 900 KB serialized payload ceiling (HTTP `413 BACKUP_TOO_LARGE`) to stay safely below Firestore's 1 MiB document limit. |
| **Database Adapter (Local Mode)** | `src/database.js` (`async-local`) + `data/db.json` | In-memory cache + atomic file write fallback | **Dev-Only** | Excellent for zero-config offline hacking, but **unsafe for production** due to concurrency bottlenecks and ephemeral storage resets. |
| **Gemini AI Habit Coach** | `POST /api/ai/coach` | Behavioral habit coaching | **Production-Ready (Hybrid)** | Calls the configured `GEMINI_MODEL` (default `gemini-2.5-flash`) with `x-goog-api-key` header auth, separate `systemInstruction`, sanitized habit names (max 20 x 60 chars), and a 15s `AbortController` timeout; falls back to the offline behavioral engine with `degraded: true` on failure. |
| **Duplicate `habbit-tracker/` Folder** | `c:\Users\ASUS\Desktop\HabbitTracker\habbit-tracker\` | Inactive Firebase Functions boilerplate | **Should Be Retired (DELETE)** | Contains a duplicate `.eslintrc.js`, stale `package.json`, and empty stubs marked with `DEPRECATED.md`. It causes confusion for developers and IDEs. |
| **`scratch/` Directory** | `c:\Users\ASUS\Desktop\HabbitTracker\scratch\` | Historical ad-hoc verification scripts | **Dev-Only (Retire or Gitignore)** | 14 ad-hoc testing scripts (`verify_e2e_api.js`, `test_profile_api.js`). These are not wired into `npm test` or CI. Should be moved to `test/manual/` or added to `.gitignore`. |
| **Firebase Data Connect Stubs** | `dataconnect/`, `src/dataconnect-generated/` | Unused PostgreSQL Data Connect config | **Should Be Retired (DELETE)** | Leftover from an experimental trial with Firebase Data Connect (SQL). Conflicts with the core Firestore architecture. |
| **Cloud Functions Folder** | `functions/` | Genkit experimental TypeScript functions | **Dev-Only / Candidate for Retirement** | Not connected to the Render backend; unused in production. |

---

## 3. Top 3 Riskiest Architectural Decisions

### Risk 1: Monolithic Frontend & Manual Asset Duplication (`index.html` $\leftrightarrow$ `app/assets/`)
* **The Decision**: Building the entire client UI as a monolithic ~10,500-line `index.html` file (~558 KB) combining DOM, styles, and logic, then maintaining a byte-identical copy in `app/src/main/assets/index.html`.
* **Why It Is Risky**:
  1. **Dual-Surface Blast Radius**: Every feature, bug fix, or style tweak in `index.html` requires running a sync script. If a developer edits `index.html` and forgets to sync, or makes a syntax error, both the web PWA and the Android release break in lockstep.
  2. **Zero Modular Encapsulation**: A single namespace collision or unhandled client-side runtime exception in one section (e.g. social leaderboard rendering) can crash the habit checkbox loop or backup engine.
  3. **Diff & Merge Hell**: Concurrent Git branches modifying different features in `index.html` inevitably result in massive Git merge conflicts across thousands of tightly coupled lines.

### Risk 2: Split-Brain Dual-Engine Persistence (`src/database.js`)
* **The Decision**: Building a custom ~1,130-line in-memory database engine that tries to mimic Cloud Firestore collections, queries, and document lifecycles using JavaScript `Map` structures and atomic writes to `data/db.json`.
* **Why It Is Risky**:
  1. **Silent Production Fallback to Ephemeral Disk**: In `src/database.js`, if Firestore initialization fails due to a missing or expired service account key, the adapter logs a warning and silently falls back to `async-local` (`data/db.json`). On cloud hosts like Render, the disk is ephemeral. When Render restarts the container (daily or upon new deploys), **all user data written to `db.json` is permanently obliterated**.
  2. **Semantic Divergence**: Firestore and the in-memory `db.json` handle queries, field filtering, and concurrency differently. An integration test that passes against `db.json` provides zero guarantee that complex Firestore queries (e.g., array operations, security rules) will succeed in production.

### Risk 3: Dual Identity & Session Layer Disconnect
* **The Decision**: Operating custom server-issued cryptographic session tokens (`crypto.randomBytes(32)`) in Express alongside Firebase Auth tokens and Google OAuth ID tokens.
* **Why It Is Risky**:
  1. **Direct Firestore Access vs Server Proxying**: Firestore Security Rules (`firestore.rules`) strictly require a Firebase Auth token (`request.auth.uid`). However, the Web and Android clients authenticate with Express using custom bearer session tokens. This forces 100% of database traffic through the Express server using the Firebase Admin SDK (which bypasses security rules entirely).
  2. **Security Rules Drift**: Because the backend uses the Admin SDK (privileged bypass), `firestore.rules` are not actually enforced during standard app operations—they only apply if a client attempts to connect directly to Firestore via the client SDK. If the client SDK is never used directly, the extensive security rules in `firestore.rules` are largely dormant during production execution.

---

## 4. Evaluation: Should the Hybrid `db.json` + Firestore Setup Be Simplified?

### Verdict: **YES. Simplify Immediately.**

### Analysis & Technical Justification

1. **The Ephemeral Hosting Hazard**:
   HabitTracker is deployed to **Render**. Render web services have an **ephemeral filesystem**. Any reliance on `db.json` in production or staging environments guarantees silent data loss upon container recycle or zero-downtime deployment.

2. **The Maintenance Tax of Emulating Firestore**:
   `src/database.js` currently devotes ~800 lines of complex boilerplate to:
   - Managing an in-memory queue (`this.writeQueue`)
   - Re-implementing Firestore array operations (`arrayUnion`, `arrayRemove`)
   - Emulating document reads, updates, and collection iteration
   - Implementing dirty-checking and JSON file serialization
   
   Every new schema field or query pattern must be implemented twice: once for Firestore and once for the local JSON engine.

3. **The Solution: Standardize on the Firebase Local Emulator Suite**:
   Instead of writing custom database engines in JavaScript:
   - Use the official **Google Cloud Firestore Emulator** (`firebase emulators:start --only firestore`).
   - The emulator runs natively, locally, and offline.
   - It executes the exact same query syntax, transactions, and security rules as production Firestore.
   - It eliminates the risk of behavioral divergence between development and production.

### Recommended Target Architecture for Database

```
+------------------------------------------------------------------------+
|                     TARGET DATABASE ARCHITECTURE                       |
+------------------------------------------------------------------------+
|                                                                        |
|  [ Environment ]                   [ Persistence Target ]              |
|                                                                        |
|  Production (Render)  ───────────> Cloud Firestore (Live GCP)          |
|                                    - Enforce DB_STORAGE_MODE=firestore |
|                                    - CRASH on boot if credentials fail |
|                                    - NO silent local fallback          |
|                                                                        |
|  CI & Local Dev / Tests ─────────> Firestore Local Emulator            |
|                                    - FIRESTORE_EMULATOR_HOST=localhost |
|                                    - 100% identical query semantics    |
|                                    - Zero custom emulator code to maintain|
|                                                                        |
+------------------------------------------------------------------------+
```

### Actionable Roadmap for Simplification
1. **Enforce Strict Boot Failures in Production**:
   Update `src/database.js` so that in production (`NODE_ENV=production` or `RENDER=true`), failing to connect to Firestore immediately throws a fatal exception rather than falling back to `data/db.json`.
2. **Retire Inactive Scaffolding**:
   Delete `habbit-tracker/`, `dataconnect/`, and clean up `scratch/` to prevent IDE confusion and maintain repository hygiene.
3. **Graduate Tests to Emulator**:
   Configure `test:store` and `test` to run against `FIRESTORE_EMULATOR_HOST` when available, deprecating the dual-code maintenance burden in `src/database.js`.

---

*This document serves as the technical review baseline for future refactoring and architectural decision records (ADRs).*
