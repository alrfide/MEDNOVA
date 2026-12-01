# MEDNOVA — Independent Wholesale Medical Commerce Platform

Arabic-first, RTL project for wholesale pharmaceutical and medical-supply workflows. This project is independent of Pharma Mall and Manus.

## Current milestone
- Responsive React/Vite RTL interface with role navigation for Admin, Accountant, Warehouse, Sales and Commercial Buyer.
- Demo buyer catalog, search and cart counter.
- Role-oriented navigation and preliminary workspace table panels.
- Express API starter: health check, demo products and demo order validation.
- PostgreSQL schema draft in `docs/schema_v1.sql` for organizations, role users, warehouses, catalog, buyer pricing, batches/expiry, stock movements, purchasing, sales orders, invoices, payments, transfers, audit logs and notifications.

## Run locally
Requires Node.js 20+ and npm.
```bash
npm install
npm run dev
```
Web: `http://localhost:5173` API health: `http://localhost:4100/health`

## Database snapshot (handoff)
`db/mednova-seed.sql` is a full, restorable snapshot of the development database: the complete
schema (migrations `001`–`031`) plus the medical catalog, profiles, prices, stock, categories,
term dictionary and users. Auth sessions and reset/preview tokens are excluded on purpose.

```bash
# Docker Compose: recreate the database and load the snapshot
npm run db:restore -- --fresh
docker compose up -d --build

# Native PostgreSQL
psql -U mednova -d mednova -v ON_ERROR_STOP=1 -f db/mednova-seed.sql
```

See `db/README.md` for what is included, how to refresh the snapshot, and the checksum caveat.

## Build
```bash
npm run build
```

## Important limitations
This is an early prototype, not a production ERP and not an Android APK. Demo metrics and product records are fake sample data. The UI's role switcher is for preview, not secure authorization. The API demo endpoints do not persist data or mutate stock/accounting. The SQL schema is a design draft and has not been migrated or tested against a live database. Dependencies could not be installed in the previous environment run, so a successful build/test is not yet verified.

## Milestone 03 — buyer cart and demo orders
The buyer prototype now supports quantity adjustments, cart totals, demo order submission, and browser-local persistence of demo orders. These are local-only interactions and do not affect real inventory, accounting, or shared backend data. See `docs/MILESTONE_03.md`.

## PWA readiness (Milestone 04)
The web app now has a manifest, app icon, and service-worker registration for a progressive-web-app foundation. It may be installable from a supported browser after deployment. Offline caching is a starter mechanism only and has not been device-tested; this is not an APK build.

## Milestone 05 — Local Inventory Operations

The warehouse role now has an interactive inventory workspace for demo receipts, issues, and transfers across three sample warehouses. It persists the demo stock ledger in browser localStorage, rejects non-positive quantities and over-issues, and displays balances and movement history. This is **not production stock control**: local storage is device-local and not authoritative, and the backend/database has not yet been connected. See `docs/MILESTONE_05.md`.

## Milestone 06: Purchases and receiving (demo)
Admin > Purchases and Warehouse > Receiving now have a local demo receiving form. It stores supplier/invoice/product/warehouse/quantity/unit cost/batch/expiry, updates local warehouse stock, and appends a receipt movement. See `docs/MILESTONE_06.md` for limitations.

## Milestone 06: Purchases and receiving (demo)
Admin > Purchases and Warehouse > Receiving now have a local demo receiving form. It stores supplier/invoice/product/warehouse/quantity/unit cost/batch/expiry, updates local warehouse stock, and appends a receipt movement. See `docs/MILESTONE_06.md` for limitations.

## Milestone 07: Sales fulfillment demo
The local demo now supports order approval, preparation, dispatch with aggregate stock validation, issue movements, delivery confirmation, and cancellation before dispatch. Orders and inventory are stored in browser LocalStorage. See `docs/MILESTONE_07.md` for the workflow and limitations. This is not production-safe and has not yet passed a full dependency-backed build.

## Milestone 08 — Finance (local demo)
The accountant/admin finance workspace now supports demo invoice generation from eligible dispatched/delivered orders, customer collection records, supplier-payment records, balance validation, and local summaries. All finance records remain browser-local demo data; this is not a production accounting ledger. See `docs/MILESTONE_08.md` for scope and limits.

