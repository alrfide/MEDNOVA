# MEDNOVA Build Status

- Milestone 01: initial independent scaffold.
- Milestone 02: workspace foundation and SQL schema draft.
- Milestone 03: buyer cart/order LocalStorage demo.
- Milestone 04: PWA setup foundation.
- Milestone 05: local demo stock movements (receipt/issue/transfer).
- Milestone 06: local demo purchasing receipt linked to stock.
- Milestone 07: local demo sales order approval, preparation, dispatch, delivery/cancellation flow linked to inventory.

## Verification note
No dependency install/build has succeeded in this environment yet. A TypeScript check was attempted; it stopped on missing React, React DOM, and lucide-react packages/types. No parser/syntax diagnostics were emitted for the source, but this is not a successful app build. All operations above remain browser-local demo functionality and are not production-ready.

## Milestone 08 update (2026-11-22)
- Added a local-demo finance workspace for invoices, customer collections, and supplier payments.
- Invoice creation is gated to dispatched/delivered demo orders and duplicates are prevented.
- Collection and supplier-payment validations prevent entering amounts above the outstanding balance.
- Persisted finance demo records in LocalStorage.
- TSX syntax transpilation check passed (0 diagnostics); full dependency build remains unverified due npm install timeout.

## Integration readiness execution (2026-11-22)
- Full regression run: 240 passed, 0 failed, 0 skipped (`npm test`).
- `npm run build` attempted; web build is blocked because `vite` is missing.
- `npm install` timed out; `npm install --offline` failed because dependencies are not cached.
- PostgreSQL and Docker executables are not available in this environment; live migrations and container runtime are not verified.
- Detailed checklist and execution order: `docs/INTEGRATION_READINESS_EXECUTION.md`.

## Latest update (2026-11-28)

