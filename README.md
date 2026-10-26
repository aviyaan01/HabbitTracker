# 📱 HabbitTracker — Modern Habit Tracking & Daily Management Platform

HabbitTracker is a modern, feature-packed habit tracking and daily productivity platform built for Web, Progressive Web App (PWA), and Native Android. It combines a local-first architecture for lightning-fast offline execution with cloud sync (Express REST API, Firebase Auth, and Cloud Firestore), social accountability (friends & nudges), multi-theme customization, alarms, and enterprise-grade security.

---

## 📌 Project Overview

This repository contains the complete unified codebase, technical specifications, backend services, and Android project for the HabbitTracker ecosystem.

### 🌟 Key Highlights
- **Cross-Platform & Adaptive:** Runs seamlessly across mobile devices (Android & iOS), desktop browsers (PWA), and Android emulators/virtual environments (including BlueStacks auto-fit fullscreen).
- **Multi-Method Authentication:** Supports Username/Password (salted hash), Google OAuth (via Firebase), and Phone OTP Authentication.
- **Local-First Durability:** Instant offline-first habit logging and profile updates with dual `localStorage` persistence, synced in the background with Cloud Firestore and Express backend.
- **Profile & Student Customization:** Profile editing with Full Name, Student Class (cohort tracking), Blood Group, Profile Photo/Avatar, and a pinned sticky modal footer for quick saving on any screen size.
- **Social Accountability:** Mutual friends, real-time emoji nudges (`🔥`, `👏`, `💪`), friendly leaderboards, and quick-access History next to Friends.
- **Privacy & 30-Day Account Recovery:** Secure soft deletion with a 30-day recovery window (`DELETE /api/user/account` & `POST /api/user/restore`), with automatic session invalidation upon restoration or password changes.
- **Robust Async Runtime & CSP Readiness:** Express 4 async route wrapping (`asyncHandler`), runtime rejection guards, parallelized database reads (`Promise.all`), and declarative event delegation (`data-action`) in preparation for strict CSP headers.
- **Comprehensive Quality:** 109 automated security & logic unit tests, 8 Cloud Firestore store emulator integration tests, and 15 Firestore security rules tests with 100% pass rate.

---

## 🗂️ Unified Workspace Architecture

```
HabbitTracker/                      # Single Unified Repository
│
├── app/                            # Android Application Module (Kotlin + WebView)
│   ├── src/main/java/              # Native Android sources (MainActivity.kt)
│   ├── src/main/res/               # Native resources (icons, themes, strings)
│   ├── src/main/assets/            # Bundled web assets (auto-synced with root during build)
│   └── build.gradle.kts            # Android build configuration with syncWebAssets task
├── build.gradle.kts                # Root project build configuration
├── settings.gradle.kts             # Gradle settings (rootProject.name = "HabbitTracker")
├── gradlew / gradlew.bat           # Gradle wrapper scripts
├── index.html                      # Core single-page PWA application (HTML5/CSS3/Vanilla JS)
├── login.html                      # Unified authentication interface (Google, Phone, Password)
├── admin.html                      # Administration and metrics portal
├── manifest.json                   # Web App Manifest for installation
├── sw.js                           # Service Worker for offline asset caching
├── server.js                       # Express.js REST API server with SQLite / Firestore adapters
├── package.json                    # Backend dependencies & test scripts ("npm test", "npm start")
├── test/                           # Automated test suite (security, flow, audit tests)
├── docs/                           # Complete technical specification documents
│   ├── 1_PRD_Product_Requirements_Document.md
│   ├── 2_TRD_Technical_Requirements_Document.md
│   ├── 3_App_Document_Flow.md
│   ├── 4_UIUX_Design_Brief.md
│   ├── 5_Backend_Schema_Document.md
│   ├── 6_Implementation_Plan.md
│   ├── 7_Personal_Data_Flow_Audit.md
│   ├── architecture.md
│   ├── system-design.md
│   ├── permissions.md
│   └── hosting.md
├── README.md                       # Main project documentation (This file)
├── PROJECT_SUMMARY.md              # Detailed implementation summary (Bengali)
├── SECURITY.md                     # Security audit and mitigation documentation
└── FUTURE_WORK.md                  # Comprehensive future roadmap and architecture plan
```

---

## 🛠️ Implemented Systems & Features

### 1. Web & PWA Engine (`index.html`)
- **Ember & Tide Nocturnal Luxury Design System:** Warm umber canvas (`#120E0C`), glass cards (`rgba(30, 24, 20, 0.78)` with 24px blur), Cream text (`#FBF3EA`), Ember flame (`#FF5A36`), Tide teal AI coaching (`#1FC2B0`), and Marigold streak milestones (`#FFC145`).
- **6 Built-in Themes:** Ember & Tide, Daylight (Soft Porcelain Light), Sakura (Pink/Violet), Ocean (Abyss Navy), Sunset (Warm Amber), and Matrix (Terminal Emerald).
- **Habit & Task Management:**
  - Create, edit, and delete daily habits and tasks.
  - Interactive day chips (Mon–Sun) for customized weekly schedules.
  - Reminder notification times with ±30-minute status windows.
  - Alarm ringing system with audio synthesis and vibration support.