## Milestone 09 — permissions foundation

A centralized demo role/action matrix is included at `apps/web/src/security/permissions.mjs`; an admin view displays the five roles and their permitted actions. Automated tests run with `npm test` using Node built-in modules. This is frontend/demo authorization only: server-side authz remains unimplemented and the role selector is not secure authentication.

## Milestone 10 — commercial organization profiles
Customer profiles now have a local demo workspace: add organization, validate required fields/email, detect duplicate phone/registration, search, open profile details, activate/deactivate, and export CSV. Buyer self-profile remains sample data. No central database or tenant isolation is implemented yet. See `docs/MILESTONE_10.md`.

## Milestone 11 — Product Catalog
Admin has a demo catalog workspace with product create/edit/delete, search, and validation. Fields include trade name, generic name, category, SKU, barcode, unit, manufacturer, concentration/size, dosage form, price, demo stock, and storage guidance. Catalog saves locally in the browser (`mednova_catalog`); it is not yet server-backed or shared with buyer accounts. Run unit tests with `npm test`.


## Milestone 12 — Pricing

Added a demo commercial pricing workspace with tier rules, quantity thresholds, optional customer-specific rules, discounts, validation, price preview, local rule persistence, and unit tests. See `docs/MILESTONE_12.md`. Pricing is not yet backend-authoritative or connected to checkout/invoices.

## Milestone 13 — Commercial Offers (demo)
Admin now has a local demo offers workspace for percentage discounts, fixed per-unit discounts, and buy-quantity/get-quantity offers. It supports product/minimum quantity, optional customer and tier restrictions, date windows, activation/deactivation, deletion, and a non-stacking preview that chooses the offer with the highest computed savings. Offers are stored in browser localStorage (`mednova_demo_offers`) and are not yet server-enforced or automatically applied at checkout/invoicing. See `docs/MILESTONE_13.md` and test results.

## Milestone 14 — notifications and alerts
- Notification domain and helpers in `apps/web/src/domain/notifications.mjs`.
- Low-stock and near-expiry alert generation with priority levels.
- Demo notification center, filters, read/unread controls, bulk mark-read, and local persistence.
- Tests: `node --test tests/*.test.mjs`.
- Build is currently not verified; Vite dependencies are not installed in this environment.

## Milestone 15 — Audit log foundation
A local audit-log prototype is available for the admin role. UI notification/toast events are recorded in local browser storage, searchable, summarized, and exportable to CSV. Sensitive-key values are redacted. This is not a production audit trail: browser storage is mutable, and not every business-domain operation is instrumented. See `docs/MILESTONE_15.md` and `docs/MILESTONE_15_TEST_RESULTS.md`.


## Milestone 17 — Financial operations core

Added finance-domain helpers for customer statements, invoice balances, receivables aging, supplier balances, and safe payment validation. Finance workspace uses reconciled summaries and displays aging buckets. This remains local demo storage, not a production accounting ledger. See `docs/MILESTONE_17.md` and test results.

## Milestone 18 — Double-entry accounting core

Added `apps/web/src/domain/accounting.mjs` with chart-of-accounts defaults, journal validation/posting, account ledger, trial balance, and reversal-draft helpers. See `docs/MILESTONE_18.md` and test results. The module is currently domain-only and is not yet connected to UI or persistent backend storage.

## Milestone 20 — Pharmaceutical Batch Inventory

Added the pure domain module `apps/web/src/domain/pharmaInventory.mjs` for batch/lot validation, expiry alerts, FEFO allocation, lot traceability, recalls, returns, and inventory health summaries. See `docs/MILESTONE_20.md`. This module is currently test-covered but not wired into the UI or backend.

## Milestone 22 — Sales Order Lifecycle

Added a test-covered order workflow domain engine (`apps/web/src/domain/orderWorkflow.mjs`) with order validation, status transitions/history, stock snapshot validation, reservation linkage, invoice eligibility, and order pipeline summaries. This engine is not yet connected to the UI, backend, or persistent database.

