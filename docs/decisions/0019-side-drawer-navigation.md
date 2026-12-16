# 0019 — Side Drawer Navigation, 4-Tab Bottom Bar & Collapsible Desktop Drawer

- **Status:** Accepted (supersedes ADR 0018's no-drawer decision)
- **Date:** 2026-12-16
- **Branch:** `feat/ui-navigation-and-layout-review`

## Context
After reviewing the 5-tab layout from ADR 0018, the user requested a clearer separation between daily core views and secondary account/utility destinations, with an explicit left side drawer opened by a topbar hamburger button (`☰`).

## Decision
1. **Topbar (`<768px` and `≥768px`):**
   - Left: `[☰ menu]` (`#topbar-menu-btn`, `44×44px`) + Brand (`HabbitTracker`), separated by `8px`.
   - Right: `[💬 Messages]` (`#topbar-messages-btn`, `44×44px`) + `[⚙️ Settings]` (`#topbar-settings-btn`, `44×44px`) with `8px` gap. Settings occupies the exact rightmost position previously held by the bell button. Theme pill and duplicate user pill remain removed.
2. **Left Side Drawer (`#nav-drawer`):**
   - Opened **only** via the `☰` button — no left-edge swipe gesture is attached, avoiding conflicts with Android's system edge-back gesture in WebView.
   - Accessible dialog (`role="dialog"`, `aria-modal="true"`, `aria-labelledby="nav-drawer-title"`), `aria-expanded` on `#topbar-menu-btn`, `Tab` focus trap, `Escape` and backdrop click to close with focus returned to `☰`, and `body.drawer-open` scroll lock.
   - Header displays avatar, full name, `@username`, and plan badge; tapping opens Profile (`setTab('account')`).
   - Grouped links:
     - Core destinations: Profile, Friends & Requests (with pending badge), Leaderboard, History.
     - Tools: Alarms & Notifications (replaces the old topbar bell; opens `#ringtone-settings-modal`), Challenges / AI Coach / Upgrade hub (opens `#pricing-modal`).
     - Support: Help (opens `#help-modal`), Privacy Policy (`privacy-policy.html`).
     - Footer (separated): Log out.
   - **Delete Account is strictly excluded from the drawer** and remains only inside Settings (`⚙️`) behind its confirmation flow.
3. **Settings Sheet (`#settings-modal`):**
   - Consolidates Appearance (6 themes), Backup & Data (cloud backup/restore, JSON export/import, clear local data; duplicate Monthly Data Management block removed), Account & Privacy (Edit Profile, Change Password, Privacy Info, Log Out, Delete Account), and a link to Alarms & Notifications.
4. **Bottom Navigation (`<768px`) & Desktop Layout (`≥768px`):**
   - Mobile (`<768px`): 4-item fixed bottom bar (`Daily`, `Weekly`, `Monthly`, `Friends`), each with icon + label and `>=48px` height, safe-area inset padding, and hidden when the on-screen keyboard is open (`body.keyboard-open`).
   - Desktop (`≥768px`): keeps the 4-item top tab bar plus the **collapsible** left side drawer (`☰`) rather than an always-visible permanent sidebar. A collapsible drawer preserves full horizontal width for the 7-day weekly matrix and 52-week heatmap at `768px–1024px` tablet/desktop viewports while maintaining one unified DOM/state model across all viewports.
   - Backward-compatible URLs: `?tab=daily|weekly|monthly|friends|account|leaderboard|history` all remain functional (`?tab=account` opens Profile).
5. **Android Back Button:**
   - Handled via History API `pushState` / `popstate` in `js/app.js`: closes open drawer/settings/messages/help/chat sheets first, then returns from any non-Daily tab to `Daily`, then exits on the next Back press. `MainActivity.kt` required no modification.
6. **Strict CSP & Asset Sync:**
   - Zero new dependencies; no inline scripts, styles, or `on*=` attributes; all interactions use `data-action` delegation.
   - Service worker bumped to `habbittracker-v15`; root and `app/src/main/assets/` stay byte-identical via `npm run sync:android` and `npm run check:sync`.

## Consequences
- Daily, Weekly, Monthly, and Friends are 1 tap away on mobile with larger touch targets (`4` items instead of `5`).
- Messages and Settings are 1 tap away from the topbar on every screen.
- Secondary destinations (Profile, Leaderboard, History, Alarms & Notifications, Upcoming Hub, Help, Privacy Policy, Log out) are cleanly organized inside the accessible side drawer with zero lost features.
