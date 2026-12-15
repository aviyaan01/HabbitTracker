# Decision 0009: Remove All Inline Event Handlers for CSP `script-src-attr 'none'` Compliance

## Status
Accepted

## Context
Helmet v8's default Content-Security-Policy includes `script-src-attr 'none'`, which blocks all inline HTML event handler attributes (`onclick`, `onsubmit`, `oninput`, `onchange`, `onkeydown`, `onblur`, `ondblclick`, `onmousedown`, `onmouseup`, `onmouseenter`, `onmouseleave`), even when `script-src` allows `'unsafe-inline'`.

During live browser verification against the web deployment:
- `login.html` contained 12 inline `on*=` attributes. Every button (`Help`, `Google`, `Phone SMS`, `Sign up for free!`, `Forgot password?`) was blocked by CSP, and submitting `#authForm` fell back to a native HTML `GET` submission that leaked the user's plaintext password into the URL query string (`/login?username=...&password=...`).
- `index.html` contained 191 inline `on*=` attributes across static modals and dynamic template literals.
- Android WebView was unaffected only because bundled assets load without an HTTP CSP header.

Weakening CSP by adding `script-src-attr 'unsafe-inline'` was rejected because removing inline event handlers is the stronger security posture and aligns with the existing `data-action` delegation pattern introduced in Decision 0005.

## Decision
1. **`login.html` Safety Net & Event Listeners**:
   - Added `method="post"` to `<form id="authForm">` so credentials can never leak into a GET query string even if JavaScript fails to load.
   - Updated password `autocomplete` dynamically (`current-password` in login mode, `new-password` in register mode).
   - Replaced all 12 inline `on*=` attributes with `addEventListener` bindings (`submit` with `e.preventDefault()`, `click`, `input`, `blur`).
2. **`index.html` Unified Event Delegation**:
   - Converted all 191 inline `on*=` attributes (both static HTML and JS template strings) to declarative `data-action`, `data-submit-action`, `data-input-action`, `data-change-action`, `data-blur-action`, `data-keydown-action`, `data-dblclick-action`, `data-backdrop-close`, `data-press-scale`, and `data-hover-opacity` attributes.
   - Extended the existing `EVENT DELEGATION DISPATCHER` in [index.html](file:///c:/Users/ASUS/Desktop/HabbitTracker/index.html) to dispatch all actions without changing behavior or existing function names.
3. **`script-src 'unsafe-inline'` Retained for Now**:
   - Both `index.html` and `login.html` remain single-file HTML documents with inline `<script>` blocks (required by the current zero-build PWA + Android WebView asset architecture). Therefore, `script-src` retains `'unsafe-inline'` until scripts are extracted to external `.js` files in a future refactor; `script-src-attr 'none'` remains strictly enforced.
4. **Regression Guard & Asset Parity**:
   - Added a Playwright-free regression test in [test/client-logic.test.js](file:///c:/Users/ASUS/Desktop/HabbitTracker/test/client-logic.test.js) asserting zero inline `on*=` attributes in `index.html`, `login.html`, `app/src/main/assets/index.html`, and `app/src/main/assets/login.html`, plus `method="post"` on `#authForm`.
   - Re-synced Android WebView assets via `npm run sync:android` and verified byte-identical SHA-256 hashes via `npm run check:sync`.

## Consequences
- All buttons, forms, modals, tabs, theme switching, and social actions work cleanly under Helmet's strict `script-src-attr 'none'` CSP with zero CSP console violations.
- Login form submission can no longer leak credentials into URL query strings.
- Any future re-introduction of inline `on*=` attributes in web or Android HTML assets immediately fails `npm test`.
