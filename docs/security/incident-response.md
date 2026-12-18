# Incident Response & Emergency Kill-Switch Playbook

## 1. Immediate Containment (Render Environment Variables)
Update any of these flags in Render Dashboard -> **Environment** (triggers fast zero-code-change restart):

| Incident Scenario | Env Variable | Effect |
|---|---|---|
| Gemini abuse / quota spike / prompt issue | `AI_ENABLED=false` | `POST /api/ai/coach` returns `503 AI_DISABLED` immediately |
| Bot signup / spam wave | `REGISTRATION_ENABLED=false` | `POST /api/auth/register` returns `503 REGISTRATION_DISABLED`; existing users still log in |
| Chat spam / messaging incident | `MESSAGING_ENABLED=false` | `POST/PATCH/DELETE /api/messages*` return `503 MESSAGING_DISABLED`; reads stay up |
| Payment / webhook / coupon anomaly | `PAYMENTS_ENABLED=false` | Checkout, coupon redemption, and upgrades return `503 PAYMENTS_DISABLED` |
| Database / integrity emergency | `READ_ONLY_MODE=true` | All non-admin user writes (`POST/PUT/PATCH/DELETE`) return `503 READ_ONLY_MODE`; reads & admin stay up |

## 2. Credential & Session Revocation
1. Rotate compromised secrets in Render (`SESSION_SECRET`, `ADMIN_PASSWORD`, `PAYMENT_WEBHOOK_SECRET`, `MESSAGE_EVIDENCE_KEY` moving old key to `MESSAGE_EVIDENCE_KEY_PREV` temporarily if rotating).
2. Force global sign-out if needed (`POST /api/auth/logout-all` per user or purge `sessions` collection in Firestore).
3. Inspect `_admin_audit` via `GET /api/admin/security-events` and Render JSON logs by `requestId`.

## 3. Recovery & Restore
- Restore Firestore from PITR / scheduled export if data corruption occurred.
- Run `node scripts/purge-deleted-accounts.js` (dry-run by default; `--confirm` to apply) to verify clean expired session/account/evidence state.
- Re-verify `GET /api/health` returns `200 OK` and disable emergency kill switches once verified.
