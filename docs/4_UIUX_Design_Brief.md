# HabbitTracker — UI/UX Design Brief
**Version:** 1.2  
**Date:** September 2026  
**Author:** Design & Engineering Team  
**Status:** Live / Approved  

---

## 1. Design Philosophy

HabbitTracker's design is built on three core principles:

1. **Premium Dark-First (Ember & Tide)** — A rich, dark obsidian interface (`#120E0C` & `#171210`) with glowing Ember accents (`#FF5A36`) that feels sophisticated and eliminates eye strain during day and evening use
2. **Clarity Under Complexity** — Complex data (streaks, Codeforces-style analytics, audio waveforms) is presented in simple, scannable formats
3. **Motion as Feedback** — Every user action has a micro-animation (confetti, glowing selection windows, pulsing bell, toast slide-ins) that confirms the action and delights the user

### Design Inspiration
- **Codeforces & GitHub** for the 53-week analytics heatmap with top month headers, left weekday labels (`Mon`, `Wed`, `Fri`, `Sun`), and summary bar
- **Instagram Stories & Reels** for the 30-second music segment trimmer with interactive waveform track, glowing selection window, and scrubbing slider
- **Linear's** minimal dark UI for the card layouts and glassmorphism panels
- **Duolingo's** gamification approach for streaks and challenges

---

## 2. Design System

### 2.1 Color Palette — Default (Dark) Theme

| Token | Hex | Usage |
|-------|-----|-------|
| `--ink` | `#F8FAFC` | Primary text, labels |
| `--paper` | `#0B0F19` | Background |
| `--card` | `rgba(22,29,48,0.7)` | Card backgrounds |
| `--line` | `rgba(255,255,255,0.06)` | Borders, dividers |
| `--muted` | `#64748B` | Secondary text, hints |
| `--track` | `#1E293B` | Progress bar tracks |
| `--accent` | `#10B981` | Primary action (Emerald Green) |
| `--danger` | `#EF4444` | Errors, missed states |
| `--violet` | `#6366F1` | Pro features, auth actions |
| `--gold` | `#F59E0B` | Streaks, achievement badges |

### 2.2 Color Palette — Premium Themes

#### Sakura 🌸
| Token | Value |
|-------|-------|
| `--paper` | `#1a0a1a` |
| `--card` | `rgba(45,15,45,0.75)` |
| `--accent` | `#f472b6` |
| `--violet` | `#e879f9` |
| Background Gradient | `radial-gradient(ellipse at top, #2d1535, #1a0a1a)` |

#### Ocean 🌊
| Token | Value |
|-------|-------|
| `--paper` | `#030d1a` |
| `--card` | `rgba(5,30,60,0.75)` |
| `--accent` | `#38bdf8` |
| `--violet` | `#818cf8` |
| Background Gradient | `radial-gradient(ellipse at top, #0c2340, #030d1a)` |

#### Sunset 🌅
| Token | Value |
|-------|-------|
| `--paper` | `#1c0a00` |
| `--card` | `rgba(50,20,5,0.75)` |
| `--accent` | `#fb923c` |
| `--violet` | `#f43f5e` |
| Background Gradient | `radial-gradient(ellipse at top, #3d1a05, #1c0a00)` |

#### Matrix 💻
| Token | Value |
|-------|-------|
| `--paper` | `#000d00` |
| `--card` | `rgba(0,25,0,0.75)` |
| `--accent` | `#22c55e` |
| `--violet` | `#16a34a` |
| Background Gradient | `radial-gradient(ellipse at top, #001500, #000d00)` |

### 2.3 Pro Gradient
```css
--pro-grad: linear-gradient(135deg, #6366F1, #8B5CF6, #EC4899)
```
Used for: Pro badges, pricing CTA buttons, success overlay, premium indicators.

---

## 3. Typography

### 3.1 Font Families

