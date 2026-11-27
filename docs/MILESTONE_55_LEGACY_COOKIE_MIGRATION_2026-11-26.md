# MEDNOVA — Milestone 55: Legacy screens migrated to the cookie session

## Implemented
- User Management no longer asks for or stores an admin JWT. It auto-loads on mount and creates, edits, activates/deactivates, resets passwords and revokes sessions through `apiRequest`, which uses the authenticated HttpOnly cookie session. Error messages now refer to the session, not a token.
- Notifications no longer ask for a JWT, no longer persist `mednova_api_token`, and no longer run a second demo-login inside the workspace (demo login stays only on the entry screen, where it belongs). The workspace now tries the server with the current cookie session on mount, refreshes every 30 seconds on success, and falls back to clearly labeled local demo data on failure, with a reconnect action.
- Audit no longer derives server mode from a stored token and no longer exports CSV with an `Authorization: Bearer` fetch. It loads through `apiRequest` on mount, falls back to the local log if the server is unavailable, and exports through the new credentialed `apiDownload` helper.
- Web API client: `apiRequest` no longer accepts a token option (legacy token options passed by older callers are ignored and never sent), and a new `apiDownload(path)` helper performs credentialed downloads with the same CSRF handling.
- API: authentication reads the session token only from the `mednova_session` cookie. The Bearer fallback is removed, and CORS no longer advertises the `Authorization` header.
- API: CSRF protection is now applied to all mutating routes, not only `/auth/*`, because every protected API route is now cookie-authenticated. Login and demo-login bootstrap endpoints and the unauthenticated `/api/demo/*` endpoints are exempt; safe methods are exempt.
- Removed every `mednova_api_token` reference from the web app, including the stale cleanup calls in the root `App` session handling.
- Updated the Stage 39, 42 and 45 tests that encoded the old token-based behavior, and added `tests/cookie-session-migration-stage55.test.mjs` (10 tests).

## Verification
- `node --test tests/*.test.mjs`: **268 passed, 0 failed** (258 at Stage 54, +10 new).
- TypeScript transpilation syntax check (TypeScript 5.7.2, diagnostics only): `apps/web/src/main.tsx` and `apps/api/src/index.ts` — 0 syntax errors.
- `node --check apps/web/src/api/client.mjs`: passed.
- Source audit: no `Bearer`, `mednova_api_token`, `Authorization` or manual JWT input remains under `apps/web/src` or `apps/api/src`.

## Not verified / still required
- Full Vite/TypeScript production builds and live PostgreSQL/browser HTTPS integration tests were not run; project dependencies are not installed in the project workspace (TypeScript was installed separately only for the syntax check above).
- `apps/api/dist/` is a stale pre-cookie build artifact and must be regenerated with `npm run build` before any deployment; do not deploy from `dist` as-is.
- Automated HTTP integration tests for cookie attributes, CSRF rejection/acceptance, login, session revalidation and logout against a disposable PostgreSQL database are still outstanding (carried over from Stage 54).
- Password reset / account recovery for end users is still not implemented.
- Demo sessions remain stateless and not server-revocable; keep demo mode disabled in production.
- Any external integration still sending `Authorization: Bearer` will now receive 401 and must move to the cookie session (or a future dedicated API-token mechanism) — this removal was the explicit Stage 54 follow-up.