- Dependencies are installed; `npm run build` succeeds for both web and API (only the existing >500 kB chunk warning).
- Regression suite: 330 tests, 318 passed, 0 failed, 12 skipped; API integration suite 19/19 subtests passed (includes the runtime PIM, regulated-compliance, rich-content, telemetry, snapshot-hardening and storefront-navigation assertions).
- PostgreSQL migrations through `030_storefront_navigation_and_facets` are applied locally. `028` is unchanged because migration checksums are enforced; `029` and `030` are additive.
- Storefront/public SSR/admin payment and review controls are implemented; see `docs/AMAZON_SCALE_PLAN_2026-11-27.md` for the verified scope and production caveats.
- Local curated medical PIM is wired end-to-end: knowledge CRUD, name-triggered suggestions, editable custom attributes, enrichment audit log, and custom specs on public detail/compare. Suggestions never create or alter safety-critical rules.
- Storefront polish: channel-scoped review summaries and stars on cards, search-scope selector from published collections, keyboard shortcuts (`/`, Ctrl/⌘+K, `c`, `f`, `?`, Esc) with a help panel, and configurable delivery-estimate copy in the detail buy box.
- Regulated-compliance gate: typed product/manufacturer fields, versioned documents, dispensing authorisations, cold-chain excursion lifecycle, a separate non-compliant view, and server-side enforcement on order create and confirmation. FEFO, expiry exclusion, `vw_sellable_stock`, suspension-on-transaction and the published-only public boundary are unchanged.
- Browser E2E: knowledge create/edit/delete, smart suggest with coverage, attribute add/edit/delete, public detail/compare attribute display, compliance queue/documents/authorizations and catalog compliance fields — zero console errors and no `/auth/me` from `/store`.
- Advanced product content (A+): draft/published snapshots in `028`, hardened in `029`; admin authoring workspace with publish/unpublish/hashed module-scoped preview; public detail renders sanitized text, feature grids, images, allowlisted privacy-friendly video embeds and approved document guides. Raw HTML is never rendered.
- Snapshot hardening: every public-facing field is frozen at publish (`published_module_type`, `published_code`, `published_channel_id`, `published_sort_order`, `published_visible`). Editing a draft — including hiding it or moving it to another channel — cannot change the public view until a new publish. The authoring list surfaces "تعديلات بانتظار النشر".
- Preview hardening: tokens carry `module_id`, legacy unscoped product previews were revoked, and a preview returns exactly the one authorised module. URL allowlists reject protocol-relative `//host`, backslash variants and `data:` URIs in content, compliance documents and storefront rendering. Authoring audit failures are logged instead of being silently swallowed.
- Storefront telemetry: the only anonymous POST (`/api/store/telemetry`) stores bounded event type + product/module id + active channel + narrow target; no IP, cookie, user id, URL or free-form payload. Unknown channel codes are rejected (`INVALID_CHANNEL`), rows older than `TELEMETRY_RETENTION_DAYS` (default 180, range 30–730) are pruned, and telemetry validates the published snapshot rather than a hidden draft. Aggregates are admin/accountant-only and the CSRF exemption is limited to that single route.
- Browser E2E for tranche H + hardening: public detail showed the frozen title/code/order/channel/body while the draft showed new title/code/order/body only in the module preview; the preview rendered one module and no other draft; `//evil.example` image and unknown telemetry channel were rejected; guest `/auth/me` returned 401. No application console errors (only the two intentional negative-probe 400/401 responses); all seeded E2E data and temporary scripts were removed.
- Storefront navigation/facets repair (tranche I): the seeded `page` menu targets `HOME`/`CATALOG` were not published slugs and returned 404. Migration `030` normalises resolvable links to the published page slug and converts unresolved targets to `/store`, hides duplicate visible facets per channel/field code and adds a uniqueness guard. Public bootstrap resolves page links against published pages with a catalog fallback, and publishes one facet per field code with options derived from public, compliant `product_profile_values`.
- Storefront UI: a single Home action and a single catalog action, active nav state (with `aria-current`), menu/CTA hrefs passed through `safeDocumentHref`, empty facets dropped, filters deduplicated, and Home/scroll actions reset every catalog filter. The catalog section has a stable `#ps-catalog` anchor.
- Browser E2E for tranche I: `الرئيسية` and `كل المنتجات` both work (no 404); the facet list is unique and populated (`وحدة الأساس` with 6 values); selecting a value filters the catalog and Home clears search and facet state; no application console errors and no `/auth/me` from `/store` (only two external Google Fonts timeouts in the sandbox).
- Local validation uses raised rate limits (`API_RATE_LIMIT=1000`, `AUTH_RATE_LIMIT=100`); defaults remain restrictive. No remote is configured; commits are local only.

## Latest update (2026-12-01)

