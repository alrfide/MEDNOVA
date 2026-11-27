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
- Regression suite: 325 tests, 313 passed, 0 failed, 12 skipped; API integration suite 18/18 subtests passed (includes the runtime PIM, regulated-compliance and rich-content/telemetry suites).
- PostgreSQL migrations through `028_product_content_and_analytics` are applied locally.
- Storefront/public SSR/admin payment and review controls are implemented; see `docs/AMAZON_SCALE_PLAN_2026-11-27.md` for the verified scope and production caveats.
- Local curated medical PIM is wired end-to-end: knowledge CRUD, name-triggered suggestions, editable custom attributes, enrichment audit log, and custom specs on public detail/compare. Suggestions never create or alter safety-critical rules.
- Storefront polish: channel-scoped review summaries and stars on cards, search-scope selector from published collections, keyboard shortcuts (`/`, Ctrl/⌘+K, `c`, `f`, `?`, Esc) with a help panel, and configurable delivery-estimate copy in the detail buy box.
- Regulated-compliance gate: typed product/manufacturer fields, versioned documents, dispensing authorisations, cold-chain excursion lifecycle, a separate non-compliant view, and server-side enforcement on order create and confirmation. FEFO, expiry exclusion, `vw_sellable_stock`, suspension-on-transaction and the published-only public boundary are unchanged.
- Browser E2E: knowledge create/edit/delete, smart suggest with coverage, attribute add/edit/delete, public detail/compare attribute display, compliance queue/documents/authorizations and catalog compliance fields — zero console errors and no `/auth/me` from `/store`.
- Advanced product content (A+): draft/published snapshots in `028`; admin authoring workspace with publish/unpublish/hashed per-product preview; public detail renders sanitized text, feature grids, images, allowlisted privacy-friendly video embeds and approved document guides. Raw HTML is never rendered.
- Storefront telemetry: the only anonymous POST (`/api/store/telemetry`) stores bounded event type + product/module id + channel + narrow target; no IP, cookie, user id, URL or free-form payload. Aggregates are admin/accountant-only and the CSRF exemption is limited to that single route.
- Browser E2E for tranche H: public detail showed published text/video/guide only, draft body stayed hidden and appeared only in the preview token, telemetry body was bounded, admin workspace rendered with no console errors; all seeded E2E data was removed.
- Local validation uses raised rate limits (`API_RATE_LIMIT=1000`, `AUTH_RATE_LIMIT=100`); defaults remain restrictive. No remote is configured; commits are local only.
