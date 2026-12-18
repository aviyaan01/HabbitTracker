# 0021 - Token Storage & Strict CSP Policy

## Status
Accepted (Step 7 of Security Hardening Sweep)

## Context
- HabbitTracker enforces a strict Content Security Policy (CSP) in `server.js` via Helmet:
  - `script-src` allows `'self'`, Google Identity Services, Firebase Auth / reCAPTCHA, and contains zero `'unsafe-inline'` or `'unsafe-eval'`.
  - `script-src-attr` is `'none'` (no inline event handlers).
  - Step 7 adds explicit `base-uri 'self'`, `form-action 'self'`, and `frame-ancestors 'none'` directives to eliminate `<base>` hijacking, HTML form exfiltration, and clickjacking/framing.
- Session bearer tokens (`habbittracker_token`) are currently stored in `localStorage` and sent via `Authorization: Bearer <token>`.

## Decision & Trade-Off (Web vs Android WebView)
- Switching web sessions to `HttpOnly; Secure; SameSite=Strict` cookies prevents XSS from reading tokens directly, **however**:
  1. The Android WebView app loads local assets from `https://appassets.androidplatform.net` and calls the Render API at `https://habbittracker-2.onrender.com` cross-origin. `SameSite=Strict` or `SameSite=Lax` cookies would not be sent across those origins; `SameSite=None` requires third-party cookie support (restricted in modern WebViews/browsers) AND full CSRF token protection on state-changing requests.
  2. Therefore, `localStorage` + strict `Authorization: Bearer` tokens remain active now while all HTML/DOM sinks and strict CSP + Unicode bidi/control guards block XSS execution.
- Migrating browser web clients to dual cookie/CSRF auth (while retaining bearer tokens only for native mobile/API) is documented as an owner-approved decision in `docs/security/manual-checklist.md`.

## Consequences
- Zero inline scripts/event handlers; CSP strictly blocks `<base>` injection, `<form>` exfiltration, and clickjacking.
- Bidi overrides (`\u202A-\u202E`, `\u2066-\u2069`) and C0 control chars are rejected at API boundaries.
- `js/app.js` and `js/auth.js` honor `window.location.origin` on loopback dev servers as well as production domains so same-origin API requests never trip `connect-src 'self'`.
