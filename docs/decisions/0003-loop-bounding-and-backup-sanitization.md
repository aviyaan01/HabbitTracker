# Decision 0003: Loop Bounding and Backup ID Sanitization

## Status
Accepted

## Context
During comprehensive engineering audit under `/gravitas`, two critical unbounded iteration risks and one template interpolation injection vulnerability were identified:
1. `index.html`'s `getStreak()` function executed a `while(true)` loop searching backwards through dates until a non-completed scheduled day was encountered or `streak > 365`. If a habit had a corrupted or empty schedule where `isScheduledFor` returned false on all days, `break` was never reached and the loop decremented dates indefinitely into the distant past, locking the browser UI thread.
2. `server.js`'s Google OAuth candidate username generation loop incremented counter without upper bounds when encountering collisions.
3. Restoring JSON backup files directly assigned raw habit arrays without validating `h.id`. Because `h.id` was interpolated directly into inline `onclick="startEdit('${h.id}')"` handlers, unescaped quotes in a malicious backup could break out of the string literal and execute script.

## Decision
1. In `index.html`, bounded `getStreak` with `lookbackLimit = 730` (2 years lookback), guaranteeing loop termination regardless of schedule corruption.
2. In `server.js`, bounded Google candidate username generation to 50 iterations, with a fallback appending 6 characters of cryptographically secure random hex.
3. In `index.html`, filtered and sanitized restored habits, validating `h.id` against `/^[a-zA-Z0-9_-]{1,64}$/` and generating safe fallback IDs if malformed.
4. Guaranteed `dailyTasks` is instantiated as an object upon restore to prevent null-dereference crashes.

## Consequences
- Prevents browser freezes from corrupted habit schedules.
- Prevents server request timeouts during Google auth candidate generation.
- Eliminates potential DOM XSS vector via malformed backup restoration.
- Maintained exact byte-identical sync between `index.html` and `app/src/main/assets/index.html`.
