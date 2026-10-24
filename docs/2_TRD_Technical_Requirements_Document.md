# HabbitTracker — Technical Requirements Document (TRD)
**Version:** 1.3  
**Date:** September 2026  
**Author:** Engineering Team  
**Status:** Live / Approved  

---

## 1. Overview

This document describes the complete technical architecture, stack decisions, system design, API specifications, performance benchmarks, and engineering constraints for the HabbitTracker application. It serves as the engineering reference for all developers building or maintaining the system.

---

## 2. System Architecture

### 2.1 High-Level Architecture

```
┌─────────────────────────────────────────────────────────────┐
│                      CLIENT LAYER                            │
│  ┌─────────────────┐    ┌──────────────────────────────┐    │
│  │  Android Native │    │   PWA (Chrome / Safari)      │    │
│  │  (WebView Wrap) │    │   Progressive Web App        │    │
│  └────────┬────────┘    └──────────────┬───────────────┘    │
│           └────────────────────────────┘                     │
│                         ↓ HTTPS                              │
├─────────────────────────────────────────────────────────────┤
│                      BACKEND LAYER                           │
│  ┌──────────────────────────────────────────────────────┐   │
│  │         Node.js Express REST API Server               │   │
│  │         (server.js — Port 3000 / Render Cloud)        │   │
│  │                                                        │   │
│  │  /api/auth/register (with class) /api/auth/google     │   │
│  │  /api/auth/login                 /api/user/profile    │   │
│  │  /api/user/account (soft delete) /api/user/restore    │   │
│  │  /api/friends (requests/nudges)  /api/sync & backup   │   │
│  └──────────────────────┬───────────────────────────────┘   │
│                          ↓                                   │
├─────────────────────────────────────────────────────────────┤
│                      DATA LAYER                              │
│  ┌─────────────────────────┐  ┌─────────────────────────────┐│
│  │ Cloud Firestore /       │  │ localStorage (Client-side)  ││
│  │ SQLite dbAdapter        │  │ dual keys: v1 & legacy prof ││
│  │ db.json local fallback  │  │ IndexedDB custom ringtones  ││
│  └─────────────────────────┘  └─────────────────────────────┘│
└─────────────────────────────────────────────────────────────┘
```

### 2.2 Component Architecture (Frontend)

```
index.html (Single-Page Application)
│
├── CSS Layer
│   ├── CSS Variables (Theme tokens)
│   ├── Component Styles (cards, tabs, modals)
│   └── Responsive Breakpoints (600px, 380px)
│
├── JavaScript Modules (Inline, Vanilla JS)
│   ├── STATE MANAGEMENT
│   │   ├── habits[]
│   │   ├── completions{}
│   │   ├── dailyTasks{}
│   │   ├── weeklyMeta{}
│   │   ├── habitHistory{}
│   │   ├── currentUser (string)
│   │   ├── currentPlan (free|pro|team)
│   │   └── activeChallenges[]
│   │
│   ├── STORAGE LAYER
│   │   ├── loadState() — localStorage + server sync
│   │   ├── triggerSaveAndSync() — local + cloud
│   │   ├── loadFromServer() — GET /api/sync
│   │   ├── syncWithServer() — POST /api/sync
│   │   ├── openAudioDB() — IndexedDB (HabbitTrackerAudioDB)
│   │   ├── idbSaveCustomAudio() — Store audio Blobs (MP3, WAV, M4A)
│   │   ├── idbLoadCustomAudio() — Retrieve cached ringtone Blob
│   │   └── idbDeleteCustomAudio() — Remove custom ringtone
│   │
│   ├── BUSINESS LOGIC
│   │   ├── toggle() — habit completion
│   │   ├── getStreak() — streak calculation
│   │   ├── getHabitStatus() — upcoming/available/missed
│   │   ├── isHabitLocked() — freemium check
│   │   └── activatePro() — plan upgrade
│   │
│   ├── ALARM & RINGTONE ENGINE
│   │   ├── playSynthesizerPreset() — 5 Web Audio API melodies (Ember, Zen, Cyber, Energize, Cascade)
│   │   ├── playAlarmSound() — 30s ringing duration, custom offset playback & vibration
│   │   ├── stopActiveAlarm() — 1-tap immediate silence, cancels vibration and timers
│   │   ├── renderInstaWaveform() — Instagram-style dynamic waveform & 30s selection window
│   │   ├── updateInstaWindowPosition() — Real-time window math & timestamp display
│   │   └── testVibration() — Haptic pulse feedback verification
│   │
│   ├── RENDER ENGINE
│   │   ├── render() — main orchestrator
│   │   ├── renderDaily()
│   │   ├── renderWeekly()
│   │   ├── renderMonthly()
│   │   ├── renderHistory()
│   │   ├── renderAICoach()
│   │   ├── renderChallenges()
│   │   ├── renderAnalytics() — Codeforces-style 53-week activity calendar
│   │   └── renderProPage()
│   │
│   └── UTILITIES
│       ├── donutSVG() — SVG chart generator
│       ├── fireConfetti() — canvas animation
│       ├── checkAlarms() — 15s interval timer checking habit/task times
│       ├── showAlarmBanner() — sticky top ringing banner with 30s countdown
│       └── showToast() — notification UI
│
└── PWA Layer
    ├── manifest.json — PWA metadata
    └── sw.js — Service Worker (offline cache)
```

