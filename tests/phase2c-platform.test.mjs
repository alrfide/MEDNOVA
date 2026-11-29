import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { metricsData, metricsText, observeBusiness } from '../apps/api/src/observability.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relative) => readFileSync(path.join(root, relative), 'utf8');

const migrate = read('apps/api/src/db/migrate.ts');
const sql = read('apps/api/migrations/037_storefront_rls_hardening.sql');
const observability = read('apps/api/src/observability.mjs');
const commerce = read('apps/api/src/commerceRoutes.mjs');
const envExample = read('.env.example');
const checkout = read('apps/api/src/checkoutRoutes.mjs');
const support = read('apps/api/src/supportRoutes.mjs');
const promo = read('apps/api/src/promoEventsRoutes.mjs');

const tables = [
  'store_delivery_zones', 'store_coupons', 'store_addresses', 'store_orders',
  'store_order_lines', 'store_order_events', 'storefront_promo_events',
  'store_support_cases', 'store_support_messages',
];

test('migration 037 extends tenant RLS additively without FORCE', () => {
  assert.ok(migrate.includes("version:'037_storefront_rls_hardening'"), 'migration 037 is not registered');
  for (const table of tables) {
    assert.ok(sql.includes(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY;`), `RLS missing on ${table}`);
    assert.ok(sql.includes(`ON ${table} FOR SELECT`), `read policy missing on ${table}`);
  }
  assert.ok(!/ALTER TABLE[^;]*FORCE ROW LEVEL SECURITY/i.test(sql), 'app-owned tables must not be forced');
  assert.ok(!/DROP TABLE|TRUNCATE|ALTER COLUMN|UPDATE /i.test(sql), 'migration must stay additive');
  assert.ok(sql.includes('app_current_tenant() IS NOT NULL'), 'guest rows must stay invisible to readers');
  assert.ok(sql.includes('USING (app_tenant_bypass())'), 'anonymous promo counters must be bypass-only');
  assert.ok(sql.includes('GRANT SELECT ON'), 'restricted reader needs explicit select grants');
  assert.ok(!/GRANT (INSERT|UPDATE|DELETE)/i.test(sql), 'reader must not receive write grants');
});

test('Stripe configuration is documented and signature checks are hardened', () => {
  for (const key of ['STRIPE_SECRET_KEY=', 'STRIPE_WEBHOOK_SECRET=', 'STORE_BASE_URL=']) {
    assert.ok(envExample.includes(key), `${key} missing from .env.example`);
  }
  assert.ok(envExample.includes('whsec_...'), 'env docs must distinguish the webhook signing secret');
  assert.ok(commerce.includes("/^\\d{1,12}$/"), 'timestamp must be numeric before the tolerance check');
  assert.ok(commerce.includes('signatures.some('), 'key rotation needs multiple v1 signatures supported');
  assert.ok(commerce.includes('raw.length > 1024 * 1024'), 'raw webhook body needs a bounded size');
  assert.ok(commerce.includes("observeBusiness('webhookSignatureRejected')"));
  assert.ok(commerce.includes("observeBusiness('webhookEventsClaimed')"));
});

test('business counters are exposed through both metrics surfaces', () => {
  const names = ['storeOrdersPlaced', 'storeOrdersCancelled', 'supportCasesOpened',
    'supportDecisions', 'promoEventsRecorded', 'webhookEventsClaimed', 'webhookSignatureRejected'];
  for (const name of names) {
    assert.ok(observability.includes(`${name}: 0`), `counter ${name} missing`);
    assert.ok(metricsText().includes(`mednova_${name}_total `), `Prometheus series missing for ${name}`);
  }
  assert.ok(metricsText().includes('mednova_stripe_configured'));
  assert.ok(typeof metricsData().stripeConfigured === 'boolean');
  assert.ok(checkout.includes("observeBusiness('storeOrdersPlaced')"));
  assert.ok(checkout.includes("observeBusiness('storeOrdersCancelled')"));
  assert.ok(support.includes("observeBusiness('supportCasesOpened')"));
  assert.ok(support.includes("observeBusiness('supportDecisions')"));
  assert.ok(promo.includes("observeBusiness('promoEventsRecorded')"));
});

test('observeBusiness ignores unknown names and non-positive amounts', () => {
  const before = metricsData().business.supportDecisions;
  observeBusiness('doesNotExist', 5);
  observeBusiness('supportDecisions', -4);
  assert.equal(metricsData().business.supportDecisions, before + 1);
  observeBusiness('supportDecisions', 2);
  assert.equal(metricsData().business.supportDecisions, before + 3);
});
