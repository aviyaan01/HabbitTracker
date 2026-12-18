# Route Security Matrix (Baseline — Step 0)

Generated from [server.js](../../server.js) on branch `security/hardening-sweep`.

## Public Static Routes (`PUBLIC_STATIC_FILES` allowlist)
| Method | Path | Auth | Zod Schema | Rate Limiter | Notes / Flags |
|---|---|---|---|---|---|
| GET | `/`, `/index.html`, `/login`, `/login.html`, `/privacy-policy.html`, `/sw.js`, `/manifest.json`, `/icon-*.png`, `/css/*`, `/js/*` | None (Public) | N/A | None | Serve allowlisted files only |
| GET | `/admin.html`, `/css/admin.css`, `/js/admin.js` | None (Public HTML shell) | N/A | None | **FLAG (Step 2):** Add `X-Robots-Tag: noindex, nofollow` & `Cache-Control: no-store` |

## API Routes
| Method | Path | Auth | Zod Schema | Rate Limiter | Gaps / Flags |
|---|---|---|---|---|---|
| POST | `/api/auth/register` | Public | Yes (`RegisterInputSchema`) | `authRateLimiter` (IP) | **FLAG:** `.strict()` missing; password min 6 (ask before 8); block common passwords |
| GET | `/api/auth/check-username` | Public | **No** | `authRateLimiter` (IP) | **FLAG:** Missing `validateQuery` zod; tight rate-limit/enumeration trade-off |
| POST | `/api/auth/login` | Public | Yes (`LoginInputSchema`) | `authRateLimiter` + DB account lock | **FLAG:** `.strict()` missing; uniform messages + idle/session revocation on pwd change |
| POST | `/api/auth/logout` | Optional token | **No** | None | **FLAG:** Revoke single session; check rate limit / `"logout everywhere"` endpoint |
| GET | `/api/config` | Public | N/A | None | Exposes only public Firebase/Google config flags |
| POST | `/api/auth/google` | Public | **No** | `authRateLimiter` (IP) | **FLAG:** Missing `validateBody` `.strict()` zod schema |
| POST | `/api/auth/sync-offline-account` | Firebase ID Token / Pass | Yes (`.passthrough()`) | `authRateLimiter` (IP) | **FLAG:** Remove `.passthrough()` -> `.strict()`, enforce password policy |
| GET | `/api/user/profile` | `requireAuth` | N/A | None | **FLAG:** DTO response allowlist audit |
| PUT | `/api/user/profile` | `requireAuth` | Yes (`.passthrough()`) | None | **FLAG:** Remove `.passthrough()` -> `.strict()`; reject protected fields; strict photo checks; rate limit |
| DELETE | `/api/user/account` | `requireAuth` | N/A | **No** | **FLAG:** Missing rate limiter; verify full data/session purge |
| POST | `/api/user/restore` | Password auth | Yes (`RestoreInputSchema`) | `authRateLimiter` (IP) | **FLAG:** `.strict()` missing; verify deleted-only restore & no duplicate claims |
| GET | `/api/sync` | `requireAuth` | N/A | None | DTO / internal field filtering audit |
| POST | `/api/sync` | `requireAuth` | Yes (`.passthrough()`) | None | **FLAG:** `.passthrough()` -> `.strict()`; client-trusted streaks/counts bounds; rate limit |
| POST | `/api/backup` | `requireAuth` | Yes (`.passthrough()`) | None | **FLAG:** `.passthrough()` & `z.any()` -> strict schemas; rate limit |
| GET | `/api/backup` | `requireAuth` | N/A | None | **FLAG:** Check response DTO allowlist |
| GET | `/api/users/search` | `requireAuth` | Yes (`UserSearchQuerySchema`) | `userSearchRateLimiter` | **FLAG:** `.strict()` missing; response DTO minimization |
| GET | `/api/friends/search` | `requireAuth` | Yes (`UserSearchQuerySchema`) | `userSearchRateLimiter` | Alias for `/api/users/search` |
| GET | `/api/friends` | `requireAuth` | N/A | None | **FLAG:** Response DTO minimization (no leaking uid/email unnecessarily) |
| POST | `/api/friends/add` | `requireAuth` | Yes (`FriendActionInputSchema`) | `friendActionRateLimiter` | **FLAG:** `.strict()` missing; daily cap |
| GET | `/api/friends/requests` | `requireAuth` | N/A | None | Response DTO audit |
| POST | `/api/friends/accept` | `requireAuth` | Yes | `friendActionRateLimiter` | **FLAG:** `.strict()` missing; race/transaction audit |
| POST | `/api/friends/reject` | `requireAuth` | Yes | `friendActionRateLimiter` | **FLAG:** `.strict()` missing |
| POST | `/api/friends/cancel` | `requireAuth` | Yes | `friendActionRateLimiter` | **FLAG:** `.strict()` missing |
| POST | `/api/friends/remove` | `requireAuth` | Yes | `friendActionRateLimiter` | **FLAG:** `.strict()` missing |
| GET | `/api/friends/:username` | `requireAuth` | Param check in handler | None | Validate param & indistinguishability (non-friend vs nonexistent) |
| POST | `/api/friends/nudge` | `requireAuth` | Yes (`NudgeInputSchema`) | `nudgeRateLimiter` | **FLAG:** `.strict()` missing; daily quota |
| POST | `/api/nudge` | `requireAuth` | Yes (`NudgeInputSchema`) | `nudgeRateLimiter` | Alias |
| POST | `/api/nudges/deliver-pending` | `requireAuth` | **No** | **No** | **FLAG:** Add strict zod schema (`{ idToken }` `.strict()`) + rate limiter |
| GET | `/api/messages/conversations` | `requireAuth` | N/A | **No** | Add read rate limiter |
| GET | `/api/messages/events` | `requireAuth` | N/A | **No** | **FLAG:** SSE per-user & per-IP connection caps + idle timeout |
| GET | `/api/messages/:friendUsername` | `requireAuth` | Query unvalidated | **No** | Validate param/query (`since`, `markRead`), add read rate limiter |
| POST | `/api/messages` | `requireAuth` | Yes | `messageRateLimiter` | **FLAG:** `.strict()` missing; daily cap |
| PATCH | `/api/messages/:id` | `requireAuth` | Yes (`EditMessageInputSchema`) | `messageMutationUser/Conv` | **FLAG:** `.strict()` missing |
| DELETE | `/api/messages/:id` | `requireAuth` | Query inline parse | `messageMutationUser/Conv` | **FLAG:** Add `validateQuery` strict schema |
| POST | `/api/messages/:id/react` | `requireAuth` | Yes (`ReactMessageInputSchema`) | `messageMutationUser` | **FLAG:** `.strict()` missing |
| POST | `/api/messages/:id/report` | `requireAuth` | Yes (`ReportMessageInputSchema`) | `messageMutationUser` | **FLAG:** `.strict()` missing |
| GET | `/api/leaderboard` | `requireAuth` | N/A | **No** | Server-side computed streaks check; rate limit; DTO |
| POST | `/api/ai/coach` | `requireAuth` | Yes (`z.any()` habits!) | `aiCoachBurst` + `aiCoachQuota` | **FLAG:** Remove `z.any()`, `.strict()`, prompt-injection guard, `AI_ENABLED` kill switch |
| POST | `/api/payments/create-order` | `requireAuth` | **No** | **No** | **FLAG:** Add `.strict()` schema + rate limit + server-side persisted order record |
| POST | `/api/payments/webhook` | Raw HMAC sig | Inline JSON | **No** | **FLAG:** Bind to server-side stored order/amount/currency/user, handle refunds, concurrency tx, rate limit |
| POST | `/api/upgrade` | `requireAuth` | N/A | **No** | Hard-disabled (`403 GATEWAY_NOT_CONFIGURED`); verify & rate limit |
| GET | `/api/challenges` | Public | N/A | **No** | Static catalog; add read rate limit |
| POST | `/api/challenges/start` | `requireAuth` | Yes | **No** | **FLAG:** `.strict()`, plan check audit, rate limit |
| GET | `/api/plan` | `requireAuth` | N/A | **No** | Add read rate limit |
| POST | `/api/admin/login` | Admin pwd | Yes (`AdminLoginInputSchema`) | `authRateLimiter` (IP) | **FLAG:** `.strict()`, persistent admin lockout, audit log, optional RFC 6238 TOTP |
| POST | `/api/admin/logout` | `requireAdmin` | **No** | None | Revokes admin session + audit log |
| GET | `/api/admin/messages/:id/evidence` | `requireAdmin` | Param string | **No** | **FLAG:** Admin audit log + rate limit |
| GET | `/api/admin/stats` | `requireAdmin` | Query inline parse | **No** | **FLAG:** Validate pagination query, admin audit log, rate limit |
| GET | `/api/health`, `/health` | Public | N/A | None | **FLAG:** Mask internal DB error strings (`err.message` / `dbHealth.error`) |
| GET | `/api/test-async-rejection` | `NODE_ENV==='test'` only | N/A | N/A | Guarded by `NODE_ENV==='test'` (server refuses `NODE_ENV=test` with `RENDER`/`K_SERVICE`) |
