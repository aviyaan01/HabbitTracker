# Decision 0004: System Account Reservation and Deactivated Login Credential Semantics

## Status
Accepted

## Context
1. User requirements specify that usernames cannot be changed or registered as reserved system handles such as `system` or `habbittracker_team`. Previously, `SYSTEM_ACCOUNTS` in `server.js` contained bot usernames (`habbittracker_team`, `habit_coach`, etc.) but did not explicitly reserve `system`, `admin`, `support`, or `root`.
2. For accounts in a soft-deleted/deactivated pending-recovery state (30-day recovery window), authentication flow semantics must ensure:
   - If an incorrect password is provided: reject immediately with `401 Unauthorized` (`Incorrect username or password!`).
   - If a valid password is provided: return `409 Conflict` with `code: 'ACCOUNT_DEACTIVATED_PENDING_RECOVERY'`, signaling the client to prompt for account reactivation.
   - This prevents user enumeration / timing or status leakage where an attacker without credentials could discover whether an account is deactivated.

## Decision
1. Expanded `SYSTEM_ACCOUNTS` in [server.js](file:///c:/Users/ASUS/Desktop/HabbitTracker/server.js) to include `'system'`, `'admin'`, `'support'`, and `'root'`, alongside `'habbittracker_team'` and coach accounts.
2. Verified that `server.js` checks `bcrypt.compare(password, user.passwordHash)` before checking `user.isDeleted`. If password fails -> returns `401`. If password succeeds and `user.isDeleted === true` -> returns `409`.
3. Added automated unit & regression tests in [test/security.test.js](file:///c:/Users/ASUS/Desktop/HabbitTracker/test/security.test.js) validating:
   - Valid password on deactivated user -> 409
   - Invalid password on deactivated user -> 401
   - Profile rename to `system` -> 400 Bad Request
   - Profile rename to `habbittracker_team` -> 400 Bad Request

## Consequences
- Protects administrative namespaces from spoofing in social / leaderboard contexts.
- Enforces strict credential validation order on deactivated accounts.
- All test suites passing cleanly.