| Font | Source | Usage |
|------|--------|-------|
| Plus Jakarta Sans | Google Fonts | Body text, labels, buttons, headings |
| JetBrains Mono | Google Fonts | Timestamps, percentages, codes, stat values |
| System Fallback | `-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif` | Fallback when fonts fail |

### 3.2 Type Scale

| Style | Font | Size | Weight | Use Case |
|-------|------|------|--------|----------|
| App Title | Plus Jakarta Sans | 20px | 800 | "HabbitTracker" in brand |
| Section Heading | Plus Jakarta Sans | 18px | 800 | Modal titles |
| Card Title | Plus Jakarta Sans | 15px | 800 | Pricing card names |
| Body | Plus Jakarta Sans | 14.5px | 600 | Habit names |
| Body Secondary | Plus Jakarta Sans | 13px | 400 | Descriptions |
| Label | JetBrains Mono | 11.5px | 600 | Section headings (uppercase) |
| Badge | JetBrains Mono | 10.5px | 700 | Reminder badges, streak badges |
| Micro | JetBrains Mono | 9px | 600 | Heatmap legend, hints |
| Stat Value | JetBrains Mono | 22px | 700 | Stats dashboard numbers |
| Share Number | Plus Jakarta Sans | 56px | 800 | Share streak count |

---

## 4. Spacing & Layout

### 4.1 Container
- **Max Width:** 700px (centered)
- **Padding:** 24px (top/sides), 100px (bottom for tab clearance)
- **Mobile Padding:** 16px (sides), 100px (bottom)

### 4.2 Spacing Scale
| Token | Value | Usage |
|-------|-------|-------|
| xs | 4px | Icon gaps, badge padding |
| sm | 8px | Button padding, row gaps |
| md | 12px | Card gaps, section margins |
| lg | 16px | Card padding, modal padding |
| xl | 20px | Card margin, section margin |
| 2xl | 24px | Top bar margin, large gaps |

### 4.3 Border Radius Scale
| Token | Value | Usage |
|-------|-------|-------|
| sm | 6px | Small badges |
| md | 8px | Input fields, small buttons |
| lg | 10px | Buttons, modal actions |
| xl | 12px | Small cards |
| 2xl | 14px | Day cards, nav buttons |
| 3xl | 16px | Challenge cards, modals |
| 4xl | 18px | Main cards, pricing cards |

---

## 5. Component Specifications

### 5.1 Card Component
```
Background: rgba(22, 29, 48, 0.70)       ← Glassmorphism
Border: 1px solid rgba(255,255,255,0.06)
Border Radius: 18px
Padding: 20px
Shadow: 0 12px 32px rgba(0,0,0,0.25)
Backdrop Filter: blur(16px)
Margin Bottom: 20px
```

### 5.2 Tab Bar
```
Background: rgba(15, 23, 42, 0.60)
Border: 1px solid rgba(255,255,255,0.06)
Border Radius: 14px
Padding: 4px (inner)
Gap between tabs: 4px

Active Tab:
  Background: rgba(255,255,255,0.08)
  Border: 1.5px solid rgba(255,255,255,0.05)
  Shadow: 0 4px 12px rgba(0,0,0,0.15)
  Backdrop Filter: blur(5px)

Inactive Tab:
  Color: #64748B (muted)
  Hover: color = #F8FAFC, bg = rgba(255,255,255,0.03)
```

### 5.3 Checkbox Component
```
Default State:
  Size: 22x22px
  Border: 2px solid #64748B
  Border Radius: 7px
  Background: transparent
  
Hover State:
  Border: 2px solid #F8FAFC
  Transform: scale(1.05)

Completed State:
  Background: linear-gradient(135deg, #10B981, #059669)
  Border: transparent
  Shadow: 0 0 10px rgba(16,185,129,0.45)
  Icon: white checkmark (13x13px)
  
Missed State:
  Border: rgba(255,255,255,0.05)
  Background: rgba(255,255,255,0.02)
  Cursor: not-allowed
  Opacity: 0.30
  
Freemium Lock State:
  Shows 🔒 icon in red-tinted box
```