## Milestone 23 — Returns workflows
- Domain logic for sales and purchase returns: validated creation, controlled statuses, source/party/quantity validation.
- Sales returns identify the original batch and quarantine returned goods by default; restocking is opt-in for explicitly sellable items.
- Purchase returns reduce the selected active batch after quantity checks.
- Generates accounting journal drafts for approved returns and return summaries.
- See `docs/MILESTONE_23.md` and `docs/MILESTONE_23_TEST_RESULTS.md`.

## Milestone 25 — Supplier Management & Performance Domain
Added supplier profile/status helpers, quote validation and comparison (product, MOQ, currency and expiry filters), delivery/returns/evaluation performance metrics, active supplier ranking, and supplier purchase-history summaries. Pure domain functions with automated tests; not yet connected to the UI/API/database. Details: `docs/MILESTONE_25.md` and test results.

## Milestone 26 — Authentication & Security Domain
Added domain helpers for user creation and uniqueness, password-policy checks (validation only), account status history, failed-login lockout evaluation, session validation/revocation, permission checks, and credential-field filtering. **Not a production authentication service:** backend password hashing, secure cookie sessions, CSRF, HTTPS, persistence, and server-enforced authorization remain required. See `docs/MILESTONE_26.md` and test results.

## Milestone 27 — Database persistence groundwork
Introduced a normalized PostgreSQL v2 fresh-install schema in `docs/schema_v2.sql`, plus pure persistence boundary helpers for idempotency and transaction adapter execution. The schema covers identity/scope, catalog, lot stock, movements, procurement, sales, invoices/payments, transfers/returns, audit, sessions, notifications, and request idempotency. It is **not yet connected to the API or applied to a database**. See `docs/MILESTONE_27.md` and test report.

## Milestone 28 — Database Integration Foundation

MEDNOVA API now includes a PostgreSQL pool, database-aware health reporting, versioned opt-in migration runner, parameterized product repository, transactional product creation, and warehouse read repository. Configure `DATABASE_URL` in `.env`; see `.env.example` and `apps/api/migrations/README.md`. Migrations are not automatically applied unless `AUTO_MIGRATE=true`. Database endpoints require JWT and role checks. The database itself was not provisioned in this development environment, so live DB connectivity is not yet verified.

## Milestone 29 — Docker Deployment Foundation

Dockerfiles and Docker Compose now define PostgreSQL 16, the API, and the web/Nginx service, with health checks and persistent database storage. Copy `.env.example` to `.env`, set strong secrets, and run `docker compose up --build -d`. Docker validation was not run in this environment because the Docker CLI is unavailable; see `docs/MILESTONE_29.md`.

## Milestone 30 — Runtime Validation

Use `./scripts/runtime-validation.sh` on a Docker-capable machine after creating `.env` from `.env.example` and replacing all secrets. The script validates Compose, builds/starts the stack, checks web/API/database readiness, then creates and reads back a smoke-test product. It stops containers on exit while preserving the database volume. Docker was not available in the current development environment, so live runtime validation remains pending; see `docs/MILESTONE_30.md`.

## Milestone 31 — Backend Production Hardening Foundation
- Added response security headers, strict production CORS allowlisting, request/auth rate limits, bounded stale rate-limit bucket cleanup, and opt-in demo endpoints disabled in production.
- JWT verification now restricts HS256 and validates issuer, audience, subject, and allowed role. Production startup blocks placeholder/short JWT secrets.
- Rate limits: `API_RATE_LIMIT` and `AUTH_RATE_LIMIT`; demo auth requires `ENABLE_DEMO_AUTH=true` in non-production.
- Limitations: process-local rate limits, demo login is not real authentication, TLS must be configured externally, and persistent auth/session/MFA/warehouse-scope protections remain future work.
- Validation: 156 tests pass. `npm run build` could not complete because `vite` is missing in the current environment; Docker/live DB checks were not run. See `docs/MILESTONE_31.md`.

## Milestone 32 — API Services & Controllers
- Added an injected business-service layer for products, warehouses, suppliers, orders, invoices, and inventory.
- Added thin product/warehouse controller adapters.
- Services avoid direct Express and SQL dependencies, supporting unit testing and gradual API migration.
- Scope: service abstractions and unit tests; all endpoints are not yet migrated and several service adapters remain optional.
See `docs/MILESTONE_32.md` and `docs/MILESTONE_32_TEST_RESULTS.md`.

