# Per-user workspace permissions (post-Phase 6)

Date: 2026-12-01

## Purpose

Administrators can tailor which workspace pages a single account sees without
changing its role. The override is a navigation allow-list layered on top of the
existing role permissions; it does not replace server-side role authorization.

## Semantics

- Every role has a default permission set that mirrors its sidebar navigation:
  `admin`, `accountant`, `warehouse`, `sales` and `buyer`.
- A user with no rows in `user_permissions` inherits the default set of their
  role. This is the normal state and the safest default.
- A user with one or more rows uses those rows as an explicit allow-list. Only
  the listed pages appear in the sidebar.
- An empty update (`permissions: []`) deletes the overrides and returns the
  account to its role defaults.
- Changing a user's role keeps any explicit overrides. Delete them (or save an
  empty list) to pick up the new role defaults.
- The effective list is returned by `/auth/me`, `/auth/login`,
  `/auth/register` and `/auth/demo-login`, so the correct navigation appears
  immediately after sign-in and after an account switch.

## API

| Method | Path | Authorization | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/admin/permission-keys` | admin | List every valid key and the role default sets |
| `GET` | `/api/admin/users/:id/permissions` | admin | Read the role defaults, explicit grants and effective list |
| `PUT` | `/api/admin/users/:id/permissions` | admin | Replace the explicit allow-list; `[]` resets to role defaults |

`PUT` body:

```json
{ "permissions": ["الكتالوج", "طلباتي", "الفواتير"] }
```

Responses include `usingRoleDefaults` so the UI can distinguish inheritance
from an explicit list. Unknown keys are rejected with
`UNKNOWN_PERMISSION_KEYS`; duplicate keys are removed; the granting
administrator is stored in `granted_by`.

## Security controls

- Every permission endpoint is restricted to `auth` + `allow('admin')`.
- The allow-list only controls workspace navigation. Existing role checks on
  business endpoints remain authoritative and are not relaxed by a permission
  grant.
- Keys are validated against the server catalog before they are written.
- Permission writes run in a transaction: the old list is deleted and the new
  list inserted atomically.
- Every successful update writes an `audit_events` row:
  - `user_permissions_updated` (actor = administrator, entity = target user)
  - metadata contains the saved keys and whether the account returned to role
    defaults.
- A missing migration never blocks login: `/auth/me`, login and demo login fall
  back to role defaults if `user_permissions` cannot be read.
- The UI never exposes password hashes, lockout counters or session tokens.

## UI

- The users workspace exposes a **صلاحيات** action per account.
- The dialog shows every page valid for the target user's role as a checkbox,
  with a **استخدام صلاحيات الدور الافتراضية** switch.
- Turning the switch off pre-fills the role defaults so the administrator can
  remove individual pages; an empty custom list is blocked in the UI and would
  reset to defaults on the server anyway.
- The sidebar filters its entries by the effective permission list. If a custom
  list matches no page for the account's role, a safe **لا توجد صفحات مسموحة**
  screen is shown with a logout action instead of an empty or broken shell.
- Changes apply to the target account on its next session refresh (login, page
  reload or account switch); the current administrator session is unaffected.

## Data and migrations

Migration `039_user_permissions.sql` adds:

```sql
CREATE TABLE user_permissions (
  user_id uuid NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  permission_key text NOT NULL,
  granted boolean NOT NULL DEFAULT true,
  granted_by uuid REFERENCES app_users(id),
  granted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, permission_key)
);
```

The migration is registered in `apps/api/src/db/migrate.ts` after `038`. No seed
change is required.

## Verification

- Static gate: `tests/user-permissions-stage81.test.mjs` (migration, catalog
  parity with the sidebar, session payloads, endpoint validation/audit, UI
  filtering and empty state).
- API integration: the `per-user workspace permissions are admin-managed,
  audited and reversible` subtest in `apps/api/tests/integration.test.mjs`.
- Builds: API TypeScript build and web Vite build.
- Manual: grant and revoke pages for a warehouse/sales/buyer account, confirm
  the sidebar and the no-access screen, verify `audit_events`, and confirm that
  a non-admin receives `403`.