### 5.4 Donut Chart (SVG)
```
Sizes:
  - Daily progress: 110px, stroke 12px
  - Weekly progress: 90px, stroke 10px
  - Monthly progress: 100px, stroke 11px
  - Day card: 64px, stroke 7px
  - History: 100px, stroke 11px

Colors:
  Track: var(--track) = #1E293B
  Fill: var(--accent) = #10B981
  Label: var(--ink) = #F8FAFC (bold, size = donut*0.22)
  Goal tick: var(--ink) line indicating goal %

Animation:
  stroke-dashoffset transition: 0.3s ease
```

### 5.5 Buttons

#### Primary Action Button
```css
background: linear-gradient(135deg, #10B981, #059669)
color: #fff
border: none
border-radius: 10px
padding: 0 18px
font-weight: 700
font-size: 14px
shadow: 0 4px 12px rgba(16,185,129,0.20)
hover: translateY(-1px), shadow: 0 6px 16px rgba(16,185,129,0.30)
active: translateY(0)
```

#### Pro Upgrade Button
```css
background: linear-gradient(135deg, #6366F1, #8B5CF6, #EC4899)
color: #fff
border-radius: 10px
padding: 9px 18px
font-weight: 800
shadow: 0 4px 14px rgba(99,102,241,0.40)
hover: translateY(-1px), shadow larger
```

#### Icon Button (Edit/Delete/Bell)
```css
size: 28x28px
border-radius: 8px
background: transparent
color: #64748B (muted)
hover: bg rgba(255,255,255,0.05), color var(--ink), scale(1.05)
active: scale(0.95)
transition: all 0.15s ease
```

### 5.6 Badge Types

| Badge | Style | Color |
|-------|-------|-------|
| Streak 🔥 | Mono 10.5px, amber bg | #F59E0B |
| Reminder ⏰ | Mono 10.5px, violet bg | #6366F1 |
| Missed | Mono 10px, red bg | #EF4444 |
| Sync: synced | Mono 8px, green bg | #10B981 |
| Sync: pending | Mono 8px, amber bg, pulsing | #F59E0B |
| Sync: offline | Mono 8px, red bg | #EF4444 |
| Pro | Gradient bg | #6366F1 → #EC4899 |
| Days | Mono 10px, muted | #64748B |

### 5.7 Input Fields
```css
border: 1px solid rgba(255,255,255,0.06)
border-radius: 10px
padding: 10px 12px
font-size: 14px
background: rgba(15, 23, 42, 0.40)
color: #F8FAFC
placeholder: #64748B

focus:
  border-color: var(--accent)
  box-shadow: 0 0 0 2px rgba(16,185,129,0.20)
  background: rgba(15, 23, 42, 0.60)
```

### 5.8 Toast Notification
```css
position: fixed
top: 20px
left: 50% (centered)
max-width: 88vw
background: rgba(15, 23, 42, 0.92)
backdrop-filter: blur(10px)
border: 1px solid rgba(255,255,255,0.10)
border-radius: 14px
padding: 14px 24px
font-size: 14px
font-weight: 700
shadow: 0 12px 40px rgba(0,0,0,0.50)
animation: toastIn 0.35s cubic-bezier(0.175, 0.885, 0.32, 1.275)
duration: 6 seconds (default)
exit: opacity fade 0.3s
```

### 5.9 Alarm & Ringtone Settings Modal
```css
max-width: 540px
border-radius: 24px
background: rgba(23, 18, 16, 0.92) (Glassmorphism)
border: 1px solid rgba(255, 255, 255, 0.12)
box-shadow: 0 24px 60px rgba(0, 0, 0, 0.75)
preset grid: 2 columns, repeat(auto-fill, minmax(170px, 1fr))
preset card: background rgba(255,255,255,0.035), border 1.5px solid line, hover translateY(-2px)
selected preset: background rgba(255,90,54,0.12), border var(--ember), glow 0 0 16px rgba(255,90,54,0.28)
```