---

## 3. Technology Stack

### 3.1 Frontend Stack

| Technology | Version | Purpose | Justification |
|------------|---------|---------|---------------|
| HTML5 | Latest | Structure | Semantic, accessible markup |
| CSS3 (Vanilla) | Latest | Styling | No framework overhead, full control |
| JavaScript (ES6+) | Latest | Logic | No build step, maximum compatibility |
| Google Fonts | — | Typography | Plus Jakarta Sans, JetBrains Mono |
| Canvas API | Native | Confetti animation | No library needed |
| Web Notifications API | Native | Habit reminders | Native browser notifications |
| Web Audio API | Native | Synthesizer & Alarm sound | 5 melodic harmonic presets (Ember, Zen, Cyber, Energize, Cascade) |
| IndexedDB | Native | Audio file persistence | Stores high-capacity audio files (5–20MB) beyond 5MB localStorage limit |
| Vibration API | Native | Haptic alarm feedback | Rhythmic pulsing vibration on mobile devices |
| Service Worker | Native | Offline PWA | Cache first strategy |
| localStorage | Native | Client data | Persistent offline metadata & state storage |
| CSS Custom Properties | Native | Theme system | Runtime theme switching |
| CSS Custom Properties | Native | Theme system | Runtime theme switching |

### 3.2 Backend Stack

| Technology | Version | Purpose |
|------------|---------|---------|
| Node.js | 18.x LTS | Runtime environment |
| Express.js | 4.x | HTTP server framework |
| cors | 2.x | Cross-origin headers |
| fs (Node stdlib) | — | JSON file database |
| JSON file (db.json) | — | Persistent data store (MVP) |

### 3.3 Android Stack

| Technology | Version | Purpose |
|------------|---------|---------|
| Kotlin | 1.9.x | Native Android language |
| Android SDK | API 24+ (target 35) | Android platform (Min SDK 24 / Android 7.0+) |
| WebView | Built-in | PWA wrapper with `WebChromeClient.onShowFileChooser` & JavaScriptBridge |
| ComponentActivity | Jetpack | Activity base class |
| Android Permissions | Native | `VIBRATE`, `POST_NOTIFICATIONS`, `INTERNET`, `ACCESS_NETWORK_STATE` |
| Network Security Config | `@xml/network_security_config` | Restricts cleartext (HTTP) to localhost only — Play Store compliant |
| ProGuard/R8 | enabled in release | Minification + obfuscation for release APK (keeps `@JavascriptInterface` methods) |
| Launcher Icons | Native WebP/PNG | Tick mark brand logo across all mipmap densities (mdpi–xxxhdpi) |

### 3.4 DevOps / Build

| Tool | Purpose |
|------|---------|
| npm | Package management |
| nodemon (optional) | Development hot-reload |
| Android Studio | Android build & deployment |
| Gradle | Android build system |

---

## 4. API Specification

### 4.1 Base URL
```
Development: http://localhost:3000
Production:  https://api.HabbitTracker.app (future)
```

### 4.2 Authentication Endpoints

