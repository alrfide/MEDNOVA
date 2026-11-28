# MEDNOVA — Milestone 54: Cookie-based session transport

## Implemented
- API login and demo-login now issue `mednova_session` as HttpOnly, SameSite=Lax cookie; Secure is enabled in production.
- A separate readable `mednova_csrf` cookie is issued and required in `X-CSRF-Token` for mutating `/auth/*` requests other than login bootstrap endpoints.
- API CORS now permits credentialed requests and explicitly allows the CSRF header.
- API auth middleware prefers the session cookie; Bearer support remains temporarily for legacy integrations and must be removed after migrating remaining screens.
- Logout revokes a persisted session and clears both cookies.
- Web API client sends credentials and CSRF header; main app now revalidates `/auth/me` without requiring a token in browser storage and no longer persists a newly issued token.
- Updated API client test to assert cookie-based transport.

## Verification
- `node --test tests/*.test.mjs`: see attached run log.
- Build and live PostgreSQL/browser HTTPS tests were not run because dependencies and a configured runtime database are not available in this workspace.

## Known remaining work (not marked complete)
- Legacy JWT-token entry flows remain in User Management, Notifications and Audit UI; these need migration to the authenticated cookie session and their manual token inputs must be removed.
- Remove Bearer fallback from API only after the legacy screens are migrated.
- Add automated HTTP integration tests for cookie attributes, CSRF rejection/acceptance, login, session revalidation and logout against a disposable PostgreSQL database.
- Password reset is not implemented.
- Demo sessions are stateless and are not persisted/revocable server-side; keep demo mode disabled in production.

## Stage 55 follow-up (2026-11-26)
The legacy-screen migration and Bearer removal listed above are completed in Milestone 55 (`docs/MILESTONE_55_LEGACY_COOKIE_MIGRATION_2026-11-26.md`), which also extends CSRF protection to all mutating cookie-authenticated routes. The HTTP integration tests, password reset, and demo-session items above remain open.