### 5.10 Instagram-Style 30s Audio Trimmer (`.insta-audio-selector`)
```css
background: rgba(18, 14, 12, 0.92)
border: 1px solid rgba(255, 255, 255, 0.12)
border-radius: 16px
waveform track: height 72px, background rgba(255,255,255,0.03), 48 organic wave bars
highlight window: border 3px solid var(--ember), background rgba(255,90,54,0.28), box-shadow 0 0 18px rgba(255,90,54,0.45)
window width: Math.min(100%, (30 / duration) * 100%)
window left: (startOffset / duration) * 100%
range slider thumb: width 24px, height 24px, gradient(var(--ember), #ff7252), 2px white border
```

### 5.11 Active Ringing Alarm Banner (`#active-ringing-alarm-banner`)
```css
position: fixed, top 14px, left 50%, transform translateX(-50%)
width: min(94vw, 560px), z-index: 999999
background: linear-gradient(135deg, #2b130e 0%, #1e110c 100%)
border: 2px solid var(--ember)
border-radius: 20px
box-shadow: 0 12px 40px rgba(255, 90, 54, 0.5), 0 0 50px rgba(0, 0, 0, 0.9)
bell animation: bellRingAnim 1.4s infinite ease-in-out (-22deg to +22deg rotation)
countdown progress: 4px height, background linear-gradient(90deg, var(--ember), var(--gold))
stop button: linear-gradient(135deg, #ff3b30, #ff5a36), border-radius 12px, font-weight 800
```

### 5.12 Codeforces-Style 53-Week Activity Heatmap
```css
summary bar: flex, font-family JetBrains Mono, font-size 11px, gold highlight for longest streak
month row: 53 slots, width 12px, margin-right 3.5px, absolute positioned labels with overlap prevention
weekday column: width 22px, font-size 9px, text-align right, aligned Mon (Row 1), Wed (Row 3), Fri (Row 5), Sun (Row 7)
heatmap cells: 12px x 12px, border-radius 3px, gap 3.5px, 4 levels of emerald/ember glow
scrollbar: custom styled, auto-scrolls to rightmost (current) week on load
```

---

## 6. Animations & Motion

### 6.1 Animation Inventory

| Animation | Element | Type | Duration | Easing |
|-----------|---------|------|----------|--------|
| Confetti | Canvas particles | Gravity simulation | ~3-5s | Physics |
| Toast entrance | Toast div | Slide up + fade | 0.35s | Spring (0.175, 0.885, 0.32, 1.275) |
| Modal open | Overlay + card | Fade + slide up | 0.25s | ease |
| Pro badge pop | Success circle | Scale from 0 | 0.5s | Spring |
| Success overlay | Div | Fade in | 0.3s | ease |
| Donut progress | SVG circle | dash offset | 0.3s | ease |
| Habit toggle | Checkbox | Scale 1→1.05 | 0.15s | ease |
| Card hover | Card | translateY(-2px) | 0.2s | ease |
| Tab active | Tab | background change | 0.2s | cubic-bezier(0.4,0,0.2,1) |
| Sync badge pulse | Badge | opacity 0.6→1 | 1.2s | infinite alternate |

### 6.2 Confetti Specification
```
Particle count: 150
Origin: bottom center (canvas.width/2, canvas.height+20)
Velocity X: random ±7.5 (horizontal spread)
Velocity Y: random -10 to -30 (upward burst)
Gravity: +0.5 per frame
Air resistance: ×0.98 per frame on X
Rotation: random, increments by rotSpeed per frame
Colors: #10B981, #6366F1, #3B82F6, #EF4444, #F59E0B, #EC4899
Shape: Rectangle (r×r*2, r×r*1.5)
```

