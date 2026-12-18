# Database & Query Safety Rules (SQL / NoSQL / Injection Defense)

## 1. Runtime Data Store Architecture
- **Production:** Google Cloud Firestore via `firebase-admin/firestore` (`src/database.js`). All reads and writes use parameterized SDK document references (`.doc(key)`, `.where('field', '==', value)`) — zero concatenated query strings.
- **Local Development / CI:** Asynchronous in-memory Maps with atomic JSON persistence (`data/db.json`).
- **Static Migration Reference:** `data/postgres-migration.sql` is a static DDL schema reference file only and is never executed or interpolated with user input at runtime.

## 2. Query Parameter & Operator Injection Defense (`V11`, `A2-13`)
- All query objects are checked globally before routing: Mongo/NoSQL operator keys (`$...`), nested query objects (`?username[$ne]=1`), HPP parameter arrays (`?q[]=a&q[]=b`), and `__proto__`/`constructor`/`prototype` keys fail fast with HTTP `400 FORBIDDEN_KEY`.
- Strict `.strict()` Zod validation schemas govern body and query inputs across routes.
- Exposed database admin consoles (`/adminer`, `/phpmyadmin`, `/console`, `/_firestore`, `/graphql`, `/api/sql`) return uniform non-reflective HTTP `404` JSON responses.

## 3. Future SQL Rules (If PostgreSQL / Cloud SQL Is Ever Enabled)
1. Use parameterized bound queries (`$1`, `$2`) exclusively; never concatenate variables into SQL strings.
2. Enforce least-privilege DB roles (application role has `SELECT/INSERT/UPDATE/DELETE` on app tables only, zero DDL/superuser).
3. Wrap multi-table mutations (account renames, payments, coupon redemptions) in serializable/transactional isolation.
