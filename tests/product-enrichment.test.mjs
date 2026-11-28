import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

test('product enrichment PIM is local, curated, editable and auditable', () => {
  const migration = read('apps/api/migrations/026_product_enrichment.sql');
  for (const token of [
    'product_knowledge_entries', 'product_custom_attributes', 'product_enrichment_runs',
    'NITRILE_GLOVES', 'SYRINGE', 'PARACETAMOL', 'RAPID_TEST_KIT',
  ]) assert.ok(migration.includes(token), `migration missing ${token}`);
  assert.ok(read('apps/api/src/db/migrate.ts').includes('026_product_enrichment'));

  const routes = read('apps/api/src/productEnrichmentRoutes.mjs');
  for (const token of [
    "'/api/admin/product-knowledge'", "'/api/admin/product-knowledge/suggest'",
    "'/api/admin/product-custom-attributes'", "'/api/admin/product-enrichment/runs'",
    'local_curated', 'missing_required', 'unknown',
  ]) assert.ok(routes.includes(token), `routes missing ${token}`);
  assert.doesNotMatch(routes, /fetch\(|axios|openai|anthropic/i, 'knowledge source must stay local');

  const phase1 = read('apps/api/src/phase1Routes.mjs');
  assert.ok(phase1.includes('enrichmentCode'));
  assert.ok(phase1.includes('product_custom_attributes'));
  assert.ok(phase1.includes('product_enrichment_runs'));
  assert.ok(phase1.includes('customAttributes: customAttributes.rows'));

  const storefront = read('apps/api/src/storefrontRoutes.mjs');
  assert.ok(storefront.includes('FROM product_custom_attributes'));

  const catalog = read('apps/web/src/features/Phase1CatalogWorkspace.tsx');
  assert.ok(catalog.includes('product-knowledge/suggest'));
  assert.ok(catalog.includes('إضافة خاصية'));
  assert.ok(catalog.includes('حذف الخاصية'));
  assert.ok(catalog.includes('enrichmentCode'));

  const admin = read('apps/web/src/features/AdminControlCenter.tsx');
  assert.ok(admin.includes('key: \'knowledge\''));
  assert.ok(admin.includes('key: \'enrichment\''));
  assert.ok(admin.includes('قاعدة المعرفة الطبية'));
  assert.ok(admin.includes('productType: form.productType || null'), 'empty productType must become null');

  const publicStore = read('apps/web/src/features/PublicStorefront.tsx');
  assert.ok(publicStore.includes('detail?.customAttributes'));
  assert.ok(publicStore.includes('item.customAttributes'));
  assert.ok(publicStore.includes('attr.value_label'), 'custom attribute labels must use the public API shape');
});