---

## 7. Screen Layouts

### 7.1 Daily Tab Layout
```
┌──────────────────────────────────────────┐
│  TOPBAR                                  │
│  [🔥 HabbitTracker ⭐PRO]    [synced] [rafi] │
└──────────────────────────────────────────┘
┌──────────────────────────────────────────┐
│  TAB BAR                                 │
│  [Daily] [Weekly] [Monthly] [History]    │
│  [🤖] [🏆] [📊] [💎]                   │
└──────────────────────────────────────────┘
┌──────────────────────────────────────────┐
│  STATS BAR (today only)                  │
│  🔥 5   |   14   |   87                 │
│  Best   | Week   | All Time             │
│  ████░░░░ (7-day sparkline)              │
└──────────────────────────────────────────┘
┌──────────────────────────────────────────┐  ← Only for free users
│  💎 UPGRADE BANNER                       │
│  "Upgrade to Pro — ৳199/mo"             │
│  [Upgrade Now →]                         │
└──────────────────────────────────────────┘
┌──────────────────────────────────────────┐
│  CARD: TODAY (nav ← Jul 30 →)           │
│         ┌───────┐                        │
│         │  72%  │ ← Donut chart          │
│         └───────┘                        │
│  Completed 13  |  Total 18               │
└──────────────────────────────────────────┘
┌──────────────────────────────────────────┐
│  CARD: HABITS                            │
│  ☐ Cold shower  ⏰07:00  🔥5            │
│  ✓ Gym          ⏰08:00  (done)          │
│  ☐ Read 10 pages                         │
│  ☐ Budget tracking                       │
│  ☐ Studying                              │
│  🔒 Morning run  [Unlock Pro]  ← free   │
│                                          │
│  [__________ Add new habit __] [+ Add]   │
└──────────────────────────────────────────┘
┌──────────────────────────────────────────┐
│  CARD: TODAY'S TASKS                     │
│  ☐ Review notes                          │
│  ✓ Buy groceries                         │
│  [__________ Add new task ____] [+ Add]  │
└──────────────────────────────────────────┘
```

### 7.2 Pricing Modal Layout
```
┌───────────────────────────────────────────────────────┐
│                        [✕]                            │
│           💎                                           │
│    Upgrade to HabbitTracker                                 │
│   Unlock AI coaching, unlimited habits...              │
│                                                        │
│  ┌─────────┐  ┌──────────────┐  ┌─────────────────┐  │
│  │  Free   │  │⭐ Pro POPULAR│  │      Team       │  │
│  │   ৳0   │  │ ৳199/month  │  │ ৳999/team/mo   │  │
│  │        │  │              │  │                 │  │
│  │✓ 5 hab │  │✓ Unlimited   │  │✓ Everything Pro│  │
│  │✓ Basic │  │✓ AI Coach    │  │✓ 10 members    │  │
│  │✗ AI    │  │✓ Challenges  │  │✓ Team dashboard│  │
│  │✗ Chall │  │✓ Heatmap     │  │✓ Custom chall  │  │
│  │✗ Heatm │  │✓ Themes      │  │✓ API access    │  │
│  │        │  │✓ Share/Refer │  │                 │  │
│  │[Current│  │[Start Trial] │  │[Contact Sales]  │  │
│  └─────────┘  └──────────────┘  └─────────────────┘  │
│              7 days free, cancel anytime               │
└───────────────────────────────────────────────────────┘
```

