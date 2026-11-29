import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relative) => readFileSync(path.join(root, relative), 'utf8');

const api = read('apps/api/src/storefrontRoutes.mjs');
const commerce = read('apps/api/src/commerceRoutes.mjs');
const ui = read('apps/web/src/features/PublicStorefront.tsx');

test('Phase 4.1 exposes a bounded, published-only discovery search', () => {
  assert.ok(api.includes("app.get('/api/store/search'"), 'public discovery endpoint is missing');
  assert.ok(api.includes("app.get('/api/store/products'"), 'canonical catalog endpoint must remain available');
  assert.ok(api.includes('const catalogResponse = async (req, res, fallbackSort)'), 'search and catalog must share one safe read path');
  assert.ok(api.includes('product_profile_values pv WHERE pv.product_id=p.id'), 'search must include product attributes');
  assert.ok(api.includes('c.name ILIKE ${term} OR COALESCE(c.code,\'\') ILIKE ${term}'), 'search must include localized categories');
  assert.ok(api.includes('CASE WHEN p.sku ILIKE ${like} THEN 0 WHEN p.name ILIKE ${like} THEN 1 ELSE 2 END'), 'relevance must rank exact identifiers first');
  assert.ok(api.includes('ORDER BY ${order},p.id LIMIT'), 'paging needs a deterministic tie-breaker');
  assert.ok(api.includes('Math.min(Math.max(Number(req.query.limit) || 24, 1), 100)'), 'result limit must stay bounded');
});

test('Phase 4.1 keeps every public discovery read inside the compliance gate', () => {
  const gate = 'NOT EXISTS (SELECT 1 FROM vw_noncompliant_products nc WHERE nc.product_id=p.id)';
  assert.ok(api.includes(gate), 'catalog gate is missing');
  assert.ok(api.split(gate).length >= 11, 'catalog, facets, filter options and detail must all use the same gate');
  assert.ok(commerce.includes(gate), 'suggestions must not leak non-compliant products');
  assert.ok(!api.includes('FORCE ROW LEVEL SECURITY'), 'public reads must not change tenant RLS enforcement');
});

test('Phase 4.1 adds subsection and relevance filters without changing store identity', () => {
  assert.ok(api.includes('WITH RECURSIVE descendants(id)'), 'subsection filtering must include descendants');
  assert.ok(ui.includes("subcategoryId: params.get('subcategoryId')"), 'subsection query state is missing');
  assert.ok(ui.includes("['relevance', 'الأنسب', 'Relevance']"), 'relevance sort is missing from the toolbar');
  assert.ok(ui.includes("locale === 'en' ? 'Subsection' : 'القسم الفرعي'"), 'bilingual subsection control is missing');
  assert.ok(ui.includes('apiRequest(`/api/store/search?${params.toString()}`)'), 'catalog must use the discovery endpoint');
  assert.ok(ui.includes('filters: serializeFilters(query.filters), channel: channelCode'), 'channel/filter context must stay intact');
  assert.ok(ui.includes('className="ps-skip-link" href="#ps-main"'), 'accessibility skip link must remain');
  assert.ok(!ui.includes('/auth/me'), 'public store must never probe the session');
});