- **Profile & Personal Details:**
  - Full Name, Student Class, Blood Group, Profile Picture/Avatar, Email, and Password update.
  - Dual storage persistence (`habbittracker_profile` & `habbittracker_profile_v1`) preventing profile resets on app close.
  - Pinned modal actions footer ensuring Save Changes is always visible on all device viewports.
- **Social Hub:**
  - Mutual friend connections and friend search.
  - Peer nudges (`🔥`, `👏`, `💪`) with real-time Firestore listeners.
  - Dedicated History quick-access button placed alongside Friends counter.
- **Responsive Screen Adaptation:**
  - Auto-adjusting fluid layout engineered for mobile screens, iPhones, tablets, and BlueStacks emulators without clipping.

### 2. Authentication & Security Layer (`login.html` & `server.js`)
- **Google OAuth:** Integrated via Firebase Auth (`signInWithPopup` / Google Identity).
- **Phone Number Authentication:** OTP verification via Firebase Phone Auth with reCAPTCHA.
- **Standard Username/Password:** Client-side validation with secure server-side bcrypt-style password hashing.
- **Account Soft Deletion & Recovery:** 30-day grace period allowing full restoration before permanent purge.
- **Protection:** Helmet headers, CSRF defense, Winston structured audit logging, and in-memory rate limiters.

### 3. Backend & Cloud Integration (`server.js`)
- Express.js REST API with modular database adapter (Cloud Firestore or local SQLite/JSON).
- `/api/auth/register`, `/api/auth/login`, `/api/auth/google`, `/api/auth/logout`.
- `/api/user/profile` (GET & PUT) with flexible Zod schema validation.
- `/api/user/account` (DELETE) and `/api/user/restore` (POST).
- `/api/friends`, `/api/friends/request`, `/api/friends/nudge`.
- `/api/sync` for multi-device habit data replication.

### 4. Native Android Application (`app/`)
- Native Android app written in Kotlin using Android SDK and WebView.
- Local asset streaming from `file:///android_asset/index.html`.
- Gradle build task (`syncWebAssets`) automatically copies root web assets into the Android APK assets directory during build.
- Pre-compiled debug APK available at `HabbitTracker-Update.apk`.

---

## 🚀 Running & Developing

### Local Web Development
1. Install dependencies:
   ```bash
   npm install
   ```
2. Start the local server:
   ```bash
   npm start
   ```
   Open `http://localhost:3000` in your browser.

3. Run Automated Tests:
   ```bash
   npm test
   ```
   All 74 test suites will execute and validate security, auth, and flow logic.

### Android Application
1. Open the project root in **Android Studio**.
2. Run Gradle Sync.
3. Build or deploy:
   - Run from Android Studio (Shift + F10) targeting a connected device or emulator.
   - Or build via command line:
     ```bash
     ./gradlew assembleDebug
     ```
   The compiled APK is placed at `app/build/outputs/apk/debug/app-debug.apk`.

---

## 📚 Complete Technical Documentation Suite

Detailed architectural documents are maintained in the [`docs/`](file:///docs/) directory:
- [**1_PRD_Product_Requirements_Document.md**](file:///docs/1_PRD_Product_Requirements_Document.md): Product goals, personas, and feature specifications.
- [**2_TRD_Technical_Requirements_Document.md**](file:///docs/2_TRD_Technical_Requirements_Document.md): Engineering stack, system design, and benchmarks.
- [**3_App_Document_Flow.md**](file:///docs/3_App_Document_Flow.md): Screen-by-screen navigation and interaction state flows.
- [**4_UIUX_Design_Brief.md**](file:///docs/4_UIUX_Design_Brief.md): Design tokens, typography, and theme guidelines.
- [**5_Backend_Schema_Document.md**](file:///docs/5_Backend_Schema_Document.md): Database schemas and REST API endpoint contracts.
- [**6_Implementation_Plan.md**](file:///docs/6_Implementation_Plan.md): Milestone roadmap, testing, and deployment guide.
- [**7_Personal_Data_Flow_Audit.md**](file:///docs/7_Personal_Data_Flow_Audit.md): User data privacy, storage isolation, and audit notes.
- [**SECURITY.md**](file:///SECURITY.md): Comprehensive security guidelines, threat modeling, and audit logs.
- [**PROJECT_SUMMARY.md**](file:///PROJECT_SUMMARY.md): Complete project overview and changelog in Bengali.