## Milestone 33 — Repository Layer Expansion

Expanded PostgreSQL repository adapters for users, organizations, suppliers, customers, purchasing, sales, invoices, payments, returns, transfers, batches, pricing, audit, notifications, and inventory. See `docs/MILESTONE_33.md` for scope and limitations.

## Milestone 34 — Transactional Business Workflows

Added transaction-oriented workflows for purchase receipt, FEFO sales fulfillment, inter-warehouse transfer, payment approval, and return processing. The PostgreSQL adapter uses row locks, guarded stock updates, stock movement records, and audit events within the same transaction. See `docs/MILESTONE_34.md` for scope and validation limits. Latest unit suite: 179 passed, 0 failed; live PostgreSQL/Docker integration remains pending.

## Milestone 35 — Accounting Integration Foundation

- Added migration `002_accounting.sql` with chart accounts, journal entries, journal lines, balanced-total constraint, and unique source idempotency.
- Added `financialPosting.mjs` builders for purchase receipt, sales COGS, customer collection, supplier invoice, and supplier payment journals.
- Added a PostgreSQL transactional journal writer that validates account existence and writes header + lines atomically.
- Updated migration runner to apply versions 001 and 002 in order.
- Transfers intentionally create no GL journal because they move inventory within the entity; they retain paired stock movements. Returns require valuation/refund policy before automatic posting and are not auto-journalized in this milestone.
- Posting adapter is a foundation and is not yet invoked by all existing transactional workflows or exposed as a production API endpoint.

## Milestone 36 — Financial Reporting & Reconciliation
Added protected reporting endpoints for general ledger, trial balance, profit and loss, balance sheet, cash/bank flow, customer/supplier invoice ledgers, aging, inventory valuation, and inventory-to-GL reconciliation. Aging currently uses invoice issue date because due dates are not yet part of the schema. See `docs/MILESTONE_36.md` and `docs/MILESTONE_36_TEST_RESULTS.md` for endpoint details, accounting boundaries, and verification limits.

## Milestone 37 — Executive Dashboard
- Admin home now includes an executive dashboard for locally stored demo sales, purchases, collections, and warehouse stock, with explicit demo labeling.
- Added authenticated PostgreSQL reporting endpoint `GET /api/db/reports/executive-dashboard?from=YYYY-MM-DD&to=YYYY-MM-DD` for admin/accountant roles.
- Server aggregates sales/purchase totals, open balances, order states, stock quantities, expiry counts, daily sales, top products, and warehouse stock.
- The current browser dashboard is not yet connected to the PostgreSQL endpoint; see `docs/MILESTONE_37.md` for data boundaries and verification.

## Milestone 38 — Operational notification center

Added persistent PostgreSQL notifications, role-scoped visibility, per-user read state, and authenticated list/scan/read endpoints. Alerts cover low stock, near/expired batches, delayed orders, overdue invoices, pending payment reviews, and purchase-order follow-up. See `docs/MILESTONE_38.md` for API details and data-rule limitations. The browser notification panel remains demo/local until connected to the real authenticated session flow.

## Milestone 39 — Real notification integration
- Browser notification center can connect to the API with a JWT, list persisted notifications, run a scan (authorized roles only), and mark one/all as read.
- Connected mode refreshes every 30 seconds; local demo mode remains explicitly separate.
- API starts a recurring PostgreSQL notification scan when `DATABASE_URL` is configured (default 5 minutes; configurable with `NOTIFICATION_SCAN_INTERVAL_MS`).
- Configure `VITE_API_BASE_URL` for the web build. Demo login is development-only (`ENABLE_DEMO_AUTH=true`) and must remain disabled in production.
- Verification: 212 tests pass. Web build and live PostgreSQL integration remain unverified in this environment because Vite and a running database are unavailable.

