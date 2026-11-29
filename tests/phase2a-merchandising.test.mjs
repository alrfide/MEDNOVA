import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { registerPromoEventsRoutes } from '../apps/api/src/promoEventsRoutes.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relative) => readFileSync(path.join(root, relative), 'utf8');

const migrate = read('apps/api/src/db/migrate.ts');
const sql = read('apps/api/migrations/035_storefront_merchandising.sql');
const routes = read('apps/api/src/promoEventsRoutes.mjs');
const index = read('apps/api/src/index.ts');
const storefrontApi = read('apps/api/src/storefrontRoutes.mjs');
const storefront = read('apps/web/src/features/PublicStorefront.tsx');
const checkout = read('apps/web/src/features/StoreCheckout.tsx');
const admin = read('apps/web/src/features/AdminControlCenter.tsx');

const makeRes = () => ({
  statusCode: 200, body: null,
  status(code) { this.statusCode = code; return this; },
  json(payload) { this.body = payload; return this; },
});

function captureRoutes(query) {
  const registered = new Map();
  const app = {
    get: (path, ...handlers) => registered.set(`GET ${path}`, handlers.at(-1)),
    post: (path, ...handlers) => registered.set(`POST ${path}`, handlers.at(-1)),
  };
  registerPromoEventsRoutes({
    app, query,
    auth: () => (_req, _res, next) => next?.(),
    allow: () => () => () => {},
  });
  return registered;
}

test('migration 035 adds anonymous promo counters without identity data', () => {
  assert.ok(migrate.includes("version:'035_storefront_merchandising'"), 'migration 035 is not registered');
  assert.ok(sql.includes('CREATE TABLE IF NOT EXISTS storefront_promo_events'), 'promo event table is missing');
  assert.ok(sql.includes("event_type text NOT NULL CHECK (event_type IN ('impression','click'))"), 'only impression/click are allowed');
  assert.ok(sql.includes('idx_spe_created'), 'retention index is missing');
  assert.ok(!/ALTER TABLE|DROP TABLE|TRUNCATE/i.test(sql), 'the migration must be additive only');
  const table = sql.split('CREATE TABLE IF NOT EXISTS storefront_promo_events')[1].split('CREATE INDEX')[0];
  assert.ok(!/ip|user_id|user_agent|cookie|email|phone|url|query_string/i.test(table), 'promo telemetry must not store identity data');
});

test('promo events are validated against published snapshots and stay anonymous', () => {
  assert.ok(index.includes("registerPromoEventsRoutes({app,query,auth,allow})"), 'promo routes are not registered');
  assert.ok(index.includes("req.path==='/api/store/promo-events'"), 'promo telemetry needs the narrow CSRF exemption');
  assert.ok(routes.includes("JOIN store_pages p ON p.id=pub.page_id AND p.published_version=pub.version"), 'draft blocks must not be measurable');
  assert.ok(routes.includes("pub.snapshot->'blocks'"), 'promo codes must come from the published snapshot');
  assert.ok(!/INSERT INTO storefront_promo_events\([^)]*(user|ip|email|phone)/i.test(routes), 'the insert must remain bounded');
  assert.ok(routes.includes("app.get('/api/admin/promo-metrics', auth, allow('admin', 'accountant')"), 'admin metrics must be authenticated');
});

test('promo route rejects drafts, identity fields, and records published events', async () => {
  const calls = [];
  let published = true;
  const query = async (statement, params) => {
    calls.push({statement, params});
    if (/FROM store_channels/.test(statement)) return {rows: [{id: '11111111-1111-4111-8111-111111111111'}]};
    if (/FROM page_publications/.test(statement)) return {rows: published ? [{1: 1}] : [], rowCount: published ? 1 : 0};
    return {rows: [], rowCount: 1};
  };
  const registered = captureRoutes(query);
  const handler = registered.get('POST /api/store/promo-events');
  assert.ok(handler, 'POST /api/store/promo-events is missing');
  assert.ok(registered.get('GET /api/admin/promo-metrics'), 'GET /api/admin/promo-metrics is missing');

  const base = {
    channelCode: 'WEB', pageSlug: 'home', blockKey: 'PROMO_1',
    promoCode: 'SPRING26', eventType: 'impression',
  };
  const okRes = makeRes();
  await handler({body: base, ip: '10.0.0.1', headers: {}}, okRes);
  assert.equal(okRes.statusCode, 201, 'published promo must be recorded');
  assert.equal(okRes.body.recorded, true);
  const insert = calls.find((call) => /INSERT INTO storefront_promo_events/.test(call.statement));
  assert.deepEqual(insert.params, ['WEB', 'home', 'PROMO_1', 'SPRING26', 'impression']);

  const draftRes = makeRes();
  published = false;
  await handler({body: {...base, blockKey: 'PROMO_2'}, ip: '10.0.0.2', headers: {}}, draftRes);
  assert.equal(draftRes.statusCode, 404);
  assert.equal(draftRes.body.error, 'PROMO_NOT_PUBLISHED');

  const identityRes = makeRes();
  published = true;
  await handler({body: {...base, blockKey: 'PROMO_3', email: 'buyer@example.com'}, ip: '10.0.0.3', headers: {}}, identityRes);
  assert.equal(identityRes.statusCode, 400);
  assert.equal(identityRes.body.error, 'INVALID_PROMO_EVENT');
});

test('admin promo metrics stay bounded to a safe day window', async () => {
  const registered = captureRoutes(async (statement) => {
    if (/count\(\*\)::int AS total/.test(statement)) return {rows: [{total: 7}]};
    if (/count\(DISTINCT promo_code\)/.test(statement)) return {rows: [{codes: 2}]};
    return {rows: [{promo_code: 'SPRING26', event_type: 'click', count: 3, channel_code: 'WEB', page_slug: 'home'}]};
  });
  const res = makeRes();
  await registered.get('GET /api/admin/promo-metrics')({query: {days: '999'}}, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.days, 90);
  assert.equal(res.body.total, 7);
  assert.equal(res.body.codes, 2);
  assert.equal(res.body.summary[0].pageSlug, 'home');
});

test('discovery fixes keep price sorting, subcategory URLs, and published-only reads', () => {
  assert.ok(/price_asc: 'price ASC'/.test(storefrontApi), 'price sort must use the selected price alias directly');
  assert.ok(!/COALESCE\(price|COALESCE\(base\.price/.test(storefrontApi), 'price sort must not wrap the output alias');
  assert.ok(storefrontApi.includes('subcategories: childRows.filter'), 'child categories need public section identities');
  assert.ok(storefrontApi.includes("FROM vw_published_pages"), 'pages must remain snapshot-only');
  assert.ok(storefront.includes('onImpress={() => reportPromo(block, \'impression\')}'), 'promo impressions are missing');
  assert.ok(storefront.includes("configText(config, locale, ['promoCode'])"), 'only explicit promo codes should be measured');
  assert.ok(storefront.includes("apiRequest('/api/store/delivery-zones')"), 'store shell needs the active zone list');
  assert.ok(storefront.includes('mednova_store_zone'), 'delivery zone must persist for checkout');
  assert.ok(storefront.includes('openSection(child)'), 'subcategories need their own section URL');
  assert.ok(checkout.includes("localStorage.getItem('mednova_store_zone')"), 'checkout must honour the shell zone choice');
  assert.ok(admin.includes('/api/admin/promo-metrics'), 'admin needs a measured promo view');
});