### 7.3 Analytics Heatmap & Weekly Consistency Pattern Layout
```
┌──────────────────────────────────────────────────────┐
│  CARD: Habit Heatmap — Last 53 Weeks                 │
│                                                       │
│  Jan  Feb  Mar  Apr  May  Jun  Jul                   │
│  ░░░░ ░░▒▒ ░▒▒▒ ▒▒▓▓ ▒▓▓▓ ▓▓▓▓ ▓▓▓▓                │
│  ░░░░ ░░▒▒ ░▒▒▒ ▒▒▓▓ ▒▓▓▓ ▓▓▓▓ ▓▓▓▓                │
│  (53 columns × 7 rows of Mon–Sun cells)              │
│                                                       │
│  Less ░▒▓█ More                                      │
└──────────────────────────────────────────────────────┘
┌──────────────────────────────────────────────────────┐
│  CARD: Performance Insights                           │
│  ┌──────────────┐  ┌──────────────┐                  │
│  │ Best Day     │  │ Needs Work   │                  │
│  │ 🏆 Mon       │  │ ⚠️ Thu       │                  │
│  │ Avg 85%      │  │ Avg 20%      │                  │
│  └──────────────┘  └──────────────┘                  │
│  ┌──────────────┐  ┌──────────────┐                  │
│  │ Trend (7-day)│  │ Total Done   │                  │
│  │ 📈 Improving │  │ 247          │                  │
│  │ 78% vs 65%   │  │ All-time     │                  │
│  └──────────────┘  └──────────────┘                  │
│                                                       │
│  WEEKLY CONSISTENCY PATTERN        Best: Mon (85%)   │
│  ┌──────────────────────────────────────────────────┐ │
│  │ 85%   60%   75%   20%   50%   90%   40%          │ │
│  │  █     █     █     ░     █     █     █           │ │
│  │  █     █     █     ░     █     █     █           │ │
│  │ Mon⭐  Tue   Wed   Thu   Fri   Sat   Sun          │ │
│  └──────────────────────────────────────────────────┘ │
└──────────────────────────────────────────────────────┘
```

### 7.4 Friends & Social Accountability Layout
```
┌──────────────────────────────────────────────────────┐
│  👥 Friends & Habit Partners (3)        [+ Find] [🔄]│
│  ──────────────────────────────────────────────────  │
│  🏆 Friends Consistency League                       │
│  ┌───────────────┐ ┌───────────────┐ ┌─────────────┐ │
│  │ 🥇 1st Place  │ │ 🥈 2nd Place  │ │ 🥉 3rd Place│ │
│  │ @anvvi01      │ │ @habits_pro   │ │ @john_doe   │ │
│  │ 5d streak     │ │ 3d streak     │ │ 1d streak   │ │
│  └───────────────┘ └───────────────┘ └─────────────┘ │
│                                                       │
│  ┌─────────────────────────────────────────────────┐ │
│  │ 🔎 Search & Connect with Friends    🌐 Online   │ │
│  │ [ Search friends by username, name, email... ]  │ │
│  │ [ 🔍 Search ]                                   │ │
│  │                                                 │ │
│  │ Inline Results:                                 │ │
│  │ [Avatar] Shashwoto Das (@anvvi01)  [+ Add Friend]││
│  └─────────────────────────────────────────────────┘ │
│                                                       │
│  👥 My Friends (3)                                    │
│  [Avatar] Friend User • 🔥 5d streak • [⚡ Nudge]     │
└──────────────────────────────────────────────────────┘
```

### 7.5 Rock-Solid Cloud & Local Backup Hub Layout
```
┌──────────────────────────────────────────────────────┐
│  🛡️ Cloud Account & Local Backup Hub                 │
│  ☁️ Synced: Today at 3:45 PM           🟢 Cloud Ready│
│  ──────────────────────────────────────────────────  │
│  [☁️ Backup to Cloud Account] [📥 Restore from Cloud] │
│  [💾 Download Backup JSON]    [📂 Restore from JSON]  │
│                                                       │
│  Google Drive Personal Storage (Optional):           │
│  [☁️ Google Drive Backup]     [📥 Google Drive Restore]│
│                                                       │
│  💡 Solid Backup Guarantee: Zero-OAuth cloud sync and │
│     offline JSON file work 100% without Google 403.   │
└──────────────────────────────────────────────────────┘
```

