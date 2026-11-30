# Admin account switching (post-Phase 6)

Date: 2026-12-01

## Purpose

Administrators can temporarily switch from their own account into any other
account without sharing passwords. The switch is an audited impersonation
session, not a role selector: the server signs a new short-lived session for the
target account and keeps the administrator's original session available for an
explicit return.

## Semantics

- Only an authenticated `admin` with a database-backed session can start a
  switch. Demo sessions and buyer/staff sessions cannot.
- The account picker lists all accounts (active and disabled), with name,
  username, role and status. Disabled accounts are visible but cannot be
  selected.
- Switching to the current account is rejected with `SELF_SWITCH_BLOCKED`.
- A switch creates a one-hour session for the target user. The JWT carries
  `act` (the administrator's user id), `imp: true` and a `switchId` for audit
  correlation.
- The administrator's original session token is stored in a dedicated
  `mednova_switch_origin` cookie. The cookie is `HttpOnly`, `SameSite=Lax`, and
  `Secure` in production.
- While switched, the UI shows a persistent banner with the target account and
  an explicit **العودة إلى حساب المدير** action.
- Nested switching is blocked with `ACCOUNT_SWITCH_NESTED`. Returning revokes
  the switched session and restores the original administrator session.
- Logging out while switched revokes both the switched session and the original
  administrator session, then clears all three cookies.

## API

| Method | Path | Authorization | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/admin/account-switch/accounts` | admin | List accounts (optional `q`, `limit` up to 500) |
| `POST` | `/api/admin/account-switch` | admin | Start a switch with `{ "userId": "<uuid>" }` |
| `POST` | `/api/admin/account-switch/return` | authenticated switched session | Return to the original administrator |

`GET /auth/me` returns `canSwitchAccounts` and, while switched, an
`impersonation` object with the acting administrator, `switchId` and start time.
`POST /auth/login` also returns `canSwitchAccounts` for administrators.

## Security controls

- Server-side authorization on every route; the client cannot forge a role.
- CSRF protection is required on both switch and return; neither path is added
  to the CSRF exemption list.
- The switched session is capped at one hour and is revoked on return.
- The original administrator session remains valid in the database but its raw
  token is only stored in an `HttpOnly` cookie.
- Switching to self, disabled accounts or a second nested account is rejected.
- Every start and return writes an `audit_events` row:
  - `account_switch_started` (actor = administrator, entity = target user)
  - `account_switch_returned` (actor = administrator, entity = target user)
- Both events share the `switchId` in metadata for correlation.
- Account lists expose only `id`, `username`, `full_name`, `role` and `status`;
  password hashes and lockout counters are never returned.

## UI

- The admin sidebar account box and the topbar both expose **تبديل الحساب**.
- The dialog supports client-side search by name, username or role.
- The current account is marked and disabled; disabled accounts are disabled.
- The impersonation banner is rendered above the topbar and remains visible on
  every admin workspace page. The storefront keeps its anonymous/public
  behaviour and does not probe `/auth/me`.
- Returning uses the same `window.location.assign('/')` reload path as starting
  a switch so all role-specific state is rebuilt from the new session.

## Data and migrations

No schema change was required. The implementation reuses `app_users`,
`auth_sessions`, `audit_events` and the existing cookie/CSRF infrastructure.
The migration registry and the restorable seed are unchanged.

## Verification

- Static gate: `tests/account-switching.test.mjs`.
- API integration: the `admin account switching is admin-only, audited and
  reversible` subtest in `apps/api/tests/integration.test.mjs`.
- Builds: API TypeScript build and web Vite build.
- Manual: Arabic/English admin UI, switch to buyer/staff/admin accounts, return
  banner, disabled-account guard, CSRF rejection, zero Console errors.
