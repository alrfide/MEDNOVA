# MEDNOVA — Milestone 09: Permission matrix

## Delivered
- Added a centralized demo role/action permission map at `apps/web/src/security/permissions.mjs`.
- Added `can(role, action)` with deny-by-default behavior for unknown roles/actions.
- Added `permissionsFor(role)` to enumerate permissions.
- Added admin UI matrix under **المستخدمون والصلاحيات** showing allowed/denied actions for the five roles.
- Added automated Node tests covering buyer isolation, warehouse operations, accountant financial actions, admin-only user/audit access, and unknown-role/action denial.

## Permission boundaries defined
- Buyer: catalog, own orders, submit orders; no inventory, product-management, or financial mutations.
- Warehouse: stock receiving/issue/transfers and fulfillment; no invoice or supplier payment functions.
- Accountant: invoice and payment actions; no stock issue.
- Admin: user management, audit log, and cross-functional access.
- Sales: sales order review/approval and relevant customer/invoice views.

## Important limitation
This permission matrix is currently used for demo UI visibility/logic only. The role selector is not authentication. The Express API does not yet enforce these permissions, does not have a database-backed identity, and must not be exposed as production-secure. Server-side authentication and authorization are required before business use.

## Test
Run from project root: `npm test`. This test command uses Node's built-in test runner and does not require package installation.
