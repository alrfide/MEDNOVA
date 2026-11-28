# MEDNOVA Milestone 51 — Authenticated Entry Screen

## Scope completed
- Replaced the unrestricted role selector with an authentication entry screen.
- Added username/password login against `POST /auth/login`.
- Added an explicitly labeled demo-only login using `POST /auth/demo-login`.
- Persisted the returned session token and user identity in browser storage.
- Displayed the authenticated identity and role instead of allowing users to switch roles from the sidebar.
- Added logout through `POST /auth/logout`, followed by local session cleanup.
- Added user-facing handling for invalid credentials, unavailable database, rate limiting, and demo-login unavailability.

## Security boundary
The UI role is only used to render the relevant workspace. The API remains responsible for validating JWTs and authorizing every protected operation. Browser storage is not treated as an authorization authority. Production deployment must use HTTPS, a strong configured JWT secret, and disable demo authentication.

## Verification
- `node --test tests/*.test.mjs`: 258 passed, 0 failed.
- A Vite/TypeScript production build was not run because dependencies are not installed in this execution environment.
- Live authentication, session revocation, and database-backed login were not integration-tested against a running PostgreSQL/API deployment.

## Remaining work in this screen
- Add a server-backed `GET /auth/me` endpoint and validate/refresh persisted sessions on page reload before rendering protected content.
- Prefer secure HttpOnly SameSite cookies over browser-accessible token storage for production deployment, with CSRF protections as appropriate.
- Add password reset and account recovery flows after defining the operational policy.
