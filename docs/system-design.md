# System Design Document: HabitTracker

**Document Version:** 1.0.0  
**Status:** Approved / Base Design  
**Date:** 2026-10-01  
**Target Platform:** Web (PWA - Vanilla JS), Android (Kotlin WebView), Backend (Node.js/Express, Cloud Firestore / Local fallback)

---

## 1. Executive Summary & Problem Statement

### 1.1 Problem Statement
Most traditional habit-tracking applications suffer from two opposing failure modes:
1. **The Isolation Trap**: Purely single-player apps rely entirely on individual willpower. Without external accountability, abandonment rates spike after 7–14 days when novelty fades.
2. **The Bloat & Overexposure Trap**: Team/enterprise management tools or heavy social platforms overwhelm users with organizational hierarchies, complex metrics, and unsolicited public exposure.

Habit builders need an immediate, lightweight, friction-free personal tracker paired with **intimate social accountability**—where trusted peers, friends, or study partners can motivate, nudge, and celebrate shared progress without bureaucratic overhead or surveillance.

### 1.2 Product Vision & Value Proposition
**HabitTracker** is a personal habit-tracking Progressive Web App (PWA) with built-in social accountability. It combines **local-first speed and privacy** with peer mechanics (mutual friends, emoji nudges, lightweight leaderboards, and shared challenges). It is built strictly for **individual users**, not organizations or teams.

---

## 2. User Personas & System Roles

### 2.1 Target Persona
* **Primary Persona**: Young professionals and university students focused on self-improvement, study routines, fitness, and personal productivity.
* **Usage Characteristics**: High engagement frequency (2–4 app opens daily—morning routine launch, midday check-in, evening review).
* **Key Motivation**: Building lasting daily habits while maintaining streaks alongside trusted friends who notice when they slip.

### 2.2 System Roles & Boundaries

| Role | Permissions & Scope | Account Boundary |
| :--- | :--- | :--- |
| **Individual Habit Builder (Default User)** | Create/manage personal habits, log daily completions, view private analytics, manage data backups. | Strictly isolated personal account. |
| **Mutual Peer / Friend** | View shared habit summary (completion count, highest streak), send nudges (`🔥`, `👏`, `💪`), compare leaderboard rank. | Established only via mutual two-way approval. Cannot edit or alter friend's habits. |
| **Challenge Participant** | Join voluntary multi-day challenges (e.g., 30-Day Hydration), submit milestones, track group leaderboard. | Scoped to individual progress logged against the challenge criteria. |
| **System / Platform Admin** | Monitor operational health, manage global platform flags, enforce security and abuse mitigation. | Backend operations role; zero read access to user-decrypted backup payloads. |

> [!IMPORTANT]
> **Account Model Constraint**: HabitTracker accounts are **strictly individual forever**. There are no organizational tenants, shared multi-user accounts, parent-child sub-accounts, or collaborative habit-pool editing. Every habit belongs to exactly one user identity.

---

## 3. Core User Flows

```mermaid
flowchart TD
    A[Launch App / PWA] --> B{Authenticated?}
    B -->|No| C[Username / Password Login]
    C --> D[Initialize Session & Sync Profile]
    B -->|Yes| D
    D --> E[Dashboard: Today's Habits & Streaks]
    
    E --> F[Core Action 1: Instant Local Habit Check-in]
    F --> G[Update Local Streak & Cache in LocalStorage]
    G --> H[Async Sync to Backend /api/sync]
    
    E --> I[Core Action 2: Social Leaderboard & Feed]
    I --> J[Fetch Friends Summary from /api/friends/summary]
    J --> K[View Peer Streaks & Rank]
    
    K --> L[Core Action 3: Send Peer Nudge 🔥/👏/💪]
    L --> M[POST /api/friends/nudge with Rate-Limit Check]
    
    E --> N[Core Action 4: Group Challenges]
    N --> O[Join Challenge & Log Progress Milestone]
    
    E --> P[Core Action 5: Performance Review & Cloud Backup]
    P --> Q[Review Weekly/Monthly Trends & Trigger Snapshot/Cloud Backup]
```