#### POST /api/auth/register
**Description:** Create a new user account  
**Request Body:**
```json
{
  "username": "rafi123",
  "password": "secret123"
}
```
**Response (200 OK):**
```json
{
  "success": true,
  "message": "Registration successful!"
}
```
**Response (400 Bad Request):**
```json
{
  "error": "This username is already taken!"
}
```
**Validation Rules:**
- `username`: 3–15 characters, `^[a-zA-Z0-9_]{3,15}$`
- `password`: minimum 4 characters

---

#### POST /api/auth/login
**Description:** Authenticate user and start session  
**Request Body:**
```json
{
  "username": "rafi123",
  "password": "secret123"
}
```
**Response (200 OK):**
```json
{
  "success": true,
  "username": "rafi123"
}
```
**Response (401 Unauthorized):**
```json
{
  "error": "Incorrect username or password!"
}
```

---

### 4.3 Sync Endpoints

#### GET /api/sync?username={username}
**Description:** Retrieve all user data from server  
**Response (200 OK):**
```json
{
  "habits": [
    {
      "id": "h1",
      "name": "Morning Run",
      "reminderTime": "07:00",
      "days": ["Mon", "Wed", "Fri"]
    }
  ],
  "completions": {
    "2026-07-30": { "h1": true }
  },
  "dailyTasks": {
    "2026-07-30": [
      { "id": "t1001", "name": "Review notes", "done": false }
    ]
  },
  "weeklyMeta": {
    "focus": "Health",
    "reward": "Cinema",
    "affirmation": "I show up every day",
    "profileName": "Rafi",
    "goalPercent": 90
  },
  "habitHistory": {
    "h1": [
      { "date": "2026-07-30", "time": "2026-07-30T07:15:00.000Z", "status": "completed" }
    ]
  },
  "plan": "pro",
  "activeChallenges": [
    { "id": "fitness-21", "startedAt": 1753784400000 }
  ]
}
```

---

#### POST /api/sync
**Description:** Save all user data to server  
**Request Body:**
```json
{
  "username": "rafi123",
  "data": {
    "habits": [...],
    "completions": {...},
    "dailyTasks": {...},
    "weeklyMeta": {...},
    "habitHistory": {...},
    "plan": "pro",
    "activeChallenges": [...]
  }
}
```
**Response (200 OK):**
```json
{
  "success": true,
  "message": "Data sync successful!"
}
```

---

### 4.4 Pro / Upgrade Endpoints

#### POST /api/upgrade
**Description:** Upgrade user plan (demo — no real payment)  
**Request Body:**
```json
{
  "username": "rafi123",
  "plan": "pro"
}
```
**Response (200 OK):**
```json
{
  "success": true,
  "plan": "pro",
  "message": "Successfully upgraded to pro plan!"
}
```

---

#### GET /api/plan?username={username}
**Description:** Get current user plan  
**Response (200 OK):**
```json
{
  "plan": "pro"
}
```

---

### 4.5 Challenge Endpoints

#### GET /api/challenges
**Description:** List all available challenge packs  
**Response (200 OK):**
```json
{
  "challenges": [
    {
      "id": "fitness-21",
      "title": "21-Day Fitness Reset",
      "days": 21,
      "price": 0,
      "habits": ["Morning stretching (10 min)", "Push-ups (20 reps)", "Evening walk (30 min)"]
    },
    {
      "id": "mindful-30",
      "title": "30-Day Mindfulness",
      "days": 30,
      "price": 49,
      "habits": ["Meditation (10 min)", "Gratitude journal", "Digital detox (1hr/day)"]
    }
  ]
}
```

---

#### POST /api/challenges/start
**Description:** Start a challenge for a user  
**Request Body:**
```json
{
  "username": "rafi123",
  "challengeId": "fitness-21"
}
```
**Response (200 OK):**
```json
{
  "success": true,
  "message": "Challenge \"21-Day Fitness Reset\" started!",
  "pack": { "id": "fitness-21", "title": "...", "days": 21, "price": 0 }
}
```

---

### 4.6 Rock-Solid Cloud Account Backup Endpoints

