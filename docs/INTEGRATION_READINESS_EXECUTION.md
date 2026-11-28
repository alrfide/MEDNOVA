# MEDNOVA — Integration Readiness Execution (2026-11-22)

This work pauses feature development and verifies the current codebase, then records the next runnable integration steps. It does not claim production readiness.


## 1. Checks actually executed

| Check | Command / evidence | Result |
|---|---|---|
| Regression suite | `npm test` | PASS — 240 passed, 0 failed, 0 skipped |
| Web production build | `npm run build` | BLOCKED — `vite: not found` because dependencies are not installed |
| Dependency installation | `npm install` | BLOCKED — timed out in this environment |
| Offline install | `npm install --offline` | BLOCKED — npm cache has no `concurrently` package metadata |
| PostgreSQL | `psql` availability | NOT AVAILABLE — no executable detected |
| Docker | `docker` availability | NOT AVAILABLE — no executable detected |

The unit tests are runnable Node tests; passing them does not prove live PostgreSQL workflows or a production build.


## 2. Regression verification

`npm test` was run on the workspace and returned 240/240 passing tests. The tests include financial posting, reporting foundations, API hardening, audit filters/redaction/export, authentication/security helpers, user-management API wiring, transactional inventory workflows, FEFO allocation, supplier features, and the stage-46 JWT session-hash regression test.


## 3. Stage-46 fix carried forward

The regression test verifies that the session stores a hash of the exact signed JWT later checked by the authentication middleware. This fixes the previously mismatched session token/hash input. It is covered by a deterministic test; live database behavior remains unverified.


## 4. Build / infrastructure blockers

- Frontend dependencies (`vite`, React, etc.) are not installed; build cannot run.
- API dependencies and type declarations are not installed; API build cannot be confirmed.
- npm install timed out, and offline installation failed due absent cache entries.
- Docker and PostgreSQL command-line tools are unavailable.
- No production deployment or mobile APK build has been performed.

No lockfile was generated as part of the failed install attempt.


## 5. Data / runtime boundaries

The codebase contains a mix of browser-local demo modules and server/database modules. The UI must not imply local demo data is persisted centrally. For each operational screen, integration status must be checked separately: list/read, create, update, delete/void, permissions, error/loading states, and persistence after restart.


## 6. Integration acceptance checklist (not yet passed)

### Environment
- [ ] Install dependencies in an environment with registry access.
- [ ] Commit and review a lockfile.
- [ ] Build web workspace.
- [ ] Build API workspace.
- [ ] Start PostgreSQL and API using Compose.
- [ ] Apply all migrations from a clean database.
- [ ] Verify health endpoint and readiness check.

### Authentication
- [ ] Login, logout, expired token, revoked session, disabled user.
- [ ] Concurrent failed-login attempts and lockout are atomic.
- [ ] Concurrent last-admin changes cannot remove all active admins.
- [ ] Role-based API tests using real DB-backed users.

### Core ERP flows
- [ ] Purchase order -> receipt -> batch/stock/movement -> supplier invoice -> payable/journal.
- [ ] Sale/order -> reservation -> FEFO allocation -> dispatch -> invoice/revenue/COGS -> payment.
- [ ] Transfer -> source/destination stock and movement records; no ownership/P&L distortion.
- [ ] Return -> validation -> disposition/quarantine/restock -> accounting treatment.
- [ ] Every flow is idempotent and rollback-tested against PostgreSQL.

### Reports / alerts / audit
- [ ] Trial balance ties to posted journals.
- [ ] Inventory valuation reconciles with GL inventory account.
- [ ] Executive dashboard uses live query results, not demo fallback silently.
- [ ] Alert worker runs with observable health and dedupe persistence.
- [ ] Audit coverage for sensitive actions and export redaction verified against live DB.

### UI / mobile
- [ ] No operational screen silently writes only LocalStorage while showing server status.
- [ ] Loading, empty, offline, validation, and permission states verified.
- [ ] Responsive RTL behavior checked on small Android screens.
- [ ] PWA/installability reviewed.
- [ ] APK build and installation test (only after web/API flows pass).


## 7. Prioritized execution order

1. Resolve dependency access and create lockfile.
2. Build web and API; fix compile/type errors before runtime.
3. Start PostgreSQL/API and run migrations from an empty database.
4. Fix DB-backed authentication/session verification.
5. Verify role enforcement and organization/buyer data isolation.
6. Wire products/warehouses/batches/stock screens to API.
7. Run purchase receipt workflow end-to-end.
8. Run sale/FEFO/invoice/payment workflow end-to-end.
9. Run transfers and returns end-to-end.
10. Integrate accounting posting and validate reports/reconciliation.
11. Integrate alert worker and central audit UI.
12. Conduct UI/mobile acceptance and then package APK.


## 8. Truthful status

- **Verified:** 240 Node tests pass.
- **Verified:** stage-46 session hash regression test is included and passes.
- **Blocked:** web/API production builds, dependency install.
- **Not verified:** live PostgreSQL migrations, API integration, Docker runtime, real workflows, deployment, Android APK.
