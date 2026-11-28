# MEDNOVA Milestone 43 — User account lifecycle controls

## Implemented
- Admin-only PATCH `/api/db/users/:id` for full name, email, phone, and role.
- Admin-only POST `/api/db/users/:id/status` to activate/disable accounts.
- Admin-only POST `/api/db/users/:id/reset-password` enforcing the existing password policy, clearing lockout metadata, and revoking active sessions.
- Admin-only POST `/api/db/users/:id/revoke-sessions` revoking active sessions.
- Disabling accounts revokes active sessions. Changes emit audit events.
- Prevents self-disable, self-demotion from admin, and demoting/disabling the last active administrator.
- Admin UI offers edit, activate/disable, password reset, and revoke sessions; actions use API and reload users after completion.

## Verification
- `npm test`: 230 passed, 0 failed.
- Tests are code-level/static integration checks and domain tests. No live PostgreSQL, API server, or Vite build was run in this environment.

## Limitations / follow-up
- UI editing uses simple prompt dialogs, to be replaced by a polished modal form.
- Verify last-admin guard under concurrent changes using transactions/locking in a live PostgreSQL integration test.
- Production authentication, migration, and browser interaction are not certified by this milestone.