#### POST /api/backup
**Description:** Save full habit tracker state to user account (Zero OAuth, 100% reliable)  
**Headers:** `Authorization: Bearer <token>`  
**Request Body:**
```json
{
  "version": "2.0",
  "app": "HabbitTracker",
  "exportedAt": "2026-09-23T09:30:00.000Z",
  "username": "anvvi01",
  "habits": [...],
  "completions": {...},
  "dailyTasks": {...},
  "weeklyMeta": {...},
  "habitHistory": {...},
  "activeChallenges": [...],
  "activity": {
    "highestStreak": 5,
    "todayCompleted": 3,
    "todayTotal": 5
  }
}
```
**Response (200 OK):**
```json
{
  "success": true,
  "message": "Cloud backup saved successfully to your HabbitTracker account.",
  "lastUpdated": "2026-09-23T09:30:00.000Z",
  "habitsCount": 5
}
```

---

#### GET /api/backup
**Description:** Retrieve full habit tracker cloud backup from user account  
**Headers:** `Authorization: Bearer <token>`  
**Response (200 OK):**
```json
{
  "success": true,
  "backup": {
    "version": "2.0",
    "app": "HabbitTracker",
    "exportedAt": "2026-09-23T09:30:00.000Z",
    "habits": [...],
    "completions": {...},
    "dailyTasks": {...},
    "weeklyMeta": {...},
    "habitHistory": {...}
  },
  "lastUpdated": "2026-09-23T09:30:00.000Z"
}
```

---

### 4.7 Friends & Social Discovery Endpoints

#### GET /api/friends/search?q={query}
**Description:** Search registered users across the server by username, full name, or email  
**Headers:** `Authorization: Bearer <token>`  
**Response (200 OK):**
```json
{
  "success": true,
  "users": [
    {
      "username": "shashwoto",
      "fullName": "Shashwoto Das",
      "photo": "",
      "isFriend": false,
      "isRequestSent": false,
      "isRequestReceived": false
    }
  ]
}
```

---

#### GET /api/leaderboard
**Description:** Retrieve weekly friends consistency league leaderboard  
**Headers:** `Authorization: Bearer <token>`  
**Response (200 OK):**
```json
{
  "success": true,
  "leaderboard": [
    {
      "username": "anvvi01",
      "fullName": "Shashwoto Das",
      "photo": "",
      "highestStreak": 5,
      "todayCompleted": 4,
      "todayTotal": 4,
      "completionRate": 100,
      "score": 1033,
      "rank": 1,
      "badge": "🥇",
      "isCurrentUser": true
    }
  ],
  "totalParticipants": 1
}
```

---

## 5. Data Models

### 5.1 Habit Object
```typescript
interface Habit {
  id: string;           // "h" + timestamp (e.g., "h1753784400000")
  name: string;         // Max 100 chars
  reminderTime: string | null;  // "HH:MM" format or null
  days: string[] | null;        // ["Mon","Tue"] or null (all days)
}
```

### 5.2 Completions Object
```typescript
interface Completions {
  [dateStr: string]: {          // "YYYY-MM-DD"
    [habitId: string]: boolean;
  }
}
```

### 5.3 Daily Tasks Object
```typescript
interface DailyTasks {
  [dateStr: string]: Task[];
}

interface Task {
  id: string;    // "t" + timestamp + random
  name: string;  // Max 200 chars
  done: boolean;
}
```

### 5.4 Weekly Meta Object
```typescript
interface WeeklyMeta {
  focus: string;         // Max 100 chars
  reward: string;        // Max 100 chars
  affirmation: string;   // Max 200 chars
  profileName: string;   // Max 50 chars
  goalPercent: number;   // 0–100, default 90
}
```

### 5.5 Habit History Object
```typescript
interface HabitHistory {
  [habitId: string]: HistoryEntry[];
}

interface HistoryEntry {
  date: string;    // "YYYY-MM-DD"
  time: string;    // ISO 8601 string
  status: "completed" | "missed";
}
```