- Per-user workspace permissions: migration `039_user_permissions.sql` adds an explicit navigation allow-list per account. Empty overrides fall back to role defaults, and the effective list is returned by `/auth/me`, login, registration and demo login. Admin-only read/write endpoints validate keys against the server catalog and audit every change. See `docs/USER_PERMISSIONS.md`.
- Financial core: migration `040_financial_core.sql` adds fiscal years and monthly periods, a postable account tree with cost centers, voucher metadata (`voucher_type`, `period_id`, `reference`, `currency`, `exchange_rate`), reversals, opening balances, document sequences, tax codes, bank accounts, cheques and a pending-journal queue.
- Operational posting is now atomic: purchase receipts, sales fulfilment, invoices, payments and returns post their journals inside the same transaction as the stock/invoice change. Receipts debit `1200` and credit GRNI `2100`; supplier invoices clear `2100` against `2000`, removing the previous double counting. Payment journals are selected from the invoice type, so supplier payments never touch `1100`.
- Returns post revenue (`4100`) and cost (`1200`/`5000`) reversals using batch cost and invoiced price captured on `return_lines`.
- Posting refuses closed/locked periods (`ACCOUNTING_PERIOD_CLOSED`), non-postable accounts, unknown cost centers and duplicate sources; reversals are mirrored, linked and require a reason. Reports count posted and reversed entries, so reversals net to zero while staying auditable.
- New finance API surface and `FinanceCenter` UI: overview, chart of accounts with statements, daily journals (draft/post/reverse), fiscal periods (create/close/reopen), cost centers and opening balances. See `docs/FINANCIAL_CORE.md`.
- Verification: `npm test` 399 tests, 387 passed, 0 failed, 12 skipped; `apps/api` suite 43 passed, including the live financial-core cycle that asserts every journal line and the period lock. Migrations `039` and `040` applied locally; both builds succeed.
- Banking and cheques (F2): migration `041_banking_and_cheques.sql` adds idempotent bank statement import, statement matching/unmatching/ignore, reconciliation snapshots with complete/lock, and the cheque lifecycle. Cheques post `1050`/`1100` when received and `2000`/`2050` when issued, then clear to `1010`; each stage has its own source type so repeated transitions cannot double-post. Two new finance tabs (البنوك والمطابقة، الشيكات) use the same API. Live `banking.test.mjs` covers import replay, matching, reconciliation and both cheque directions with exact journal lines and cleans up fully.
- Verification after F2: `npm test` 402 tests, 390 passed, 0 failed, 12 skipped; `apps/api` suite 44 passed. Migrations `039`, `040` and `041` applied locally; both builds succeed. See `docs/FINANCIAL_CORE.md`.
- Fixed assets (F3): migration `042_fixed_assets.sql` adds categories, the asset register, monthly straight-line depreciation runs (draft/post) and disposals with gain/loss. Acquisition debits `1300`, depreciation debits `5300`/credits `1250`, disposal clears `1250` and `1300` with proceeds and `4300`/`5400` for the difference. New «الأصول الثابتة» finance tab. Live test covers capitalization, preview, posted run, duplicate refusal, loss disposal and double-disposal refusal with full cleanup.
- Verification after F3: `apps/api` suite 45 passed with serial execution (`--test-concurrency=1`) because tests share the database and period lock; web and API builds succeed. See `docs/FINANCIAL_CORE.md`.
- Budgets (F4): migration `043_budgets.sql` adds annual budgets per fiscal year with account/center/month lines, draft/approve workflow and a variance endpoint that compares planned amounts against posted journal movement in the account's natural direction. New «الميزانيات» finance tab. Live test covers creation, approval, delete guards and variance math with full cleanup.
- Verification after F4: root `npm test` 407 tests (395 passed, 12 skipped, 0 failed); `apps/api` suite 46 passed; web and API builds succeed; migration `043` applied locally. See `docs/FINANCIAL_CORE.md`.
- Year-end closing (F5): migration `044_fiscal_closing.sql` adds closing history with one active closing per year, a preview endpoint, a close endpoint that posts a `closing` voucher to retained earnings `3100` and locks all periods, and an admin reopen that reverses the entry and reopens the year. New «الإقفال السنوي» finance tab. Live test covers preview, journal lines, period locks, double-close refusal, reopen and re-close with full cleanup.
- Verification after F5: `apps/api` suite 47 passed; web and API builds succeed; migration `044` applied locally. See `docs/FINANCIAL_CORE.md`.
- Payroll (F6): migration `045_payroll.sql` adds employees, monthly payroll runs and run lines. Approval posts debit `5200` against `2150` net, `2160` social insurance, `2210` income tax and `2170` other deductions; payment clears `2150` to bank `1010` or cash `1000`. Approved runs are immutable. New «الرواتب» finance tab. Live test covers approval lines, payment, double-approval refusal and draft deletion with full cleanup.
- VAT/tax returns (F7): migration `046_tax_reports.sql` adds `tax_returns` with one return per code and period. Summary reads output VAT from `2200` credits and input VAT from `1205` debits over posted/reversed journals excluding closing vouchers; returns follow draft → filed → paid, filed returns are immutable except payment, and payment debits `2200` against bank/cash. New «الضرائب» finance tab. Live test covers summary math, filing, payment and guards with full cleanup.
- Closing reports (F8): read-only trial balance (opening/movement/closing), income statement, balance sheet and closing summary per fiscal year; closing vouchers are included in the trial balance but excluded from the income statement. New «تقارير الإقفال» finance tab. Live test asserts the movement produced by a known journal and cleans up.
- Verification after F6–F8: root `npm test` 414 tests (402 passed, 12 skipped, 0 failed); `apps/api` suite 50 passed; web and API builds succeed; migrations `045` and `046` applied locally. See `docs/FINANCIAL_CORE.md`.
