# Minors' Data & Student Metadata Privacy Notes (`A2-19`)

## 1. Current State of `className` and Profile Visibility

- Users can provide an optional `className` string (e.g. grade/class label, max 30 chars) alongside their username and `fullName` during registration or profile edits.
- **Data Minimization Protections Enforced:**
  - `/api/users/search` and `/api/friends/requests` return ONLY `username`, `fullName`, `photo`, and friendship status (plus `uid` strictly for already-confirmed friends). Strangers **never** receive `className`, `bloodGroup`, `email`, `pendingEmail`, or `uid`.
  - `/api/leaderboard` only exposes rankings among confirmed friends (`username`, `fullName`, `photo`, `activity` stats) — `className`, `bloodGroup`, and `email` are never included (`test/app-flow.test.js:335`).
  - Firestore `/users/{userId}` documents enforce `resource.data.uid == request.auth.uid` on both read and write — unauthenticated or third-party client queries cannot read other users' documents directly.
  - Direct messages and cloud backups are private to participants/owner, and expired deleted accounts undergo hard deletion including `_login_attempts` cleanup (`purgeExpiredDeletedUsers`).

## 2. COPPA / GDPR-K Governance (Owner Decision Needed)

`privacy-policy.html` already states that HabbitTracker is not directed at children under 13. However, because `className` can reflect school/grade level of students who may be minors (`13–17` under GDPR/COPPA regional thresholds):

- **Recommended Actions (Requires Owner Approval before UX changes):**
  1. Confirm whether to add an explicit age-gate checkbox (`I confirm I am 13+ or have parent/guardian permission`) on `login.html` signup, or clarify `className` wording to generic "Group / Cohort (Optional)".
  2. Confirm whether `className` should remain visible only in private user profile / admin moderation rather than confirmed friend views (already omitted from `/api/friends/:username` & search & leaderboard).
