# Security Monitoring & Telemetry (`A2-28`)

## 1. Structured JSON Logs (`src/logger.js`)
- Emits single-line JSON logs with `timestamp`, `level`, `requestId`, `username`, HTTP `method`, `path`, `statusCode`, and `durationMs`.
- Strips ANSI escape sequences and C0/C1 control characters to prevent log forging.
- Redacts `password`, `token`, `secret`, `auth`, `cookie`, `credential`, `privatekey`, `session`, `email`, `phone`, `apikey`, `signature`, `Bearer` headers, JWTs, bcrypt hashes, and inline email/key patterns.

## 2. CSP Violation Reporting (`POST /api/csp-report`)
- Helmet advertises `report-uri /api/csp-report`.
- Enforces `16 KB` body ceiling (`413 CSP_REPORT_TOO_LARGE`), strict Zod schema (`CspReportEnvelopeSchema`), per-IP rate limit (`30 / min`), strips query strings from reported URIs, and records sanitized alerts in `recentCspReports` + structured warning logs.

## 3. Admin Security Telemetry (`GET /api/admin/security-events`)
- Protected by `requireAdmin` (401 for unauthenticated or standard user tokens).
- Returns:
  - `auditEvents`: persisted `_admin_audit` trail (login attempts, lockouts, stats reads, moderation evidence access, telemetry reads).
  - `cspReports`: recent CSP violation summaries (no raw tokens/cookies).
  - `killSwitches`: live state of `AI_ENABLED`, `REGISTRATION_ENABLED`, `MESSAGING_ENABLED`, `PAYMENTS_ENABLED`, `READ_ONLY_MODE`.
  - `sseStats`: live `/api/messages/events` connection counts by user/IP.

## 4. Backup & Restore Integrity Drill
- Verified roundtrip via `step15-ops.test.js` (`POST /api/backup` -> `GET /api/backup`), preserving habits, completions, dailyTasks, and weeklyMeta within the 900 KB Firestore document ceiling.
