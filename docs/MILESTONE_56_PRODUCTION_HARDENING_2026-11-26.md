# MEDNOVA — Milestone 56: Production hardening and live verification

## Real bugs found by building and running the system (all fixed)
1. **API production build could not start.** `tsc` never copied the plain `.mjs` runtime modules into `dist/`, so `node dist/index.js` crashed with `ERR_MODULE_NOT_FOUND`. Fixed with `apps/api/scripts/copy-runtime.mjs`, now part of `npm run build`.
2. **Database login hung forever.** `POST /auth/login` used the raw rate-limiter function (`authLimit`) as Express middleware; it never calls `next()` and never responds. Fixed to use the `authThrottle` middleware (also applied to the new password-reset routes).
3. **Demo login always failed at runtime.** It looked up the demo user with `u.role === parsed.data` (an object) instead of `parsed.data.role`, so the user was always `undefined`. Fixed.
4. **Migrations failed on a real database.** Migration 003 assumed the Stage 38 `notifications` schema, but `001_initial` had already created a legacy `notifications` table (no `resolved_at`/`dedupe_key`), so a fresh migrate stopped at 003. Migration 003 now reconciles the legacy table (adds/backfills columns, unique dedupe index) before creating its indexes. All 7 migrations now apply cleanly from an empty database.
5. **TypeScript build failed with ~35 errors.** Fixed the `pg` query typing in `db/pool.ts`, added `.d.mts` declarations for the six untyped `.mjs` modules imported from TypeScript, typed the JWT payload and login user row, and added the missing `JWT_SECRET` guard to the login handler.

## New feature: password recovery (Stage 56)
- Migration `007_password_reset`: `password_reset_tokens` storing only SHA-256 hashes, 30-minute expiry, single-use `used_at`.
- `POST /auth/password-reset/request` (rate-limited, generic `{accepted:true}` response to prevent account enumeration) invalidates previous tokens and delivers the raw token only through the configured `PASSWORD_RESET_DELIVERY_URL` webhook (header `X-MEDNOVA-Delivery-Secret`); `PASSWORD_RESET_DEBUG_RETURN_TOKEN=true` returns it in the response for non-production testing only.
- `POST /auth/password-reset/confirm` enforces the password policy, consumes the token, revokes all of the user's sessions, writes audit events, and clears session cookies.
- Entry screen: "forgot password" request flow, token confirmation (including `?reset_token=` links), and Arabic user messaging.

## Verification performed in this environment (2026-11-26)
- `npm install`: 214 packages installed; `package-lock.json` generated.
- `npm run build`: **passes** — Vite production build (286.56 kB JS, 78.75 kB gzip) and `tsc` with 0 errors, plus the runtime copy step.
- PostgreSQL 16 installed locally; all migrations 001–007 applied from an empty database.
- API started from the built `dist/` with `AUTO_MIGRATE=true`; `/health` reported `database: connected`; web `dist/` served and returned 200 for the page and its JS asset.
- Live HTTP integration tests (`tests/http-integration-stage56.test.mjs`, run with `MEDNOVA_LIVE_API` set): **3 passed** — health/DB, demo-login cookie session, and the full flow: wrong-password 401, login cookie attributes (HttpOnly, SameSite=Lax), `/auth/me`, CSRF rejection (403) and acceptance (201 user creation), password-reset request/confirm, token single-use rejection, re-login with the new password, logout and post-logout 401.
- Full suite: **278 tests — 275 passed + 3 live passed when enabled, 0 failed** (the 3 live tests skip cleanly when `MEDNOVA_LIVE_API` is unset).

## Still external / operator responsibilities
- Docker Compose was not executed here (no Docker in this environment); the equivalent native runtime (Node `dist/` + PostgreSQL 16) is fully verified, and `scripts/runtime-validation.sh` remains the Compose check to run on a Docker host before go-live.
- Password-reset delivery in production requires configuring `PASSWORD_RESET_DELIVERY_URL` to a real email/SMS bridge; without it, reset tokens are created but not delivered.
- `npm audit` could not run because the registry policy in this environment blocks the audit endpoint; dependencies were installed fresh from the ranges in `package.json`.
- Demo sessions remain stateless by design; keep demo auth disabled in production (`ENABLE_DEMO_AUTH` is ignored in production mode).
- No system can be certified "error-free" in the abstract; this milestone closes every release gate that can be executed in this environment and records the remaining operator checks in `docs/RELEASE_CANDIDATE_2026-11-26.md`.
