# HabbitTracker Architecture & System Design

**Status:** Current Production Architecture  
**Stack:** Node.js (`>=20`) + Express `4.19.2` | Cloud Firestore (`firebase-admin` `14.5.0`) + Local JSON Fallback (`data/db.json`) | Vanilla JS PWA | Kotlin Android WebView (`WebViewAssetLoader`)

This document describes the live system architecture, data model, authentication/messaging flows, deployment topology, and security layers of **HabbitTracker**.

---

## 1. System Context

```mermaid
flowchart LR
    User["User (Mobile / Desktop)"]
    PWA["Web PWA (index.html, login.html, sw.js)"]
    Android["Android WebView App (MainActivity.kt)"]
    API["Express API Server (server.js on Render)"]
    FS["Cloud Firestore (Production DB)"]
    FA["Firebase Auth and Google Sign-In"]
    Gemini["Google Gemini API (AI Coach, Optional)"]

    User --> PWA
    User --> Android
    PWA -->|"HTTPS REST and SSE"| API
    Android -->|"HTTPS REST, SSE, and Credential Bridge"| API
    PWA -->|"Client SDK (Phone Auth, Nudge Listener)"| FA
    PWA -->|"Client SDK (Read Nudges)"| FS
    API -->|"Admin SDK"| FS
    API -->|"Verify ID Tokens"| FA
    API -->|"POST generateContent (x-goog-api-key)"| Gemini
```

> **Note:** Paid checkout gateways (Stripe / SSLCommerz / bKash) are currently **Planned / Beta-disabled**: `POST /api/upgrade` returns `403 GATEWAY_NOT_CONFIGURED`, while order/coupon/webhook plumbing is implemented and guarded server-side.

---

## 2. Container & Component Architecture

```mermaid
flowchart TB
    subgraph Client ["Client Surfaces (Byte-Identical Web & Android Assets)"]
        HTML["index.html / login.html / admin.html"]
        JS["js/app.js, js/auth.js, js/admin.js, guards"]
        CSS["css/app.css, css/login.css, css/admin.css"]
        SW["sw.js (habbittracker-v21) & manifest.json"]
        Local["localStorage & Audio Synthesizer"]
    end

    subgraph Express ["Express Gateway (server.js)"]
        SecMW["Helmet Strict CSP, CORS, Permissions-Policy, Depth/Proto Guard"]
        Limiters["Per-IP / Per-User Rate Limiters & Bcrypt Semaphore"]
        Validation["Zod .strict() Body/Query Validators"]
        AuthMW["requireAuth (SHA-256 Session) & requireAdmin"]
        Routes["Auth, Profile, Sync, Backup, Friends, Nudges, Messages, AI, Admin"]
        SSE["SSE Hub (/api/messages/events, Per-User/IP Caps)"]
    end

    subgraph Storage ["Unified Database Adapter (src/database.js)"]
        FSMode["Cloud Firestore (firebase-admin)"]
        LocalMode["Async In-Memory Cache -> data/db.json (Dev/Test)"]
    end

    subgraph Maintenance ["CLI & Scheduled Maintenance (scripts/)"]
        Purge["scripts/purge-deleted-accounts.js (30-Day Purge + Sessions)"]
        Scan["scripts/scan-secrets.js (.husky/pre-commit & CI)"]
    end

    Client -->|"HTTPS JSON + Bearer Token"| SecMW
    SecMW --> Limiters --> Validation --> AuthMW --> Routes
    Routes --> SSE
    Routes --> Storage
    Maintenance --> Storage
```

---

## 3. Authentication & Session Sequence

```mermaid
sequenceDiagram
    actor U as User
    participant C as Web PWA / Android App
    participant S as Express Server
    participant DB as DatabaseAdapter
    participant G as Google / Firebase Auth

    alt Password Login
        U->>C: Submit username + password
        C->>S: POST /api/auth/login
        S->>DB: Check _login_attempts lockout
        S->>DB: Fetch user + _private hash
        S->>S: bcrypt.compare (cost 12, semaphore)
        S->>DB: Create random 64-hex token (SHA-256 hashed at rest, 24h TTL)
        S-->>C: 200 { token, username, plan }
    else Google Sign-In
        U->>G: Sign in via GIS / Credential Manager
        G-->>C: Signed Google ID Token (credential)
        C->>S: POST /api/auth/google { credential }
        S->>G: Verify signature, aud (GOOGLE_CLIENT_ID), email_verified=true
        S->>DB: Match verified account or create user
        S->>DB: Create hashed session token (24h TTL)
        S-->>C: 200 { token, username, plan }
    end

    U->>C: Log out (this device or all devices)
    C->>S: POST /api/auth/logout or /api/auth/logout-all
    S->>DB: Delete session hash(es)
```

---

## 4. Direct Messaging & Real-Time Flow