### 3.1 Flow 1: Onboarding & Authentication
1. User enters via Web or Android WebView (`login.html`).
2. Authentication uses username and password, with client-side validation and server-side `bcryptjs` verification.
3. Upon success, a secure, cryptographically random session token is issued and stored in client storage.
4. Client reconciles local storage cache with cloud profile state.

### 3.2 Flow 2: Daily Habit Check-in (North Star Flow)
1. User opens app (typically < 1.5s load time via PWA cache).
2. Taps habit checkbox on "Today" view.
3. UI immediately updates state, increments streak counter, and triggers celebration micro-interaction without waiting for network round-trip.
4. Local storage (`localStorage` & IndexedDB snapshot vault) persists completion immediately.
5. In the background, client queues and syncs lightweight activity metrics (`highestStreak`, `todayCompleted`, `todayTotal`) to `POST /api/sync`.

### 3.3 Flow 3: Social Accountability & Leaderboard
1. User switches to the Social/Friends tab.
2. App queries `GET /api/friends/summary` (or Firestore collection with mutual friend IDs).
3. Renders mutual friend cards with:
   - Profile avatar & display name
   - Active streak and today's completion ratio (e.g., 4/5 habits done)
   - Last active timestamp
4. Leaderboard displays ranks based on current active streak and overall consistency score.

### 3.4 Flow 4: Sending & Receiving Motivation Nudges
1. From the friend card or leaderboard, user taps a quick action nudge emoji (`🔥 Fire`, `👏 Applause`, `💪 Flex`).
2. Client sends `POST /api/friends/nudge` with recipient user ID and emoji payload.
3. Backend enforces cooldown/rate-limits (preventing spam).
4. Recipient receives badge notification/banner on their next sync or real-time event.

### 3.5 Flow 5: Challenges Lifecycle
1. User browses curated active challenges (e.g., "Morning Hydration 21-Day Kickstart").
2. User clicks "Join Challenge", linking the challenge to their personal habit schedule.
3. Daily habit completions automatically increment the user's progress within the challenge.
4. Upon reaching target milestones, user earns completion badges displayed on their profile.

