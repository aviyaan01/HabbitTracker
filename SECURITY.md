# Security Policy

## Reporting a Vulnerability

If you discover a security issue in HabbitTracker, please report it privately rather than opening a public GitHub issue.

- **Security Contact:** `<SECURITY_CONTACT_EMAIL>` *(maintainer: replace with your dedicated security inbox before publishing)*
- **What to include:** Steps to reproduce, affected route or component, and any proof-of-concept request/payload.
- **Response target:** We aim to acknowledge reports within 72 hours and coordinate a fix before public disclosure.

## High-Level Security Controls

- **Transport & Browser Hardening:** Helmet strict Content Security Policy (zero `unsafe-inline` / `unsafe-eval` in `script-src`, `frame-ancestors 'none'`, `base-uri 'self'`, `form-action 'self'`), HSTS (`includeSubDomains`), `Referrer-Policy`, `Permissions-Policy`, and strict origin allowlists.
- **Authentication & Sessions:** Async `bcrypt` (cost 12) password hashing with concurrency semaphore, persistent per-account login lockouts, Google Identity Services ID token audience/verification checks, and 24-hour random session tokens stored as SHA-256 hashes.
- **Input & Authorization:** Strict Zod `.strict()` schemas on request bodies/queries, JSON nesting depth limits, prototype-pollution key blocking, SSRF URL filtering, and magic-byte image validation.
- **Data Protection:** Cloud Firestore public/private collection split (`users` vs `_private`), deny-by-default `firestore.rules`, encrypted moderation evidence (`_message_evidence` via AES-256-GCM), and automated secret scanning on pre-commit and CI.
- **Honest Scope Note:** Direct messages are encrypted in transit (HTTPS) and at rest by the hosting/database platform, **not** end-to-end encrypted (the server can read messages to enforce moderation, search/unread metadata, and delivery).

## Operator Key Rotation & Console Controls

Before deploying to production, operators should configure and periodically rotate:
- **Gemini API Key:** Restrict in Google AI Studio / Google Cloud Console and rotate via `GEMINI_API_KEY`.
- **Firebase API Key Restrictions:** Restrict web/Android API keys by HTTP referrer, package ID, and SHA-1/SHA-256 fingerprint.
- **`SESSION_SECRET` & `ADMIN_PASSWORD`:** Generate strong unique values (`>= 32` chars for `SESSION_SECRET`, `>= 16` chars for `ADMIN_PASSWORD`, `>= 32` chars for `MESSAGE_EVIDENCE_KEY`).
- **Android Release Keystore:** Keep `.jks`/`.keystore` and `keystore.properties` strictly outside git and register release fingerprints in Firebase Console.

See [docs/security/manual-checklist.md](docs/security/manual-checklist.md) and [privacy-policy.html](privacy-policy.html) for details.