### 5.6 User Object (Server)
```typescript
interface User {
  password: string;   // Plaintext (MVP), bcrypt hash (production)
}

interface UserData {
  habits: Habit[];
  completions: Completions;
  dailyTasks: DailyTasks;
  weeklyMeta: WeeklyMeta;
  habitHistory: HabitHistory;
  plan: "free" | "pro" | "team";
  activeChallenges: ActiveChallenge[];
}

interface ActiveChallenge {
  id: string;           // Challenge pack ID
  startedAt: number;    // Unix timestamp (ms)
}

### 5.7 Ringtone & Audio Schemas

```typescript
// LocalStorage: 'ht_ringtone_settings'
interface RingtoneSettings {
  type: "preset" | "custom";
  preset: "ember" | "zen" | "cyber" | "energize" | "cascade";
  customMeta: {
    fileName: string;     // e.g. "Closer.mp3"
    duration: number;     // Total track duration in seconds
    startOffset: number;  // 30s selection window start time (seconds)
  } | null;
}

// IndexedDB: 'HabbitTrackerAudioDB' -> 'custom_ringtones'
interface CustomRingtoneRecord {
  id: "active_custom_ringtone";
  blob: Blob;             // Raw binary audio file (MP3, WAV, AAC, M4A)
  fileName: string;
  duration: number;
  startOffset: number;
  updatedAt: number;      // Unix timestamp
}
```

---

## 6. Client Storage Keys

### 6.1 LocalStorage Keys

| Key | Type | Description |
|-----|------|-------------|
| `habits` | JSON string | Array of Habit objects |
| `completions` | JSON string | Completions map (`date` -> `{ habitId: boolean }`) |
| `dailyTasks` | JSON string | Daily tasks map (`date` -> `Task[]`) |
| `weeklyMeta` | JSON string | Weekly planning data (affirmations, goals) |
| `habitHistory` | JSON string | Historical logs & missed habit status |
| `currentUser` | string | Active username |
| `HabbitTracker_plan` | string | Current plan (`free` or `pro`) |
| `ht_ringtone_settings` | JSON string | Ringtone selection (preset or custom + 30s offset) |
| `ht_alarm_vibration` | string | Boolean (`'true'` or `'false'`) for alarm vibration |
| `HabbitTracker_theme` | string | Selected visual theme ID |
| `HabbitTracker_active_challenges` | JSON string | Active challenge array |

### 6.2 IndexedDB Stores

| Database | Store Name | Primary Key | Description |
|----------|------------|-------------|-------------|
| `HabbitTrackerAudioDB` | `custom_ringtones` | `id` | Stores raw audio file Blobs for high-quality, offline 30s alarms without quota limitations |

---

## 7. PWA Specifications

### 7.1 Service Worker Strategy
- **Cache Strategy:** Cache First with Network Fallback
- **Cached Resources:** index.html, manifest.json, icon-192.png, icon-512.png, Google Fonts
- **Dynamic Content:** API calls bypass cache (network only)

### 7.2 Web App Manifest
```json
{
  "name": "HabbitTracker",
  "short_name": "HabbitTracker",
  "display": "standalone",
  "background_color": "#0B0F19",
  "theme_color": "#0B0F19",
  "icons": [
    { "src": "icon-192.png", "sizes": "192x192", "type": "image/png" },
    { "src": "icon-512.png", "sizes": "512x512", "type": "image/png" }
  ]
}
```

---

## 8. Android WebView Configuration

```kotlin
settings.apply {
  javaScriptEnabled = true                  // Required for app logic
  domStorageEnabled = true                  // Required for localStorage
  allowFileAccess = true                    // Required for asset loading
  allowContentAccess = true                 // Required for local content
  databaseEnabled = true                    // Required for IndexedDB audio storage
  mediaPlaybackRequiresUserGesture = false  // Allows 30s alarms to play audio reliably
  mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
}