### 3.6 Flow 6: Data Portability & Multi-Tier Backup
1. **Tier 1 (Instant Local)**: Read/write to client storage.
2. **Tier 2 (7-Day Rolling Vault)**: Rolling snapshots stored client-side for accidental corruption recovery.
3. **Tier 3 (Cloud Account Backup)**: One-click authenticated backup to `POST /api/backup` (stored in user's isolated Firestore record).
4. **Tier 4 (Offline File Export)**: One-click export to standalone `HabbitTracker-Backup-YYYY-MM-DD.json`.
5. **Tier 5 (Google Drive Sandbox)**: Optional client-direct backup to Google Drive `appDataFolder` (zero server transmission).

---

## 4. Functional Requirements

### 4.1 Identity, Authentication & Profile
* **FR-1.1**: The system shall support secure registration and login via native credentials (username/password) and Google OAuth 2.0 SSO.
* **FR-1.2**: Passwords must be hashed using `bcrypt` (work factor $\ge 10$) before persistence.
* **FR-1.3**: The system shall allow users to maintain an optional profile containing `fullName`, `photo` (Base64/URL), and `bloodGroup` (stored securely, visible only to confirmed mutual friends or kept private).
* **FR-1.4**: Users must have the ability to delete their account and purge all associated server records completely.

### 4.2 Habit Management Engine
* **FR-2.1**: Users must be able to create, edit, archive, and delete habits with custom names, categories, target days of the week, and optional reminders.
* **FR-2.2**: The tracking engine must calculate daily completion percentages, active streaks, longest historical streaks, and monthly completion rates.
* **FR-2.3**: Habit tracking must function fully offline without network connectivity, reconciling with server state once online.

### 4.3 Social Graph & Accountability
* **FR-3.1**: The system shall implement a strict **mutual-approval friendship model** (User A requests $\rightarrow$ User B accepts).
* **FR-3.2**: Friendship search must query users by exact or prefix username/email without exposing private habit details or unconfirmed users.
* **FR-3.3**: Users must be able to remove a friend or block requests at any time, terminating data sharing immediately.
* **FR-3.4**: Friend visibility is restricted to summary activity metrics (completion ratio, streaks) and does not leak private habit descriptions or notes unless explicitly marked public.

### 4.4 Nudges & Gamification
* **FR-4.1**: Users can transmit pre-defined reaction nudges (`🔥`, `👏`, `💪`) to mutual friends.
* **FR-4.2**: Nudges must be rate-limited (e.g., maximum 1 nudge per friend per 30-minute window).
* **FR-4.3**: A dynamic leaderboard must compute relative standings among mutual friends based on streak continuity and weekly habit completion percentage.

### 4.5 Group Challenges
* **FR-5.1**: Users can browse active system and community challenges with defined duration and goal criteria.
* **FR-5.2**: Joining a challenge automatically synchronizes qualifying daily habit logs with the challenge leaderboard.
* **FR-5.3**: Challenge completion awards verifiable profile badges and milestone achievements.

### 4.6 Data Portability & Backup
* **FR-6.1**: The system must provide authenticated endpoints (`POST /api/backup`, `GET /api/backup`) for full account state snapshot sync.
* **FR-6.2**: The client must provide one-click client-side JSON export and import for complete air-gapped data ownership.

---

## 5. Non-Functional Requirements (NFRs)

### 5.1 Performance & Latency
* **Local Interaction Latency**: Check-in button click to visual streak update must execute in **$< 16\text{ ms}$** (instant 60fps local optimistic rendering).
* **API Response Time**: Server endpoint p95 latency must be **$< 200\text{ ms}$** under normal load.
* **App Shell Startup**: PWA cached shell must load in **$< 1.5\text{ s}$** on 4G networks.
* **Payload Footprint**: Habit sync payloads (`/api/sync`) must stay under **$5\text{ KB}$** per request.

### 5.2 Availability & Scalability (Year 1 Target)
* **Target Scale**: Support **5,000 to 20,000 registered users** in Year 1.
* **Concurrency Profile**: 
  - Estimated 1,000–3,000 Daily Active Users (DAU).
  - 2 to 4 sessions/day per active user.
  - Peak concurrency: 100–300 requests/second during morning (07:00–09:00) and evening (20:00–22:00) peak habit check-in windows.
* **Uptime**: Target $99.9\%$ backend availability on Render web service, backed by Google Cloud Firestore's high-availability multi-region replication.
* **Database Fallback**: In local development and zero-cloud test environments, the system must transparently fall back to atomic JSON disk storage (`data/db.json`) without breaking API contracts.

### 5.3 Security & Data Classification

#### Data Classification Matrix

| Classification Level | Data Types | Security Controls |
| :--- | :--- | :--- |
| **Confidential / Secret** | Passwords, Session Tokens, Google Auth Credentials | Bcrypt hashing (10+ rounds), TLS 1.3 in-transit, secure HTTP headers, never logged in server console. |
| **Sensitive PII / Health-Adjacent** | Email, Blood Group, Habit Titles (e.g. medication, mental health, sobriety), Personal Notes | Scoped to authenticated user; Firestore security rules enforce strict ownership (`request.auth.uid == userId`); shared with friends only upon mutual consent; error masking in API. |
| **Internal Social Data** | Mutual friend mappings, pending requests, nudge timestamps | Protected by session authentication and Zod schema validation; rate-limited. |
| **Public / Non-Sensitive** | Standard challenge templates, static assets, anonymized global counts | Cached via CDN / PWA Service Worker. |

#### Specific Security Controls
1. **Input Validation**: Every incoming request payload validated via **Zod schemas** before controller handling.
2. **Authentication Middleware**: Strict `requireAuth` checking session validity on all mutation and personal read endpoints.
3. **No Secret Commits**: Zero secrets committed; all keys managed via environment variables documented in `.env.example`.
4. **Header Hardening**: `helmet` enabled, `X-Powered-By` disabled, strict CORS whitelist enforced.
5. **Rules Verification**: Any Firestore security rules change must pass emulator test suites (`test/firestore-rules.test.js`).

### 5.4 Privacy & Compliance
* **Regulatory Standard**: Design aligned with **GDPR** (EU) and **CCPA** (California) core tenets:
  - *Right to Access / Portability*: Instant complete JSON download available at any time.
  - *Right to Erasure*: Account deletion irrevocably purges user profile, auth credentials, backups, and friend associations.
  - *Data Minimization*: Backend collects only what is required for authentication and social mechanics; comprehensive habit details remain client-side by default.
* **Data Residency**: Standard US/Global Firestore region acceptable for Year 1; no strict localized data residency mandate required for initial target audience.

---

## 6. System Architecture & Tech Stack

```
+-------------------------------------------------------------------------+
|                              CLIENT LAYER                               |
|                                                                         |
|  +------------------------------+     +-------------------------------+ |
|  |     Vanilla JS PWA           |     |     Android WebView           | |
|  |  (index.html, login.html)    |     |  (Kotlin WebView Container)   | |
|  +--------------+---------------+     +---------------+---------------+ |
|                 |                                     |                 |
|                 +------------------+------------------+                 |
|                                    | (Byte-identical web assets)        |
|                                    v                                    |
|             +---------------------------------------------+             |
|             | Client Engine: Local-First State (LocalDB)  |             |
|             | - localStorage & IndexedDB Rolling Vault    |             |
|             | - Service Worker Caching (sw.js)            |             |
|             +----------------------+----------------------+             |
+------------------------------------|------------------------------------+
                                     | HTTPS / TLS 1.3
                                     v
+-------------------------------------------------------------------------+
|                             BACKEND LAYER                               |
|                                                                         |
|  +-------------------------------------------------------------------+  |
|  | Node.js + Express Service (server.js, hosted on Render)           |  |
|  |                                                                   |  |
|  | [Security & Middlewares]                                          |  |
|  |  - Helmet, Strict CORS, Rate Limiting, Sanitized Error Masking    |  |
|  |  - requireAuth Session Token Verification                         |  |
|  |  - Zod Request Schema Validation                                  |  |
|  |                                                                   |  |
|  | [API Modules]                                                     |  |
|  |  - /api/auth     : Username/password sessions                   |  |
|  |  - /api/sync     : Lightweight Habit Metrics Sync                 |  |
|  |  - /api/friends  : Mutual Social Graph, Leaderboards & Nudges     |  |
|  |  - /api/backup   : Zero-OAuth Cloud Account Backup Engine         |  |
|  +---------------------------------+---------------------------------+  |
+------------------------------------|------------------------------------+
                                     |
                                     v
+-------------------------------------------------------------------------+
|                            PERSISTENCE LAYER                            |
|                                                                         |
|  +-------------------------------------+  +--------------------------+  |
|  | Google Cloud Firestore (Production) |  | data/db.json (Local Dev) |  |
|  | - users, activity, friends, backups |  | - File-backed fallback   |  |
|  | - Enforced by firestore.rules       |  |   atomic serialization   |  |
|  +-------------------------------------+  +--------------------------+  |
+-------------------------------------------------------------------------+
```

### 6.1 Stack Invariants (Non-Negotiable)
* **Backend**: Node.js + Express (`server.js`)
* **Database**: Google Cloud Firestore (production), `data/db.json` (local dev fallback only)
* **Auth**: Custom session tokens (bcrypt passwords) + Firebase Phone Auth
* **Frontend**: Vanilla JS PWA (`index.html`, `login.html`)
* **Android**: Kotlin WebView app loading the exact same web assets (`app/src/main/assets/`)
* **Hosting**: Render (backend)

### 6.2 Runtime Resiliency & Security Architecture
* **Express 4 Asynchronous Error Interception**: All async route handlers on `server.js` are wrapped with `asyncHandler(fn)` to forward unhandled promise rejections directly to Express error middleware. Top-level `process.on('unhandledRejection')` and `process.on('uncaughtException')` handlers catch any out-of-band exceptions, preventing process termination.
* **Deterministic Session Invalidation**: To prevent lingering unauthorized access, `deleteUserSessions(username)` purges all active session tokens in Firestore and in-memory caches upon credential change (`PUT /api/user/profile`) or soft-deleted account restoration (`POST /api/user/restore`).
* **Optimized Parallel I/O**: `getUserByEmail()` runs queries concurrently across `users` collection filters and direct document IDs using `Promise.all`, halving Firestore network latency.
* **Declarative CSP Event Delegation**: UI interactive components (`index.html`) utilize central event delegation through `data-action` attributes (`toggle-habit`, `edit-habit`, etc.) rather than inline `onclick` attributes, paving the way for strict Content Security Policy (removal of `'unsafe-inline'`).

---

## 7. Explicitly Out-of-Scope Items

To prevent scope creep and preserve system clarity, the following features are **explicitly out-of-scope**:

1. **No Team / Organization / Workspace Accounts**:
   - No company dashboards, manager-to-employee habit assignment, or multi-seat corporate billing.
2. **No Family Plans or Shared Habit Pools**:
   - No shared "household chores" habit where multiple users mark off the same item; all habits are strictly personal.
3. **No Unmoderated Global Public Social Feeds**:
   - No public timeline, open comment sections, or broadcast posting; social interactions are strictly 1:1 mutual friends or opted-in challenges.
4. **No Direct Clinical / Medical EHR Integrations**:
   - HabitTracker is a personal lifestyle tool, not a certified medical device or HIPAA-regulated Electronic Health Record system.
5. **No Native In-App Billing Infrastructure in Phase 1**:
   - The mock paywall remains disabled. No payment gateway (Stripe / Google Play Billing) integrations in the base system until the freemium phase is formally launched.

---

## 8. Monetization Roadmap Strategy

While current monetization is disabled, the system design accommodates the future transition path:

```
[ Phase 1: Free Base Launch ]
  - Unlimited basic personal habit tracking
  - Core friends & mutual nudges
  - Public community challenges
  - Disabled mock paywall retained in UI as placeholder
             │
             ▼
[ Phase 2: Freemium Pro Tier ]
  - Free Tier: Up to 7 active habits, 5 mutual friends, standard streaks.
  - Pro Tier ($3.99/mo or $29.99/yr):
    * Unlimited active habits & custom categories
    * Advanced analytics (heatmaps, correlation trends, PDF exports)
    * Unlimited friend circle & exclusive challenge badges
    * Priority cloud backup frequency & custom UI themes
             │
             ▼
[ Phase 3: Infrastructure Integration ]
  - Web: Stripe Checkout & Customer Portal via webhook listener (`/api/billing/webhook`)
  - Android: Google Play In-App Billing (IAB) purchase verification via server token verification
```

---

## 9. Open Questions & Architectural Considerations

1. **Push Notifications Delivery Mechanism**:
   * *Context*: Nudges and streak reminders are currently pulled on app open or background sync loop.
   * *Question*: Should we implement Web Push (VAPID) across the PWA and native Android FCM push tokens, or rely on a lightweight polling sync loop during active sessions?
2. **Leaderboard Aggregation Optimization at Scale**:
   * *Context*: Computing leaderboard standings dynamically on read requires querying each mutual friend's activity record.
   * *Question*: When active friend networks grow, should we introduce a cached leaderboard summary document per user updated via background triggers, or keep the real-time fan-out query?
3. **Multi-Device Offline Conflict Resolution**:
   * *Context*: If a user logs habits on an Android phone offline and on a desktop browser offline, merging needs deterministic logic.
   * *Question*: Should we adopt Last-Write-Wins (LWW) based on client timestamp or a set-union merge of completion dates (`Set(datesA).union(datesB)`)? *(Recommendation: Set-union for completions ensures no logged habit day is ever lost).*
4. **End-to-End Encryption (E2EE) for Sensitive Notes**:
   * *Context*: Users tracking mental health or medication habits may add sensitive notes in habit entries.
   * *Question*: Should Cloud Backup payloads be encrypted client-side using a user-derived password key (zero-knowledge cloud backup) before transmission to `/api/backup`?

---

*This document serves as the architectural baseline for HabitTracker development and evolution.*
