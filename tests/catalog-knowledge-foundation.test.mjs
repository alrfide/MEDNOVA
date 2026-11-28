import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

test('catalog knowledge foundation adds field-level provenance without touching applied migrations', () => {
  const migration = read('apps/api/migrations/031_catalog_knowledge_foundation.sql');
  for (const token of [
    'CREATE TABLE IF NOT EXISTS term_dictionary',
    'CREATE TABLE IF NOT EXISTS attribute_evidence',
    'CREATE TABLE IF NOT EXISTS attribute_conflicts',
    'CREATE TABLE IF NOT EXISTS review_tasks',
    'ALTER TABLE product_profile_values ADD COLUMN IF NOT EXISTS source',
    'ALTER TABLE product_profile_values ADD COLUMN IF NOT EXISTS confidence',
    'ALTER TABLE product_profile_values ADD COLUMN IF NOT EXISTS verification_status',
    'ALTER TABLE categories ADD COLUMN IF NOT EXISTS synonyms',
    'ALTER TABLE categories ADD COLUMN IF NOT EXISTS regulated_flag',
    'لور لوك', 'syrnge', 'blueprint_seed',
  ]) assert.ok(migration.includes(token), `migration missing ${token}`);
  assert.ok(!migration.includes('DROP TABLE'), 'migration must be additive');
  assert.ok(!migration.includes('DELETE FROM products'), 'migration must not delete products');

  const registry = read('apps/api/src/db/migrate.ts');
  assert.ok(registry.includes("'031_catalog_knowledge_foundation'"), 'migration must be registered');
  for (const applied of ['028_product_content_and_analytics', '029_product_content_snapshot_hardening', '030_storefront_navigation_and_facets']) {
    assert.ok(registry.includes(applied), `${applied} must stay registered`);
  }
});

test('profile values are editable with source, confidence and verification state', () => {
  const routes = read('apps/api/src/phase1Routes.mjs');
  for (const token of [
    "'/api/db/products/:id/profile-values'",
    "'/api/db/products/:id/profile-values/:fieldCode'",
    "'/api/db/products/:id/profile-values/:fieldCode/verify'",
    'CONFIRMED_VALUE_LOCKED',
    'CONFIRMED_VALUE_CHANGE_REASON_REQUIRED',
    'product_profile_value_updated',
    'product_profile_value_verified',
    'attribute_evidence',
    'verification_status',
  ]) assert.ok(routes.includes(token), `routes missing ${token}`);

  // Confirmed values must not be overwritten silently.
  const confirmedGuard = routes.indexOf("current?.verification_status === 'confirmed' && valueChanged");
  const forceGuard = routes.indexOf('if (!body.force)');
  assert.ok(confirmedGuard > 0 && forceGuard > confirmedGuard, 'confirmed value guard must precede force check');

  // Smart creation must never label template defaults as reviewed facts.
  assert.ok(routes.includes("const source = explicit ? 'manual' : 'template_default'"), 'template defaults need their own source');
  assert.ok(routes.includes("const status = explicit ? 'reviewed' : 'suggested'"), 'template defaults must stay suggested');

  const ui = read('apps/web/src/features/Phase1CatalogWorkspace.tsx');
  for (const token of [
    'قيم البروفايل والإسناد',
    'غير محدد — يحتاج مراجعة',
    'المصدر:',
    'حالة التحقق',
    'تجاوز القيمة المؤكدة',
    'profile-values',
  ]) assert.ok(ui.includes(token), `catalog UI missing ${token}`);

  assert.doesNotMatch(routes, /fetch\(|axios|openai|anthropic/i, 'provenance must stay local');
});