// File Chooser for Mobile Audio/Song Picking
webChromeClient = object : WebChromeClient() {
  override fun onShowFileChooser(webView: WebView?, filePathCallback: ValueCallback<Array<Uri>>?, fileChooserParams: FileChooserParams?): Boolean {
    // Launches native Android document picker for audio/*
    return launchFileChooser(filePathCallback)
  }
}
loadUrl("file:///android_asset/index.html")
```

---

## 9. Performance Requirements

| Metric | Requirement | Measurement Method |
|--------|-------------|-------------------|
| First Contentful Paint | < 1.5s (WiFi) | Chrome DevTools Lighthouse |
| Time to Interactive | < 2.5s (WiFi) | Chrome DevTools Lighthouse |
| Habit Toggle Response | < 100ms | Manual timing |
| Activity Heatmap Render (53 weeks) | < 500ms | Performance.now() |
| IndexedDB Audio Retrieval | < 80ms | Performance.now() |
| localStorage Read | < 50ms | Performance.now() |
| Server API Response | < 300ms | curl timing |
| Bundle Size (HTML) | Self-contained SPA | File system |

---

## 10. Security Requirements

| Requirement | Implementation |
|-------------|---------------|
| XSS Prevention | esc() function for all user-generated content & habit IDs sanitized on import |
| SQL Injection | N/A — Cloud Firestore (production) & JSON fallback, no SQL |
| CORS | Configured via cors() middleware with strict origin controls |
| Password Storage | Bcrypt with secure salt rounds (`BCRYPT_SALT_ROUNDS=12`) |
| Session Security | Cryptographic bearer tokens with instant revocation (`deleteUserSessions`) on password change and account restore |
| CSP Preparation | Event delegation architecture (`data-action`) implemented across habit cards, buttons, and modals to eliminate inline `onclick` attributes |
| Sensitive Data | Never stored in URL parameters; stored in `_private` collection in Firestore |
| Input Validation | Strict Zod schemas on all API endpoints; reserved username blocking (`system`, `habbittracker_team`) |

---

## 11. Error Handling

### 11.1 Client-Side Errors
| Error | Handling |
|-------|---------|
| localStorage unavailable | Try/catch on all storage ops |
| Server offline | Falls back to localStorage, shows offline badge |
| Import invalid JSON | Try/catch with user toast notification and habit ID sanitization |
| Notification denied | Graceful degradation, in-app toast fallback |
| Audio context blocked | Silent catch, no crash |

### 11.2 Server-Side Errors & Async Runtime Guards
| HTTP Code | Meaning | When |
|-----------|---------|------|
| 400 | Bad Request | Missing/invalid parameters (Zod schema validation failure) |
| 401 | Unauthorized | Wrong password or invalid/revoked session token |
| 404 | Not Found | User/data not found |
| 409 | Conflict | Soft-deleted account pending recovery window |
| 500 | Server Error | Caught by centralized Express error handler via `asyncHandler(fn)` |

> [!NOTE]
> Express 4 does not automatically catch rejections in async routes. All routes are wrapped with `asyncHandler(fn)` to pipe rejected promises to Express error middleware. Top-level `process.on('unhandledRejection')` and `process.on('uncaughtException')` prevent unexpected process death.

---

## 12. Testing Requirements

### 12.1 Manual Test Cases
| Test ID | Test Case | Expected Result |
|---------|-----------|-----------------|
| TC-01 | Add 5th habit as free user | Habit added successfully |
| TC-02 | Add 6th habit as free user | Lock message + pricing modal |
| TC-03 | Click "Start Free Trial" | Pro activated, confetti fires |
| TC-04 | Toggle habit completion | Checkbox checked, percentage updates |
| TC-05 | Start Fitness Challenge | 3 habits auto-added |
| TC-06 | Switch to Sakura theme | UI color changes immediately |
| TC-07 | Export data as JSON | File downloads |
| TC-08 | Import valid JSON file | Data restored correctly |
| TC-09 | Register new user | Account created, redirect to login |
| TC-10 | Login with correct credentials | Logged in, data synced |
| TC-11 | Login with wrong password | Error message shown |
| TC-12 | Open app while offline | Works with localStorage data |
| TC-13 | View 52-week heatmap | Renders within 500ms |
| TC-14 | AI Coach refresh suggestions | New 3 suggestions shown |
| TC-15 | Upload custom song & set 30s audio alarm window | Audio persists in IndexedDB, plays 30s segment, triggers vibration |
| TC-16 | View Weekly Consistency Pattern bar chart | Computes real active tracking window percentages, displays Best Day ⭐ |
| TC-17 | Search online friends via inline search bar | Queries database across username/name/email, renders results with add/accept actions |
| TC-18 | Backup & Restore via Cloud Account (Zero-OAuth) | Backs up full app state to /api/backup, restores safely with zero Google 403 errors |
| TC-19 | Automated 7-Day Rolling Snapshot Vault | Saves daily snapshot checkpoint to local storage on launch/backup |

---

## 13. Production Deployment Architecture (Live)

The production infrastructure is deployed across a decoupled client/server model:

```
┌────────────────────────────────────────────────────────┐
│                   CLIENT LAYER                         │
│  ┌───────────────────────┐   ┌──────────────────────┐  │
│  │   Vercel Edge CDN     │   │   Android Release    │  │
│  │   (Static Frontend)   │   │   Signed APK (v1.0)  │  │
│  │   habbit-tracker-...  │   │   habbittracker-     │  │
│  │   .vercel.app         │   │   release.jks        │  │
│  └───────────┬───────────┘   └──────────┬───────────┘  │
│              └─────────────┬────────────┘              │
│                            │ HTTPS / JSON              │
│                            ▼                           │
│  ┌──────────────────────────────────────────────────┐  │
│  │               Render Cloud Web Service           │  │
│  │               (Node.js / Express REST API)       │  │
│  │               https://habbittracker-1.onrender.com│  │
│  └──────────────────────────────────────────────────┘  │
└────────────────────────────────────────────────────────┘
```

### Live URLs & Endpoints:
- **Frontend App (Vercel):** `https://habbit-tracker-ebon-six.vercel.app`
- **Backend API (Render):** `https://habbittracker-1.onrender.com`
- **Privacy Policy (Play Store Compliant):** `https://habbit-tracker-ebon-six.vercel.app/privacy-policy`
- **Login Portal:** `https://habbit-tracker-ebon-six.vercel.app/login`
- **CORS Allowed Origins:** `https://habbit-tracker-ebon-six.vercel.app`, `*`

