# MEDNOVA — Release Candidate (2026-11-26, Stage 56)

## Verified release gates
- [x] Dependencies install from `package-lock.json` (`npm ci` / `npm install`).
- [x] Production builds pass: web (Vite) and API (`tsc` + runtime `.mjs` copy).
- [x] All database migrations (001–007) apply from an empty PostgreSQL database.
- [x] API starts from `dist/`, health reports the database connected.
- [x] Live HTTP tests pass: login/logout, cookie attributes, session revalidation, CSRF rejection/acceptance, user creation, password reset (single-use), demo login.
- [x] Full automated suite: 278 tests, 0 failures (3 live tests require `MEDNOVA_LIVE_API`).

## Deploy (Docker host)
1. Copy `.env.example` to `.env`; set a strong `POSTGRES_PASSWORD` and a `JWT_SECRET` of at least 32 characters, set `CORS_ORIGIN` to the real web origin, and configure `PASSWORD_RESET_DELIVERY_URL` (+ secret) to your email/SMS bridge.
2. Run `./scripts/runtime-validation.sh` for the Compose smoke check.
3. Run `docker compose up --build -d`.
4. Create the first administrator directly in the database (hash passwords with `apps/api/src/security/userAuth.mjs` `hashPassword`, insert into `app_users` with role `admin`, status `active`), then sign in and create the remaining users from User Management.
5. Keep `ENABLE_DEMO_AUTH` unset/false and `PASSWORD_RESET_DEBUG_RETURN_TOKEN=false` in production, and terminate TLS in front of the stack (session cookies are `Secure` in production mode, `NODE_ENV=production`).

## Deploy (native, as verified here)
PostgreSQL 16 + `DATABASE_URL`, `JWT_SECRET`, `AUTO_MIGRATE=true`, `node apps/api/dist/index.js`, and serve `apps/web/dist/` behind your web server with `VITE_API_BASE_URL` set at build time to the API origin.

## Known limitations accepted for this candidate
- Business workspaces other than auth/users/notifications/audit and the domain engines remain partly demo/local by design (see README milestone notes); server-backed screens are the ones listed as API-connected.
- Password-reset emails/SMS depend on the operator's delivery webhook.
- Demo sessions are stateless and must stay disabled in production.