## Milestone 40 — authentication security foundation
- Added password policy validation and salted scrypt password hashing/verifying helpers.
- Added SHA-256 session-token fingerprint helper, lockout eligibility check, and credential-safe user view.
- Added migration `004_auth_hardening` for login failure/lockout metadata and indexes.
- These primitives are not yet wired into live login/logout endpoints or a full admin user-management UI; deployment requires applying migrations and integrating the authentication workflow.

## Milestone 41 — Database authentication workflows

Added database login/logout, admin-only user listing/creation, password hashing, persistent sessions, failed-login lockout, session revocation checks, and audit records. See `docs/MILESTONE_41.md` for API paths and limitations.

## Milestone 42 — Admin User Management UI
- API-backed user list and create-user form replaces the admin permissions placeholder.
- Uses JWT to call protected `GET/POST /api/db/users`; does not store user records locally.
- Clearly labels unsupported edit/disable/password-reset actions as not yet available.
- Verification: 226 tests pass; frontend build and live database integration remain unverified.

## Milestone 43 — User lifecycle controls
- Added admin-only user profile/role updates, account activation/deactivation, password reset, and session revocation endpoints.
- Account disable/password reset revoke active sessions; audit events are emitted.
- Guardrails prevent self-disable, self-demotion, and removal of the last active administrator.
- Admin user UI now offers these controls through the API.
- Tests: 230 passed, 0 failed. Live PostgreSQL and browser build/integration remain unverified.

## Milestone 44 — Central audit reporting
- Admin/accountant protected audit list and CSV export endpoints.
- Date, actor, action, entity filters; bounded pagination and export.
- Recursive metadata redaction before output.
- See `docs/MILESTONE_44.md` for implementation details and limitations.

## Milestone 45 — Central audit UI integration
- Admin audit workspace now supports authenticated server audit mode, action/date filters, pagination, refresh and server CSV export.
- Local demo records remain separate and labeled as local.
- Verification: `npm test` — 239 passing, 0 failing. No live PostgreSQL/deployed API validation was performed.

## Medical catalog expansion — 2026-11-26
The catalog domain now distinguishes `medicine`, `consumable`, and `device`; supports separate wholesale/retail price values, medical product metadata (brand/model/origin/color/size/material/sterility/single-use), device serial tracking and warranty fields, and base-unit conversion helpers. The admin catalog demo form exposes these fields but remains browser-local until the API/database integration is completed.

Database migration `apps/api/migrations/005_medical_catalog_and_units.sql` adds typed medical catalog metadata, product unit conversions, quantity-break price rules, serialized medical-device assets, device maintenance history, and optional batch cold-chain/regulatory fields. Apply migrations 001–005 in order only after reviewing the existing database and taking a backup. Migration 005 has not yet been applied to a live database.

The product quantity conversion helper uses a single stock base unit. For example, 3 cartons × 10 pieces per carton = 30 base units. Actual purchase/sale screens and transaction endpoints must use these conversions before production use; the current catalog UI is still explicitly demo/local storage.

## Milestone 55 — Legacy screens migrated to the cookie session
- User Management, Notifications and Audit no longer ask for, store or send a JWT: they run on the authenticated HttpOnly cookie session from Stage 54, with automatic loading/refresh and clearly labeled local fallbacks.
- The API now authenticates from the `mednova_session` cookie only; the Bearer fallback is removed, CORS no longer advertises `Authorization`, and CSRF protection covers all mutating cookie-authenticated routes.
- Added a credentialed `apiDownload` helper (used for audit CSV export) and Stage 55 tests.
- Verification: 268 tests pass, 0 fail; TypeScript syntax check clean for the web entry and API entry. Live PostgreSQL/HTTPS integration and production builds remain unverified. See `docs/MILESTONE_55_LEGACY_COOKIE_MIGRATION_2026-11-26.md`.