### 13.1 App Update Propagation Lifecycle (SOP)

When code changes or updates are introduced to HabbitTracker, updates propagate across 3 tiers:

1. **Web / PWA (Vercel Frontend):**
   - **Trigger:** `git push origin main` triggers Vercel automatic git integration.
   - **Deployment Time:** ~30–60 seconds.
   - **Client Delivery:** Service Worker (`sw.js`) caches assets. When a new version is detected, the Service Worker triggers an update prompt (`showToast('🔄 New version available! Please refresh the page.')`). On reload, users instantly run the newest build.

2. **Android Native App (Google Play Store):**
   - **Trigger:** Update `versionCode` (e.g. `1` → `2`) and `versionName` (e.g. `"1.0"` → `"1.1"`) in `app/build.gradle.kts`.
   - **Build Command:** `.\gradlew.bat assembleRelease` (or bundleRelease for AAB).
   - **Deployment:** Upload `app-release.apk` to Google Play Console under **Production > Create new release**.
   - **Client Delivery:** Once reviewed and approved by Google, Play Store pushes updates automatically in the background over Wi-Fi or displays the **"Update"** button in Google Play.

3. **Backend API & Database (Render.com):**
   - **Trigger:** `git push origin main` triggers Render auto-deploy.
   - **Client Delivery:** Instantaneous across all devices. No client app download or Play Store review is needed for API/backend improvements.

---

## 14. Versioning & Changelog

| Version | Date | Changes |
|---------|------|---------|
| 0.1.0 | 2026-07-01 | Initial habit tracker (daily/weekly/monthly) |
| 0.2.0 | 2026-07-15 | Added auth + cloud sync |
| 1.0.0 | 2026-07-30 | HabbitTracker — full freemium MVP |
| 1.1.0 | 2026-08-15 | Codeforces-style annual heatmap & 21-day challenge store |
| 1.2.0 | 2026-09-23 | Social accountability & online friend discovery, zero-OAuth cloud account backup hub, 7-day rolling local snapshot vault, 30s custom audio alarm trimmer & vibration, and active-tracking weekly consistency pattern analytics |
| 1.3.0 | 2026-09-23 | Play Store & Production Deployment: Live Vercel frontend, live Render backend, signed release APK with keystore, ProGuard optimizations, and network security configuration. |
| 1.3.1 | 2026-09-23 | Real Native App UX Hardening: Removed horizontal slide jank and tab blinking, locked Android WebView viewport (no overscroll/wide viewport), disabled web text-selection/tap highlights, optimized Leaderboard table layout to eliminate horizontal overflow, and deduplicated social & chat polling re-renders. |
| 2.0.0 | TBD | Team dashboard, real AI API |