---

## 8. Responsive Design

### 8.1 Breakpoints
| Breakpoint | Width | Behavior |
|------------|-------|----------|
| Desktop | > 600px | Full layout, max-width 700px centered |
| Mobile | ≤ 600px | Reduced padding, stacked pricing cards |
| Small Mobile | ≤ 380px | 2-column stats, 3-column theme grid |

### 8.2 Mobile-Specific Adjustments
```css
@media (max-width: 600px) {
  .app { padding: 16px 12px 100px; }
  .brand h1 { font-size: 16px; }
  .tabs .tab { font-size: 11px; padding: 8px 3px; }
  .card { padding: 16px 14px; border-radius: 14px; }
  .pricing-cards { grid-template-columns: 1fr; }
  .challenge-grid { grid-template-columns: 1fr 1fr; }
  .share-actions { flex-direction: column; }
}

@media (max-width: 380px) {
  .stats-grid { grid-template-columns: 1fr 1fr; }
  .theme-grid { grid-template-columns: repeat(3, 1fr); }
  .challenge-grid { grid-template-columns: 1fr; }
}
```

---

## 9. Accessibility Guidelines

### 9.1 ARIA Roles
| Element | ARIA Role/Attribute |
|---------|-------------------|
| Habit checkbox | `role="checkbox"`, `aria-checked` |
| Tab bar | `role="tablist"`, `aria-label="Navigation"` |
| Each tab | `role="tab"`, `aria-selected` |
| Main content | `role="main"`, `id="main-content"` |
| Toast | `role="alert"`, `aria-live="assertive"` |
| Auth modal | `role="dialog"`, `aria-hidden` |
| Donut chart | `role="img"`, `aria-label="{pct}% completed"` |
| Habit row | `role="listitem"` |
| History card | `role="button"`, `aria-pressed` |

### 9.2 Color Contrast
| Foreground | Background | Ratio | Pass |
|------------|------------|-------|------|
| `#F8FAFC` (ink) | `#0B0F19` (paper) | 15.2:1 | ✅ AAA |
| `#10B981` (accent) | `#0B0F19` | 5.8:1 | ✅ AA |
| `#64748B` (muted) | `#0B0F19` | 4.6:1 | ✅ AA |
| `#F59E0B` (gold) | `#0B0F19` | 7.2:1 | ✅ AAA |

### 9.3 Keyboard Navigation
- All buttons and interactive elements are focusable
- Day navigation supports `Enter` and `Space` keys
- Form inputs support `Enter` key to submit
- Tab order follows visual layout

---

## 10. Design Deliverables Checklist

| Deliverable | Status |
|-------------|--------|
| ✅ Color token system (CSS variables) | Complete |
| ✅ Typography scale defined | Complete |
| ✅ 5 premium themes designed | Complete |
| ✅ All card component styles | Complete |
| ✅ Pricing modal layout | Complete |
| ✅ AI Coach panel | Complete |
| ✅ Challenge store cards | Complete |
| ✅ Heatmap visualization | Complete |
| ✅ Share streak card | Complete |
| ✅ Theme switcher UI | Complete |
| ✅ Referral program UI | Complete |
| ✅ Toast notification system | Complete |
| ✅ Viewport-centered modal overlay system (z-index 999999, flex center) | Complete |
| ✅ Compact direct Logout confirmation modal (Instagram/Spotify style) | Complete |
| ✅ Sleek glassmorphism secondary buttons (btn-secondary dark glass token) | Complete |
| ✅ Success/Pro upgrade overlay | Complete |
| ✅ Confetti animation | Complete |
| ✅ Responsive layouts (mobile) | Complete |
| ✅ Accessibility attributes | Complete |
| ⬜ Figma design file | Pending |
| ⬜ Icon library specification | Pending |
| ⬜ Dark/light mode toggle | Phase 2 |
