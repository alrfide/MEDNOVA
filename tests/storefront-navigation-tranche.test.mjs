import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relative) => readFileSync(path.join(root, relative), 'utf8');

const migrate = read('apps/api/src/db/migrate.ts');
const sql = read('apps/api/migrations/030_storefront_navigation_and_facets.sql');
const routes = read('apps/api/src/storefrontRoutes.mjs');
const ui = read('apps/web/src/features/PublicStorefront.tsx');
const css = read('apps/web/src/features/publicStorefront.css');

test('migration 030 repairs menu targets and facet duplicates without touching safety rules', () => {
  assert.ok(migrate.includes("version:'030_storefront_navigation_and_facets'"), 'migration 030 is not registered');
  assert.ok(sql.includes("WHEN m.slug IS NULL THEN 'url'") && sql.includes("THEN '/store'"), 'unpublished page links must become a catalog URL');
  assert.ok(sql.includes('navigation_items'), 'menu repair is missing');
  assert.ok(sql.includes('PARTITION BY channel_id, lower(field_code)'), 'facets must be deduplicated per channel');
  assert.ok(sql.includes('uq_search_facets_visible_code'), 'visible facets need a uniqueness guard');
  assert.ok(sql.includes('SET visible = false'), 'duplicates should be hidden, not deleted');
  assert.ok(!/vw_sellable_stock|product_content_modules|storefront_interactions/.test(sql), 'safety and content tables must not be modified');
});

test('public API resolves menu links and serves one usable facet per field code', () => {
  assert.ok(routes.includes('resolveMenuLink'), 'menu link resolver is missing');
  assert.ok(routes.includes("raw === '/store' || raw.startsWith('/store/page/')"), 'internal catalog links need explicit handling');
  assert.ok(routes.includes("pages.find((entry)"), 'page links must resolve against published pages');
  assert.ok(routes.includes('const facetsFor'), 'facet normalizer is missing');
  assert.ok(routes.includes('seen.has(code)'), 'duplicate facet codes must be skipped');
  assert.ok(routes.includes('JOIN public_products pp ON pp.id=pv.product_id'), 'facet options must come from public products');
  assert.ok(routes.includes('vw_noncompliant_products'), 'facet options must exclude non-compliant products');
  assert.ok(routes.includes('facetsFor(channel?.id || null)'), 'bootstrap must use the normalized facets');
  assert.ok(routes.includes('menusFor(channel?.id || null, pages)'), 'bootstrap must resolve menus with published pages');
  assert.ok(!routes.includes('SELECT field_code,label,input_type,multiple,sort_order,config FROM search_facets'), 'raw facet rows must not be published');
});

test('storefront navigation is functional, deduplicated and allowlisted', () => {
  assert.ok(ui.includes('function emptyCatalog'), 'home must reset catalog filters');
  assert.ok(ui.includes('const goHome = () =>'), 'home action is missing');
  assert.ok(ui.includes('setQuery((current) => emptyCatalog(current.limit))'), 'home must not keep stale filters');
  assert.ok(ui.includes("if (type === 'catalog' || (type === 'url' && value === '/store')) return goHome();"), 'catalog menu action is missing');
  assert.ok(ui.includes('const resolvePage = (value: string) =>'), 'client page resolution is missing');
  assert.ok(ui.includes("if (!page || !pageKey(String(page.slug || ''))) return goHome();"), 'unresolved page links must fall back to the catalog');
  assert.ok(ui.includes('const href = safeDocumentHref(value);'), 'menu links must use the shared allowlist');
  assert.ok(ui.includes('safeDocumentHref(typeof raw === \'string\' ? \'\' : String(cta.url ?? cta.href ?? \'\'))'), 'CTA links must use the shared allowlist');
  assert.ok(ui.includes("location === 'header' && String(item.linkType || 'url') === 'page'"), 'header must not duplicate the Home action');
  assert.ok(ui.includes('id="ps-catalog"'), 'catalog section needs a scroll anchor');
  assert.ok(ui.includes('scrollToCatalog()'), 'category/collection links must reveal results');
  assert.ok(ui.includes('!optionList(facet, locale).length'), 'empty facets must not render');
  assert.ok(ui.includes('aria-current='), 'active navigation needs an accessible state');
  assert.ok(css.includes('.ps-nav > button.on'), 'active navigation needs visible styling');
  assert.ok(!/href="\/\//.test(ui), 'protocol-relative links are not allowed');
  assert.ok(!/dangerouslySetInnerHTML/.test(ui), 'raw HTML must never be rendered');
});