## Milestone 56 — Production hardening and live verification
- Fixed four real runtime bugs found only by building and running the system: the API build did not copy its `.mjs` runtime modules into `dist/` (the built API could not start), database login hung on a misused rate-limiter middleware, demo login compared the role against the wrong value, and migration 003 conflicted with the legacy `notifications` table from migration 001.
- Fixed all ~35 TypeScript build errors; `npm run build` now passes for web and API, and `package-lock.json` is included.
- Added password recovery: migration 007, hashed single-use 30-minute reset tokens, delivery webhook, session revocation, and entry-screen UI.
- Verified live against PostgreSQL 16: all migrations from an empty database, API from `dist/`, and HTTP integration tests for cookies, CSRF, login/logout and password reset. Full suite: 278 tests, 0 failures. See `docs/MILESTONE_56_PRODUCTION_HARDENING_2026-11-26.md` and `docs/RELEASE_CANDIDATE_2026-11-26.md`.

## Milestones 57–61 — Full platform completion
- Stage 57: catalog, warehouses and stock balances on the server (product CRUD with prices/categories, PATCH, stock-balances endpoint).
- Stage 58: purchasing and sales workspaces run the real order cycle (organizations/warehouses creation, PO approve/receive, SO confirm/fulfill FEFO).
- Stage 59: finance on PostgreSQL — invoices from shipped orders, transactional payments with overpayment protection, executive dashboard and reports wired live.
- Stage 60: organizations update API, server pricing rules, and offers (migration 008) with full UI.
- Stage 61: closing verification on a fresh database — migrations 001–008 from scratch, all 7 live HTTP tests pass, 298 automated tests with 0 failures, production build green. See `docs/COMPLETION_61_FULL_PLATFORM_2026-11-26.md`.

## Delivery phases 1–6 — 2026-11-30

The historical milestones above remain for traceability. The completed delivery phases are documented separately:

- Phase 1 — catalog foundation: `docs/PHASE1_CATALOG_2026-11-27.md`.
- Phase 2 — world-class platform hardening: `docs/PHASE2_WORLDCLASS_2026-11-29.md`.
- Phase 3 — baseline and CI restoration: `docs/PHASE3_BASELINE_CI_2026-11-29.md`.
- Phase 4 — discovery and merchandising: `docs/PHASE4_DISCOVERY_MERCHANDISING_2026-11-29.md`.
- Phase 5 — publishing, SSR and SEO: `docs/PHASE5_PUBLISH_SSR_SEO_2026-11-30.md`.
- Phase 6 — storefront completion: `docs/PHASE6_STOREFRONT_COMPLETION.md`.

Phase 5 keeps the public storefront anonymous (`/store` never calls `/auth/me`), serves localized SSR metadata with a single canonical origin, limits HTML and `sitemap.xml` to published/compliant sellable content, and adds explicit deployment routing and environment guidance. No Phase 5 migration was needed; the committed seed remains restorable on PostgreSQL 16.

Phase 6 completes the buyer journey in-store: `/auth/register` with immediate buyer sessions, `/store/login` and `/store/register`, guest-cart merge, mandatory sign-in before checkout (server-enforced for buyer/admin), Yemen delivery zones and YER pricing inside checkout, bank-transfer/COD payment options, guest-gated favourites and orders, an add-to-cart notice, and static About/Privacy pages. No Phase 6 migration was needed; the seed is unchanged.

## Post-Phase 6 — admin account switching

Administrators can switch from their own account into any other account from the sidebar or topbar. The switch is a short-lived, server-authorized impersonation session with an explicit return banner; it is not a client-side role selector. Every switch and return is written to `audit_events` (`account_switch_started` / `account_switch_returned`) with a shared `switchId`. The original admin session is preserved in an `HttpOnly` origin cookie, nested/self/disabled-account switches are blocked, and both switch and return remain CSRF-protected. No migration or seed change was required. See `docs/ADMIN_ACCOUNT_SWITCHING.md`.

## Post-Phase 6 — per-user workspace permissions

Administrators can tailor which workspace pages each account sees without changing its role. Role defaults mirror the sidebar navigation; an explicit `user_permissions` allow-list overrides them, and an empty update returns the account to its role defaults. The effective list is returned by `/auth/me`, login, registration and demo login, so the sidebar is correct immediately. Permission writes are admin-only, validated against the server catalog, transactional, and audited as `user_permissions_updated`. These permissions only control navigation; existing role checks on business endpoints remain authoritative. Migration `039_user_permissions.sql` adds the table, and the seed is unchanged. See `docs/USER_PERMISSIONS.md`.
