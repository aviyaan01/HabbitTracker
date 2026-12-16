# ADR 0018: UI Navigation, Mobile Bottom Bar, Unified Settings & Quick Messages Hub

- **Status:** Accepted
- **Date:** 2026-12-16
- **Branch:** `feat/ui-navigation-and-layout-review`

## Context
A multi-viewport (`360x640`, `390x844`, `768x1024`, `1280x800`) and 6-theme UI/UX audit identified four core usability problems:
1. **Unreachable Messaging:** Direct chat (`💬 Message`) was buried ~2,200–2,500px down inside the 3,762px-tall Account tab.
2. **Cramped Topbar & Scattered Settings:** The topbar squeezed a 47x25px theme pill, a duplicate user pill, and a 36x36px bell icon into one row, while Backup/Restore/Export/Import/Logout/Delete sat 2,634–3,599px down Account (with Export/Import duplicated on Monthly).
3. **Mobile Ergonomics & Contrast:** Main tabs sat at the top with 40px height / 4px gaps; Profile Hero crushed long Bengali names into 6 vertical lines; `+ Add` buttons failed WCAG AA contrast across all 6 themes; and Daylight theme had dark-on-dark Profile/Leaderboard cards.
4. **Hamburger Side Drawer Question:** Considered adding a `☰` side drawer for secondary actions.

## Decisions
1. **No Hamburger Side Drawer (`☰`):** Rejected because HabbitTracker has only 5 core destinations (`Daily`, `Weekly`, `Monthly`, `Friends`, `Profile`) and 2 global utilities (`Messages`, `Settings`). A left-edge drawer conflicts with Android 10+ edge-swipe Back gestures in WebView, hurts one-handed thumb reach, and lowers feature discoverability.
2. **5-Tab Mobile Bottom Bar (`<768px`) / Desktop Top Bar (`>=768px`):**
   - Promoted `Friends` (with Leaderboard, Search, Requests, Nudges) out of the monolithic Account tab into a first-class tab (`Daily`, `Weekly`, `Monthly`, `Friends`, `Profile`), all with consistent icon + label and `>= 48px` touch targets on mobile.
   - Added `env(safe-area-inset-bottom)` padding and automatic hiding while the software keyboard is open (`focusin`/`focusout` + `visualViewport` resize) for Android `adjustResize` compatibility.
   - Preserved `?tab=daily|weekly|monthly|account` deep links and added `?tab=friends` (plus `?tab=leaderboard` → `friends`).
3. **Clean Topbar (`💬` Messages + `⚙️` Settings):**
   - Removed the duplicate topbar user pill and tiny theme/bell controls once `#settings-modal` and `#messages-hub-modal` were in place.
   - Both icon buttons are `44x44px` with `aria-label`, visible `:focus-visible` rings, Escape-to-close, and focus return to opener.
   - Deferred a live unread messages badge until a dedicated backend API (`GET /api/messages/unread-count` + `POST /api/messages/:friendUsername/read` with `zod` validation, `requireAuth`, and tests) is approved.
4. **Android Hardware Back Button Without Changing `MainActivity.kt`:**
   - `MainActivity.kt` delegates hardware Back to `webView.goBack()` when `webView.canGoBack()` is true. By pushing History API state on non-Daily tab navigation and handling `popstate` in `js/app.js`, Back closes open sheets/modals first, then returns to `Daily`, then exits cleanly.
5. **Spacing Scale & WCAG AA Contrast:**
   - Added `--space-1`..`--space-6` (`4/8/12/16/24px`) tokens and `44px` minimum touch targets on primary controls.
   - Fixed `+ Add` button contrast (`>= 5.9:1` across all 6 themes), Daylight inactive tabs (`2.79:1` → `8.19:1`), Daylight wordmark, and Daylight Profile/Leaderboard/Friend/Cloud cards without altering the 6 theme palettes.
6. **Service Worker:** Bumped cache version to `habbittracker-v14` in `sw.js`.

## Consequences
- Every daily feature is reachable in 0–1 taps; every weekly or utility feature is reachable in 1–2 taps.
- Strict CSP (`no unsafe-inline`, `no unsafe-eval`, `no inline on*=`) is preserved with zero new dependencies.
- Web and `app/src/main/assets/` copies remain byte-identical via `npm run sync:android` and `npm run check:sync`.
