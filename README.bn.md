# HabbitTracker

**অফলাইন-ফার্স্ট হ্যাবিট ট্র্যাকিং PWA ও Android WebView অ্যাপ — যেখানে রয়েছে সোশ্যাল অ্যাকাউন্টেবিলিটি, রিয়েল-টাইম ডাইরেক্ট মেসেজিং, লোকাল অ্যালার্ম এবং ঐচ্ছিক Gemini-ভিত্তিক AI Coach।**

![CI Status](https://img.shields.io/badge/CI-GitHub%20Actions-2088FF?logo=githubactions&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js-%3E%3D20-339933?logo=nodedotjs&logoColor=white)
![Platform](https://img.shields.io/badge/Platform-Web%20PWA%20%2B%20Android-0284C7)
![License](https://img.shields.io/badge/License-Not%20Specified-lightgrey)

**ভাষা:** [English](README.md) | **বাংলা (Bengali)**

---

## সংক্ষিপ্ত বিবরণ

HabbitTracker শিক্ষার্থী এবং নিয়মিত অভ্যাস গড়ে তুলতে চাওয়া সবার জন্য তৈরি একটি অফলাইন-ফার্স্ট হ্যাবিট ট্র্যাকার। প্রতিটি হ্যাবিট চেক-ইন ইন্টারনেট ছাড়াই ব্রাউজার বা Android অ্যাপে তাৎক্ষণিকভাবে কাজ করে এবং অনলাইন হলে Express + Cloud Firestore ব্যাকএন্ডের সাথে সিঙ্ক হয়। Daily, Weekly, Monthly এবং History ভিউয়ের পাশাপাশি এতে মিউচুয়াল ফ্রেন্ড অ্যাকাউন্টেবিলিটি, ইমোজি নাজ (nudge), ফ্রেন্ড লিডারবোর্ড, রিয়েল-টাইম ডাইরেক্ট চ্যাট এবং ঐচ্ছিক AI Habit Coach রয়েছে।

| ফিচার | সারসংক্ষেপ | অবস্থা (Status) |
|---|---|---|
| Daily, Weekly, Monthly ও History | হ্যাবিট ও টাস্ক চেক-ইন, কাস্টম দিন সিডিউল, স্ট্রিক, ক্যালেন্ডার হিটম্যাপ ও হিস্ট্রি | **Stable** |
| লোকাল অ্যালার্ম ও রিংটোন | নির্ধারিত রিমাইন্ডার উইন্ডো, ৫টি Web Audio সিন্থেসাইজার প্রিসেট, কাস্টম অডিও আপলোড | **Stable** |
| মাল্টি-মেথড অথেনটিকেশন | Username/Password (`bcrypt` cost 12), Google Sign-In ID token, Firebase Phone OTP | **Stable** |
| সোশ্যাল অ্যাকাউন্টেবিলিটি | মিউচুয়াল ফ্রেন্ডস, সার্চ, ৮টি ইমোজি নাজ, শুধু বন্ধুদের জন্য লিডারবোর্ড | **Stable** |
| ডাইরেক্ট মেসেজিং | রিয়েল-টাইম SSE চ্যাট, আনরিড ব্যাজ, রিপ্লাই, রিয়্যাকশন, এডিট (১৫মি), আনসেন্ড (৬০মি), রিপোর্ট | **Stable** |
| AI Habit Coach | Gemini API (`gemini-2.5-flash`) + আউটবাউন্ড PII মাস্কিং ও অফলাইন ফলব্যাক ইঞ্জিন | **Stable** |
| ক্লাউড ব্যাকআপ ও JSON স্ন্যাপশট | ক্লাউড ব্যাকআপ/রিস্টোর (`<= 900 KB`) এবং লোকাল JSON export/import | **Stable** |
| থিম ও অফলাইন PWA | ৬টি থিম (`Ember & Tide`, `Daylight`, `Sakura`, `Ocean`, `Sunset`, `Matrix`), `sw.js` ক্যাশ | **Stable** |
| Android WebView অ্যাপ | Kotlin `WebViewAssetLoader` ও Credential Manager Google Sign-In | **Stable** |
| Admin TOTP 2FA | `ADMIN_TOTP_SECRET` সেট করলে `/api/admin/login`-এ ঐচ্ছিক RFC 6238 2FA | **Beta** *(opt-in)* |
| পেইড Pro সাবস্ক্রিপশন | ক্যাটালগ ও ওয়েবহুক/কুপন তৈরি আছে; `/api/upgrade` বর্তমানে নিষ্ক্রিয় (`GATEWAY_NOT_CONFIGURED`) | **Planned** |
| রিমোট পুশ নোটিফিকেশন (FCM) | লোকাল অ্যালার্মের বাইরে ব্যাকগ্রাউন্ড সার্ভার পুশ নোটিফিকেশন | **Planned** |

---

## সূচিপত্র

- [স্ক্রিনশট](#স্ক্রিনশট)
- [HabbitTracker থেকে সর্বোচ্চ উপকার পাওয়ার গাইড](#habbittracker-থেকে-সর্বোচ্চ-উপকার-পাওয়ার-গাইড)
- [ডেভেলপার ও সেলফ-হোস্টারদের জন্য Quick Start](#ডেভেলপার-ও-সেলফ-হোস্টারদের-জন্য-quick-start)
- [আর্কিটেকচার ওভারভিউ](#আর্কিটেকচার-ওভারভিউ)
- [সিকিউরিটি ও প্রাইভেসি সারসংক্ষেপ](#সিকিউরিটি-ও-প্রাইভেসি-সারসংক্ষেপ)
- [টেস্টিং ও কোয়ালিটি](#টেস্টিং-ও-কোয়ালিটি)
- [Android অ্যাপ বিল্ড ও অ্যাসেট সিঙ্ক](#android-অ্যাপ-বিল্ড-ও-অ্যাসেট-সিঙ্ক)
- [ডিপ্লয়মেন্ট (Render ও Firebase)](#ডিপ্লয়মেন্ট-render-ও-firebase)
- [রোডম্যাপ](#রোডম্যাপ)
- [অবদান, লাইসেন্স ও যোগাযোগ](#অবদান-লাইসেন্স-ও-যোগাযোগ)

---

## স্ক্রিনশট

ডেমো ডেটা দিয়ে `390x844` মোবাইল ভিউপোর্টে তোলা:

| Daily (Ember & Tide) | Daily (Daylight) | Weekly ভিউ | Friends ও লিডারবোর্ড |
|---|---|---|---|
| ![Daily Dark](docs/images/daily-dark.webp) | ![Daily Light](docs/images/daily-light.webp) | ![Weekly View](docs/images/weekly.webp) | ![Friends View](docs/images/friends.webp) |

| সাইড নেভিগেশন ড্রয়ার | ডাইরেক্ট চ্যাট | সেটিংস শিট |
|---|---|---|
| ![Side Drawer](docs/images/drawer.webp) | ![Direct Chat](docs/images/chat.webp) | ![Settings Sheet](docs/images/settings.webp) |

---

## HabbitTracker থেকে সর্বোচ্চ উপকার পাওয়ার গাইড

### ৫ মিনিটে Quick Start
1. `login.html` থেকে একটি **অ্যাকাউন্ট তৈরি করুন** (`3–20` অক্ষরের lowercase username, full name, ঐচ্ছিক class/group এবং কমপক্ষে `6` অক্ষরের পাসওয়ার্ড; কমন পাসওয়ার্ড ব্লক করা হয়), অথবা **Google** বা **Phone OTP** দিয়ে সাইন-ইন করুন।
2. **Daily** ট্যাবে শুরুতে **২–৩টি সহজ হ্যাবিট** যোগ করুন (Free প্ল্যানে সর্বোচ্চ `5`টি হ্যাবিট রাখা যায়)।
3. প্রতিটি হ্যাবিটের পাশের অ্যালার্ম আইকনে ট্যাপ করে **রিমাইন্ডার সময়** এবং প্রয়োজন হলে সপ্তাহের নির্দিষ্ট দিন (`Mon–Sun`) নির্বাচন করুন।
4. কাজ শেষ হলে হ্যাবিটগুলো **ট্যাপ করে সম্পন্ন করুন**—এতে আপনার স্ট্রিক ও আজকের প্রোগ্রেস বার আপডেট হবে।
5. নিচের ট্যাব (**Daily**, **Weekly**, **Monthly**, **Friends**) এবং ওপরের বামের **☰ মেনু** ব্যবহার করে **Profile**, **Leaderboard**, **History**, **Alarms & Notifications**, **Upcoming Hub** ও **Help** দেখুন।

### আদর্শ দৈনিক ও সাপ্তাহিক রুটিন
- **সকাল (১ মিনিট):** **Daily** খুলে আজকের হ্যাবিট ও দৈনিক টাস্ক দেখে নিন এবং বন্ধুর পাঠানো নাজ চেক করুন।
- **সারাদিন:** রিমাইন্ডার অ্যালার্ম বাজলেই কাজ শেষ করে হ্যাবিট চেক-ইন করুন।
- **রাত (২ মিনিট):** বাকি থাকা হ্যাবিট সম্পন্ন করুন, অ্যাকাউন্টেবিলিটি পার্টনারকে একটি **nudge** বা **chat** পাঠান এবং নতুন হ্যাবিট যোগ করলে **⚙️ Settings** থেকে **Cloud Backup** নিন।
- **সাপ্তাহিক রিভিউ (৫ মিনিট):** **Weekly** ট্যাবে সপ্তাহের ফোকাস/রিওয়ার্ড দেখুন এবং **Monthly** বা **History** (`☰ -> History`) দেখে কোন দিনে মিস বেশি হয় তা চিহ্নিত করুন।

### অ্যাপের ফিচারের সাথে অভ্যাস গড়ার কার্যকর কৌশল
- **ছোট করে শুরু করুন:** প্রথম দিনেই ৫টি স্লট না ভরে ২–৩টি মূল হ্যাবিট দিয়ে শুরু করুন।
- **নিয়মিত রুটিনের সাথে জুড়ে দিন:** প্রাত্যহিক কাজের ঠিক পরপর **রিমাইন্ডার সময়** সেট করুন (যেমন সকাল `07:30` বা রাত `22:00`)।
- **স্ট্রিক ও ক্যালেন্ডার ব্যবহার করুন:** **Monthly** ক্যালেন্ডার ও **highest streak** দেখে ধারাবাহিকতা ধরে রাখুন।
- **একদিন মিস হলে দ্রুত ফিরে আসুন:** **Weekly/History** দেখে বাস্তবসম্মত দিন বেছে নিন, হাল ছাড়বেন না।

### সোশ্যাল ফিচারের সঠিক ব্যবহার
- **মিউচুয়াল ফ্রেন্ডস:** **Friends** ট্যাবে সঠিক username বা ভেরিফায়েড email দিয়ে খুঁজুন; উভয়ের অনুমোদনেই ফ্রেন্ডশিপ তৈরি হয়।
- **নাজ (Nudges):** নিশ্চিত বন্ধুদের ৮টি প্রিসেট ইমোজি (`🔥`, `👏`, `💪`, `⭐`, `⚡`, `🎯`, `🏆`, `✨`) পাঠান।
- **লিডারবোর্ড:** কেবলমাত্র আপনার নিশ্চিত বন্ধুদের সাথেই স্ট্রিক ও আজকের অগ্রগতি তুলনা করে—অপরিচিত কেউ দেখতে পায় না।
- **ডাইরেক্ট মেসেজ (`💬` আইকন):** রিয়েল-টাইম চ্যাট, আনরিড কাউন্ট, রিপ্লাই, রিয়্যাকশন, **Edit** (`15` মিনিটের মধ্যে, সর্বোচ্চ `10` বার), **Delete for me** (৫ সেকেন্ড Undo সহ), **Delete for everyone / Unsend** (`60` মিনিটের মধ্যে) এবং **Report**।
- **প্রাইভেসি টিপস:** অপরিচিতরা আপনার ফ্রেন্ড লিস্ট, চ্যাট, email, blood group, class label বা Firebase UID দেখতে পায় না। চ্যাট মেনু (`···` বা long-press) থেকে অনুপযুক্ত মেসেজ রিপোর্ট করা যায়।

### AI Coach (ঐচ্ছিক)
- **☰ -> Upcoming Hub** (অথবা `/api/ai/coach`) থেকে রুটিন পরামর্শ নিতে পারেন।
- **কোন ডেটা ব্যবহৃত হয়:** শুধু আপনার প্রশ্ন এবং সর্বোচ্চ `20`টি স্যানিটাইজড হ্যাবিটের নাম (`60` অক্ষরের মধ্যে)। Google Gemini (`gemini-2.5-flash`)-এ পাঠানোর আগে email, ফোন নম্বর ও সিক্রেট প্যাটার্ন স্বয়ংক্রিয়ভাবে মুছে ফেলা হয়।
- **সীমাবদ্ধতা:** এটি কখনো পাসওয়ার্ড, প্রাইভেট চ্যাট বা পেমেন্ট ডেটা পড়ে না; Gemini কনফিগার না থাকলে বা ব্যর্থ হলে অফলাইন কোচ ইঞ্জিন উত্তর দেয়।

### থিম, অ্যালার্ম, PWA ইনস্টল ও Android অ্যাপ
- **৬টি থিম:** **⚙️ Settings -> Appearance** থেকে *Ember & Tide*, *Daylight*, *Sakura*, *Ocean*, *Sunset* এবং *Matrix* বেছে নিন।
- **অ্যালার্ম ও রিংটোন:** **☰ -> Alarms & Notifications** থেকে ৫টি সিন্থেসাইজার প্রিসেট (`ember`, `zen`, `cyber`, `energize`, `cascade`) বা কাস্টম অডিও ফাইল সেট করুন।
- **PWA ইনস্টল:** ব্রাউজারের **Install App / Add to Home Screen** দিয়ে অফলাইনেও ব্যবহার করুন (`manifest.json` + `sw.js`)।
- **Android অ্যাপ:** `https://appassets.androidplatform.net`-এর মাধ্যমে লোকাল WebView অ্যাসেট ও নেটিভ Google Credential Manager ব্যবহার করে।

### ব্যাকআপ, রিস্টোর ও ৩০ দিনের অ্যাকাউন্ট রিকভারি
- **Cloud Backup:** **⚙️ Settings -> Backup & Data** থেকে ক্লাউড স্ন্যাপশট সংরক্ষণ করুন (Cloud Firestore-এর `1 MiB` সীমার মধ্যে থাকতে সর্বোচ্চ `900 KB` অনুমোদিত)।
- **JSON Export/Import:** সম্পূর্ণ ব্যাকআপ `.json` ফাইল হিসেবে ডাউনলোড বা লোকালি রিস্টোর করুন।
- **অ্যাকাউন্ট ডিলিশন:** অ্যাকাউন্ট ডিলিট করলে **৩০ দিনের রিকভারি উইন্ডো** থাকে (`POST /api/user/restore` বা Google Sign-In-এর মাধ্যমে রিস্টোর); এরপর স্থায়ীভাবে সব ডেটা মুছে ফেলা হয়।

### কীবোর্ড ও অ্যাক্সেসিবিলিটি টিপস
- `Escape` চাপলে ড্রয়ার, Settings শিট, Messages হাব বা Help মডাল বন্ধ হয়।
- Daily হ্যাবিট ইনপুটে `Enter` চাপলে সরাসরি হ্যাবিট যোগ হয়।
- Android-এ হার্ডওয়্যার **Back** বাটন আগে খোলা শিট/ড্রয়ার বন্ধ করে, অন্য ট্যাব থেকে **Daily** ট্যাবে আনে, এবং কেবল Daily থেকেই অ্যাপ থেকে বের হয়।

### সাধারণ প্রশ্নোত্তর (FAQ)
- **ইন্টারনেট ছাড়া কি চলে?** হ্যাঁ, হ্যাবিট চেক-ইন এবং ক্যাশড UI `localStorage` ও `sw.js`-এ কাজ করে এবং অনলাইন হলে সিঙ্ক হয়।
- **আমার ডেটা কি নিরাপদ?** পাসওয়ার্ড `bcrypt` (cost 12) দিয়ে হ্যাশ করা, সেশন টোকেন SHA-256 হ্যাশ হিসেবে সংরক্ষিত এবং Firestore rules অন্যের ডেটা পড়া/লেখা ব্লক করে।
- **পাসওয়ার্ড ভুলে গেলে কী করব?** ভেরিফায়েড Google email লিংক থাকলে Google Sign-In দিয়ে ঢুকতে পারবেন; আলাদা পাসওয়ার্ড-রিসেট ইমেইল এখনো যুক্ত হয়নি।
- **Username পরিবর্তন করা যায়?** হ্যাঁ, **⚙️ Settings -> Account & Privacy -> Edit Profile** থেকে। এতে বন্ধু, চ্যাট, সেশন ও ক্যাশ অ্যাটমিকভাবে আপডেট হয়।
- **বন্ধুকে সার্চে পাওয়া যাচ্ছে না কেন?** সার্চ কেবল সঠিক username, ডিসপ্লে নামের প্রিফিক্স (`>= 3` অক্ষর) বা **ভেরিফায়েড** email খোঁজে; ডিলিটেড ও সিস্টেম অ্যাকাউন্ট লুকানো থাকে।
- **নাজ (Nudge) পৌঁছাচ্ছে না কেন?** দুজনকে অবশ্যই নিশ্চিত বন্ধু হতে হবে (`15/min` লিমিট) এবং প্রাপকের ভেরিফায়েড Firebase UID লিংক থাকতে হবে।

---

## ডেভেলপার ও সেলফ-হোস্টারদের জন্য Quick Start

### পূর্বশর্ত
- **Node.js `>= 20`** (`package.json` `engines.node`) ও `npm`
- **Java 17 + Firebase CLI** *(ঐচ্ছিক — শুধু `npm run test:rules` এবং `npm run test:store` ইমুলেটর টেস্ট চালানোর জন্য)*

### লোকাল মোডে চালানো (Firebase ছাড়াই)

```bash
git clone <your-repo-url>
cd HabbitTracker
npm ci
cp .env.example .env
```

`.env` ফাইলে লোকাল ডেভেলপমেন্টের জন্য ন্যূনতম ভ্যালু সেট করুন (`DB_STORAGE_MODE=local`):

```env
PORT=3000
NODE_ENV=development
DB_STORAGE_MODE=local
DB_PATH=./data/db.json
CORS_ORIGIN=http://localhost:3000
SESSION_SECRET=dev-local-session-secret-change-me-32chars
ADMIN_PASSWORD=dev-local-admin-password-16chars
PAYMENT_WEBHOOK_SECRET=dev-local-webhook-secret-32chars!!
MESSAGE_EVIDENCE_KEY=dev-local-evidence-key-32chars!!
```

সার্ভার চালু ও যাচাই করুন:

```bash
npm start
# ব্রাউজারে http://localhost:3000/login.html খুলুন
# অথবা হেলথ চেক করুন:
curl http://localhost:3000/api/health
```

> **প্রোডাকশন সিক্রেট যাচাই (`server.js`):** `NODE_ENV=production` অবস্থায় `SESSION_SECRET`, `PAYMENT_WEBHOOK_SECRET` বা `MESSAGE_EVIDENCE_KEY` অনুপস্থিত, `<32` অক্ষরের কম বা দুর্বল ডিফল্ট হলে, কিংবা `ADMIN_PASSWORD` `<16` অক্ষরের কম হলে, অথবা `RENDER`/`K_SERVICE`-এর সাথে `NODE_ENV=test` থাকলে সার্ভার চালু হবে না (`process.exit(1)`)।

### সব এনভায়রনমেন্ট ভেরিয়েবল

<details>
<summary>সম্পূর্ণ Environment Variable তালিকা (<code>.env.example</code> ও <code>server.js</code> থেকে)</summary>

| ভেরিয়েবল | আবশ্যক? | ডিফল্ট | গোপনীয়তা | বিবরণ |
|---|---|---|---|---|
| `PORT` | না | `3000` | পাবলিক | HTTP সার্ভার পোর্ট |
| `NODE_ENV` | হ্যাঁ | `development` | পাবলিক | `development`, `test`, বা `production` |
| `CORS_ORIGIN` | Prod-এ হ্যাঁ | Render origins | পাবলিক | কমা-সেপারেটেড অনুমোদিত অরিজিন (`*` নিষিদ্ধ) |
| `DB_STORAGE_MODE` | হ্যাঁ | Auto-detect | পাবলিক | `firestore` (প্রোডাকশন) বা `local` (`data/db.json`) |
| `DB_PATH` | না | `./data/db.json` | প্রাইভেট | লোকাল মোডে JSON ফাইল পাথ |
| `FIRESTORE_EMULATOR_HOST` | Emulator | Unset | পাবলিক | Firestore ইমুলেটর ঠিকানা (যেমন `127.0.0.1:8080`) |
| `SESSION_SECRET` | **হ্যাঁ** | নেই | **গোপন রাখুন** | সেশন/HMAC সিক্রেট (প্রোডাকশনে `>= 32` অক্ষর) |
| `SESSION_EXPIRY_HOURS` | না | `24` | পাবলিক | ইউজার সেশনের মেয়াদ (ঘণ্টায়) |
| `ADMIN_PASSWORD` | **হ্যাঁ** | নেই | **গোপন রাখুন** | অ্যাডমিন পাসফ্রেজ (`>= 16` অক্ষর) |
| `ADMIN_TOTP_SECRET` | ঐচ্ছিক | Unset | **গোপন রাখুন** | Base32 RFC 6238 TOTP সিক্রেট (অ্যাডমিন 2FA) |
| `ADMIN_SESSION_EXPIRY_HOURS` | না | `4` | পাবলিক | অ্যাডমিন সেশন মেয়াদ (ঘণ্টায়) |
| `PAYMENT_WEBHOOK_SECRET` / `STRIPE_WEBHOOK_SECRET` | **Prod-এ হ্যাঁ** | নেই | **গোপন রাখুন** | ওয়েবহুক HMAC-SHA256 সিক্রেট (`>= 32` অক্ষর) |
| `MESSAGE_EVIDENCE_KEY` | **Prod-এ হ্যাঁ** | নেই | **গোপন রাখুন** | `_message_evidence` AES-256-GCM কী (`>= 32` অক্ষর) |
| `MESSAGE_EVIDENCE_KEY_PREV` | ঐচ্ছিক | Unset | **গোপন রাখুন** | কী রোটেশনের সময় পুরনো ডিক্রিপশন কী |
| `MESSAGE_UNSEND_WINDOW_MINUTES` / `EDIT_WINDOW_MINUTES` / `RETENTION_DAYS` | না | `60` / `15` / `30` | পাবলিক | মেসেজ আনসেন্ড, এডিট ও এভিডেন্স রিটেনশন সময় |
| `GOOGLE_PROJECT_ID` / `FIREBASE_PROJECT_ID` | Firestore/Auth | Unset | পাবলিক | Firebase/GCP প্রজেক্ট আইডি |
| `GOOGLE_CLIENT_ID` / `GOOGLE_ANDROID_CLIENT_ID` | Google Auth | Unset | পাবলিক | Google Sign-In OAuth অডিয়েন্স ক্লায়েন্ট আইডি |
| `GOOGLE_AUTH_ENABLED` | না | `false` | পাবলিক | `true` হলে স্টার্টআপে `GOOGLE_CLIENT_ID` আবশ্যক |
| `FIREBASE_SERVICE_ACCOUNT_KEY` / `GOOGLE_APPLICATION_CREDENTIALS` | Firestore Prod | Unset | **গোপন রাখুন** | সার্ভিস অ্যাকাউন্ট JSON পাথ বা ইনলাইন JSON |
| `FIREBASE_API_KEY`, `AUTH_DOMAIN`, `STORAGE_BUCKET`, `MESSAGING_SENDER_ID`, `APP_ID`, `FIREBASE_CONFIG` | Client Firebase | Unset | পাবলিক ক্লায়েন্ট কনফিগ | `/api/config` দিয়ে ক্লায়েন্টে পাঠানো হয় |
| `GEMINI_API_KEY`, `AI_ENABLED`, `GEMINI_MODEL`, `GEMINI_TIMEOUT_MS` | ঐচ্ছিক (AI) | `-` / `true` / `gemini-2.5-flash` / `15000` | কী **গোপন রাখুন** | Gemini AI Coach কনফিগ ও কিল সুইচ |
| `AI_COACH_DAILY_LIMIT` / `MONTHLY_LIMIT` / `GLOBAL_MONTHLY_CAP` | না | `20` / `100` / `1000` | পাবলিক | `_usage`-এ সংরক্ষিত AI কোটা |
| `LOGIN_LOCKOUT_THRESHOLD` / `WINDOW_MS` / `BASE_MS` / `MAX_MS` | না | `5` / `900000` / `30000` / `1800000` | পাবলিক | প্রতি-অ্যাকাউন্ট লগইন লকআউট সময়সীমা |
| `REGISTRATION_ENABLED`, `MESSAGING_ENABLED`, `PAYMENTS_ENABLED`, `READ_ONLY_MODE` | না | `true`/`true`/`true`/`false` | পাবলিক | জরুরি ফিচার কিল সুইচ |
| `SSE_MAX_PER_USER` / `PER_IP` / `GLOBAL` / `LIFETIME_MS` | না | `5` / `15` / `500` / `1800000` | পাবলিক | `/api/messages/events` SSE ক্যাপ |
| `MAX_CONCURRENT_BCRYPT`, `MAX_QUEUED_BCRYPT`, `HTTP_*_TIMEOUT_MS` | না | `8`, `64`, `30s/15s/60s` | পাবলিক | CPU ও Slowloris DoS সুরক্ষা সীমা |
| `DISABLE_AUTH_RATE_LIMIT` / `TEST_AUTH_RATE_LIMIT` / `DEBUG` | শুধু Test/Dev | Unset | পাবলিক | টেস্ট ও ডিবাগ ফ্ল্যাগ |

</details>

---

## আর্কিটেকচার ওভারভিউ

সিস্টেম কনটেক্সট, কন্টেইনার, অথেনটিকেশন, মেসেজিং, ডেটা মডেল, ডিপ্লয়মেন্ট ও সিকিউরিটি লেয়ারসহ **৭টি Mermaid ডায়াগ্রাম** দেখতে [docs/architecture.md](docs/architecture.md) পড়ুন।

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

### টেক স্ট্যাক

| লেয়ার | প্রযুক্তি ও ভার্সন | কাজ |
|---|---|---|
| রানটাইম | Node.js `>= 20` | সার্ভার রানটাইম ও `node:test` |
| ব্যাকএন্ড API | `express` `^4.19.2` | REST API, স্ট্যাটিক allowlist, SSE |
| ভ্যালিডেশন ও সিকিউরিটি | `zod` `^4.6.5`, `helmet` `^8.3.0`, `cors` `^2.8.5`, `bcryptjs` `^3.0.3` | `.strict()` স্কিমা, CSP/HSTS, CORS, async হ্যাশিং |
| ডেটাবেস ও অথ | `firebase-admin` `^14.5.0`, `dotenv` `^17.4.2` | Cloud Firestore ও ID token যাচাই |
| ফ্রন্টএন্ড | Vanilla HTML/CSS/JS + Service Worker (`sw.js` `v21`) | অফলাইন-ফার্স্ট PWA ও `data-action` ডেলিগেশন |
| Android অ্যাপ | Kotlin `WebView` + `WebViewAssetLoader` + Credential Manager | বাইট-আইডেন্টিক্যাল ওয়েব অ্যাসেট র‍্যাপার |

### API ওভারভিউ

<details>
<summary>API রুট গ্রুপ, অথ ও রেট লিমিটার তালিকা (<code>server.js</code> থেকে)</summary>

| রুট গ্রুপ | অথ আবশ্যক? | রেট লিমিট / গার্ড | কাজ |
|---|---|---|---|
| `GET /`, `/login`, `/privacy-policy.html`, `/sw.js`, `/manifest.json`, `/css/*`, `/js/*` | পাবলিক (Allowlist) | `PUBLIC_STATIC_FILES` ম্যাপ | কেবল অনুমোদিত পাবলিক ফাইল সার্ভ করে (বাকি সব `404`) |
| `POST /api/auth/register`, `login`, `google`, `sync-offline-account`, `GET check-username` | পাবলিক | `authRateLimiter` + DB লকআউট | রেজিস্ট্রেশন, লগইন ও অফলাইন সিঙ্ক |
| `POST /api/auth/logout`, `logout-all`, `GET /api/config` | ঐচ্ছিক / `requireAuth` | টোকেন হ্যাশ যাচাই | সেশন বাতিল ও পাবলিক কনফিগ |
| `GET/PUT /api/user/profile`, `DELETE /api/user/account`, `POST /api/user/restore` | `requireAuth` / পাসওয়ার্ড | Zod `.strict()` + অ্যাটমিক রিনেম | প্রোফাইল আপডেট, ইউজারনেম পরিবর্তন, ৩০ দিনের রিকভারি |
| `GET/POST /api/sync`, `GET/POST /api/backup` | `requireAuth` | Free লিমিট (`<=5`), `900 KB` গার্ড | হ্যাবিট সিঙ্ক ও ক্লাউড ব্যাকআপ |
| `GET /api/users/search`, `/api/friends/*`, `/api/friends/nudge` | `requireAuth` | `30/min` search, `20/min` friend, `15/min` nudge | বন্ধু খোঁজা, রিকোয়েস্ট ও নাজ |
| `GET /api/messages/events`, `conversations`, `/:friend`, `POST/PATCH/DELETE/react/report` | `requireAuth` | SSE ক্যাপ ও `40/min` মেসেজ লিমিটার | রিয়েল-টাইম SSE ও চ্যাট |
| `GET /api/leaderboard`, `/api/challenges`, `POST /api/challenges/start` | `requireAuth` / পাবলিক ক্যাটালগ | সীমাবদ্ধ অ্যাক্টিভিটি স্ট্যাটস | বন্ধু লিডারবোর্ড ও চ্যালেঞ্জ প্যাক |
| `POST /api/ai/coach` | `requireAuth` | `5/min` বার্স্ট + `_usage` কোটা | ঐচ্ছিক Gemini AI Coach + অফলাইন ফলব্যাক |
| `POST /api/payments/create-order`, `/api/coupons/redeem`, `/api/payments/webhook`, `/api/upgrade` | `requireAuth` / HMAC | `PAYMENTS_ENABLED`; `/api/upgrade` `403` | অর্ডার/কুপন/ওয়েবহুক (`upgrade` এখনো নিষ্ক্রিয়) |
| `POST /api/admin/login`, `logout`, `GET /api/admin/stats`, `security-events`, `messages/:id/evidence` | `requireAdmin` | `__admin__` লকআউট + ঐচ্ছিক TOTP | অ্যাডমিন স্ট্যাটস, সিকিউরিটি ইভেন্ট ও এভিডেন্স |
| `POST /api/csp-report`, `GET /api/health`, `/robots.txt`, `/.well-known/security.txt` | পাবলিক | `30/min` CSP রিপোর্ট (`16 KB`) | CSP রিপোর্ট, হেলথ প্রোব ও সিকিউরিটি টেক্সট |

</details>

---

## সিকিউরিটি ও প্রাইভেসি সারসংক্ষেপ

- **ব্রাউজার ও ট্রান্সপোর্ট সুরক্ষা:** Helmet strict CSP (`script-src`-এ `unsafe-inline`/`unsafe-eval` নেই, `frame-ancestors 'none'`), HSTS, `Permissions-Policy`, `Referrer-Policy`, `/api/*`-এ `Cache-Control: no-store` এবং `Origin: null`/`file://` ব্লক।
- **অথ ও অ্যাক্সেস কন্ট্রোল:** Async `bcrypt` (cost 12) concurrency semaphore সহ, প্রতি-অ্যাকাউন্ট লকআউট, Google ID টোকেন ও `email_verified` যাচাই, SHA-256 হ্যাশড সেশন টোকেন এবং সব প্রাইভেট রুটে `requireAuth`/`requireAdmin`।
- **ভ্যালিডেশন ও ডেটা রুলস:** `.strict()` Zod স্কিমা, JSON নেস্টিং লিমিট (`<= 10`), SSRF ও magic-byte ইমেজ গার্ড, `users` বনাম `_private` আলাদা কালেকশন এবং deny-by-default `firestore.rules`।
- **স্বচ্ছতা নোট:** ডাইরেক্ট মেসেজ HTTPS ও প্ল্যাটফর্ম এনক্রিপশনে সুরক্ষিত, তবে **end-to-end encrypted (E2EE) নয়** (মডারেশন ও ডেলিভারির জন্য সার্ভার মেসেজ পড়তে পারে)।

বিস্তারিত দেখুন [SECURITY.md](SECURITY.md) এবং [privacy-policy.html](privacy-policy.html)-এ।

---

## টেস্টিং ও কোয়ালিটি

| কমান্ড | কী পরীক্ষা করে | যাচাইকৃত ফলাফল |
|---|---|---|
| `npm run check:sync` | ওয়েব ও Android-এর ১০টি সিঙ্কড ফাইলের SHA-256 মিল যাচাই | **10/10** synced |
| `npm test` | সব ইউনিট, সিকিউরিটি, অ্যাপ-ফ্লো, ক্লায়েন্ট ও adversarial টেস্ট + ফাজার | **284/284** পাস (**51** সুইট) |
| `npm run test:rules` | লোকাল Firestore Emulator-এ সিকিউরিটি রুলস টেস্ট | **21/21** পাস |
| `npm run test:store` | লোকাল Firestore Emulator-এ ইন্টিগ্রেশন ও কনকারেন্সি রেস টেস্ট | **14/14** পাস |

CI পাইপলাইন ([.github/workflows/ci.yml](.github/workflows/ci.yml)) সব GitHub Action ৪০-অক্ষরের commit SHA-তে পিন করে রাখে, `scripts/scan-secrets.js --all` দিয়ে সিক্রেট স্ক্যান করে, `npm audit --omit=dev --audit-level=high` (`0` production vulnerability) চালায় এবং সব টেস্ট ও অ্যাসেট সিঙ্ক যাচাই করে।

---

## Android অ্যাপ বিল্ড ও অ্যাসেট সিঙ্ক

Android অ্যাপ (`app/`) `WebViewAssetLoader` (`https://appassets.androidplatform.net`) দিয়ে `app/src/main/assets/` থেকে বাইট-আইডেন্টিক্যাল ওয়েব অ্যাসেট লোড করে।

```bash
# ওয়েব ফাইল পরিবর্তনের পর:
npm run sync:android
npm run check:sync

# Android APK বিল্ড:
./gradlew assembleDebug
./gradlew assembleRelease
```

> `keystore.properties`, `*.jks`/`*.keystore` এবং আসল `app/google-services.json` কখনো Git-এ কমিট করবেন না। Play Store রিলিজের আগে `app/build.gradle.kts`-এ `applicationId "com.example.habittracker"` পরিবর্তন করুন।

---

## ডিপ্লয়মেন্ট (Render ও Firebase)

> **হোস্টিং নোট:** অথ, সেশন, SSE ও Firestore-এর জন্য Node.js/Express সার্ভার আবশ্যক। শুধু স্ট্যাটিক হোস্টিং (Vercel static, Netlify static, GitHub Pages) `/api/*` ব্যাকএন্ড চালাতে পারে না।

1. **Render Web Service:** Build `npm ci`, Start `npm start`, Health Check `/api/health` এবং সব প্রোডাকশন সিক্রেট এনভায়রনমেন্ট ভেরিয়েবলে দিন।
2. **Firebase Console:** `npx firebase-tools deploy --only firestore:rules,firestore:indexes` চালান এবং `sessions`, `_webhook_events`, `_message_evidence`-এর `expiresAt` ফিল্ডে Firestore **TTL নীতি** চালু করুন ([docs/hosting.md](docs/hosting.md))।
3. **পোস্ট-ডিপ্লয় যাচাই:** `GET /api/health` (`200`), `/login.html` (CSP ত্রুটি ছাড়া লোড), এবং `GET /.env` / `/server.js` (`404`)।

---

## রোডম্যাপ

[FUTURE_WORK.md](FUTURE_WORK.md) অনুযায়ী **Planned** ধাপসমূহ:
- **Planned:** পেমেন্ট গেটওয়ে ইন্টিগ্রেশন (Stripe / SSLCommerz / bKash / Google Play IAP) চালু করে Pro আপগ্রেড সক্রিয় করা।
- **Planned:** Firebase Cloud Messaging (FCM) রিমোট পুশ নোটিফিকেশন।
- **Planned:** `pendingEmail` ভেরিফিকেশন ও পাসওয়ার্ড রিসেটের জন্য ইমেইল ডেলিভারি।

---

## অবদান, লাইসেন্স ও যোগাযোগ

- **অবদান রাখতে:** [CONTRIBUTING.md](CONTRIBUTING.md) দেখুন।
- **লাইসেন্স:** এখনো নির্ধারিত হয়নি *(রিপোজিটরিতে কোনো `LICENSE` ফাইল নেই)*।
- **সিকিউরিটি যোগাযোগ:** `<SECURITY_CONTACT_EMAIL>` ([SECURITY.md](SECURITY.md) দেখুন)।