```mermaid
sequenceDiagram
    actor A as Sender (Alice)
    actor B as Recipient (Bob)
    participant API as Express Messaging API
    participant DB as DatabaseAdapter
    participant SSE as SSE Event Stream

    B->>API: GET /api/messages/events (Authorization: Bearer)
    API-->>SSE: Register Bob stream (<=5/user, <=15/IP)

    A->>API: POST /api/messages { friendUsername, text, replyToId }
    API->>DB: Verify mutual friendship + append message + increment unread
    API-->>SSE: Push event: message.new to Alice & Bob
    API-->>A: 200 { message }

    B->>API: GET /api/messages/alice (?markRead=true)
    API->>DB: Return thread & reset unread counter for Bob
    API-->>B: 200 { messages, unreadCount: 0 }

    opt Edit (<=15m, max 10 edits) or Unsend (<=60m)
        A->>API: PATCH /api/messages/:id or DELETE /api/messages/:id?scope=everyone
        API->>DB: Update/tombstone text (+ AES-256-GCM _message_evidence on unsend)
        API-->>SSE: Push event: message.edited or message.deleted
    end
```

---

## 5. Data Model (Cloud Firestore Collections)

```mermaid
erDiagram
    users ||--|| _private : "1:1 public/private split"
    users ||--o{ sessions : "hashed tokenHash"
    users ||--o| backups : "max 900KB snapshot"
    users ||--o| userData : "sync payload"
    users ||--o{ nudges : "toUid notifications"
    users ||--o{ _login_attempts : "lockout counters"
    messages ||--o{ _message_evidence : "AES-256-GCM on unsend"
    _orders ||--o{ _webhook_events : "idempotent claims"
    _coupons ||--o{ redemptions : "per-user cap"

    users {
        string username PK
        string uid
        string fullName
        string plan
        array basic_habit_names
        map activity
        boolean isDeleted
    }
    _private {
        string username PK
        string passwordHash
        string email
        boolean emailVerified
        string pendingEmail
        array friends
        array friendRequests
        array pendingNudges
    }
    sessions {
        string tokenHash PK
        string username
        string createdAt
        string expiresAt
    }
    messages {
        string pairKey PK
        string lastMessage
        map unreadCounts
        string updatedAt
    }
    nudges {
        string id PK
        string from
        string to
        string toUid
        string emoji
        boolean read
    }
    backups {
        string username PK
        array habits
        map completions
        map dailyTasks
    }
```

Additional operational collections managed solely by `server.js` / `src/database.js`:
- `_usage`: persistent daily/monthly per-user and global AI Coach counters.
- `_admin_audit`: admin login, lockout, stats read, telemetry read, and moderation evidence access audit records.

---

## 6. Deployment & Asset Sync Pipeline

```mermaid
flowchart LR
    Repo["Git Repo (Root Web Assets)"]
    Sync["npm run sync:android & check:sync"]
    AndroidAssets["app/src/main/assets/ (Byte-Identical Copy)"]
    APK["Gradle Assemble (WebViewAssetLoader)"]
    Render["Render Web Service (Node.js + Express)"]
    Firestore["Google Cloud Firestore + Security Rules"]

    Repo -->|"Copy & SHA-256 Check"| Sync --> AndroidAssets --> APK
    Repo -->|"Deploy server.js + allowlisted static files"| Render
    Render -->|"Admin SDK (Service Account)"| Firestore
    APK -->|"HTTPS Origin: appassets.androidplatform.net"| Render
```

---

## 7. Defense-in-Depth Security Layers

```mermaid
flowchart TB
    L1["1. Edge & Transport: Helmet Strict CSP (no unsafe-inline scripts), HSTS, CORS Allowlist, Slowloris Timeouts"]
    L2["2. Input & Abuse Guards: Express 2MB Limit, JSON Depth <=10, Proto/Operator Guard, Zod .strict(), Rate Limiters"]
    L3["3. Identity & Access: bcrypt Cost-12 Semaphore, Account Lockouts, SHA-256 Hashed Sessions, requireAuth / requireAdmin"]
    L4["4. Data & Business Rules: Public/Private Split, Plan Limits, Bounds Validation, Deny-by-Default firestore.rules"]
    L5["5. Observability & Containment: Masked JSON Logger, /api/csp-report, _admin_audit, Env Kill Switches"]

    L1 --> L2 --> L3 --> L4 --> L5
```

---

## 8. Key Architecture Decision Records (`docs/decisions/`)

Major architectural and security decisions are logged chronologically in [docs/decisions/](decisions/README.md), including:
- [0008-restrict-static-serving.md](decisions/0008-restrict-static-serving.md) — Explicit public static file allowlist
- [0009-remove-inline-handlers.md](decisions/0009-remove-inline-handlers.md) — Declarative `data-action` event delegation
- [0012-username-rename.md](decisions/0012-username-rename.md) — Atomic username rename across friends, messages, and sessions
- [0013-firestore-rules-hardening.md](decisions/0013-firestore-rules-hardening.md) — Server-only user/nudge creation
- [0015-android-webview-hardening.md](decisions/0015-android-webview-hardening.md) — WebView asset loader, exact host allowlist, and backup lockdown
- [0017-atomic-user-updates.md](decisions/0017-atomic-user-updates.md) — Targeted `FieldValue` updates and partial saves
- [0019-side-drawer-navigation.md](decisions/0019-side-drawer-navigation.md) — Mobile bottom tabs + left navigation drawer
- [0021-token-storage-and-csp.md](decisions/0021-token-storage-and-csp.md) — Strict CSP directives and WebView/web token-storage rationale
