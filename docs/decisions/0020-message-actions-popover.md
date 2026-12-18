# ADR 0020: Anchored Message Actions Popover & Chat UX Hardening

- **Date:** 2026-12-18
- **Status:** Accepted
- **Branch:** `fix/message-actions-popover`

## Context
Live Chrome/Android WebView QA of `#direct-chat-modal` identified five interacting bugs:
1. `#msg-action-menu` was rendered outside `#direct-chat-modal` as a second top-level `.modal-overlay.msg-menu-overlay` (`z-index: 10050`), losing to `.modal-overlay` (`z-index: 999999`), applying full-viewport `backdrop-filter: blur(12px)`, and appearing centered/bottom-docked far from the tapped `⋯` button.
2. `openMessageActionMenu` pushed `{ sheet: "msg-menu" }` to `history` without balancing closes via ✕, backdrop, Escape, or action selection, while `openDirectChatModal` pushed no `{ sheet: "chat" }` state—causing subsequent Back presses or overlay mismatches to close the whole chat.
3. Slow/lost first taps came from `.modal-overlay` stacking/blur interference, global `touchstart` 500ms long-press timers firing on buttons, and 4-second polling `renderDirectMessages` replacing DOM nodes between `pointerdown` and `click` or dropping `lastMsgMenuOpener` / scroll position.
4. Edit mode left `.chat-snapshot-share-btn` visible, omitted a preview of the message being edited, and could squeeze `.chat-thread-container` on `360×640` viewports when the on-screen keyboard was open (`adjustResize`).
5. `.chat-thread-container` lacked `scrollbar-width` / `::-webkit-scrollbar` theming, showing bright white native scrollbars on dark themes.

## Decision
1. **In-Dialog Popover & Narrow Bottom Sheet:** Moved `#msg-action-menu`, `#msg-unsend-confirm-modal`, and `#msg-info-modal` inside `#direct-chat-modal .modal-card` using lightweight scoped layers (`.msg-popover-layer` and `.msg-inner-modal-layer`) with a transparent click-catcher limited to the chat dialog. Added `computeMessagePopoverPosition` to anchor desktop/tablet popovers left/right of the `⋯` trigger with vertical flipping, `8px` edge clamping, `max-height` internal scrolling, pointer caret alignment, and automatic close on scroll-out; viewports `<=480px` render as a compact bottom sheet inside `#direct-chat-modal .modal-card`.
2. **History Balance & Re-Render Safety:** Balanced `pushState` (`sheet: 'chat'`, `'msg-menu'`, `'msg-unsend'`, `'msg-info'`) via `popSheetHistoryIfOnTop` and `popStateClosingDepth` so Android Back closes layers strictly inner-to-outer (`menu -> unsend/info -> chat -> messages hub -> daily`). Deferred polling re-renders while `isPointerDownOnMsgAction` is active (`pointerdown -> pointerup`), restricted touch long-press to non-button bubble areas with 8px move cancellation, preserved `scrollTop` and re-bound `lastMsgMenuOpener` across `renderDirectMessages`, and gave `.chat-msg-more-btn` a 44×44px hit area around a 28px visual pill.
3. **Compact Edit Mode & Themed Scrollbars:** Toggled `.is-editing` on `.chat-footer-controls` to hide `.chat-snapshot-share-btn`, compacted `#chat-composer-banner` into a single-line original text preview, scrolled/highlighted the edited row (`.is-editing-target`), used flexible `.chat-thread-container` height, and added theme-variable thin scrollbars (`--chat-scroll-thumb`, `--chat-scroll-track`) across all 6 themes including `[data-theme="daylight"]`.

## Consequences
- No server API endpoints, zod schemas, rate limits, or strict CSP guarantees (`no unsafe-inline` / `no inline handlers`) were altered.
- `sw.js` cache bumped to `habbittracker-v17` and all assets synced to `app/src/main/assets/`.
