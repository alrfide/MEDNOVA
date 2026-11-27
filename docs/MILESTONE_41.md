# MEDNOVA Milestone 41 — Database Authentication Workflows

Implemented API foundations:
- `POST /auth/login`: database username/password verification, failed-login counter, temporary lockout after 5 failures (15 minutes), session record, JWT issuance, audit event.
- `POST /auth/logout`: revokes the database-backed session when present.
- `GET /api/db/users`: admin-only safe user list.
- `POST /api/db/users`: admin-only user creation, password policy and scrypt hashing, unique conflict handling, audit event.
- JWTs issued by database login include a session ID and are checked against active, unexpired, non-revoked `auth_sessions` records.
- Demo tokens remain compatible; they do not contain a session ID and are controlled by existing demo-auth configuration.

Security notes/limitations:
- Requires migrations 001 and 004 applied, PostgreSQL configured, and a valid JWT_SECRET.
- Admin user provisioning is API-only in this milestone; frontend user-management UI is not connected.
- Rate limiting is currently IP-bucketed in process memory. Failed-login counter/lockout updates are not yet implemented with a single atomic SQL statement, so production hardening should make them race-safe.
- No live PostgreSQL or HTTP integration test was available; tests cover helpers and route wiring.
