import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relative) => readFileSync(path.join(root, relative), 'utf8');

const migrate = read('apps/api/src/db/migrate.ts');
const reviewsSql = read('apps/api/migrations/023_product_reviews.sql');
const paymentsSql = read('apps/api/migrations/024_payment_providers.sql');
const rlsSql = read('apps/api/migrations/025_tenant_rls.sql');
const commerce = read('apps/api/src/commerceRoutes.mjs');
const seo = read('apps/api/src/seoRoutes.mjs');
const renderer = read('apps/api/src/services/ssrRenderer.mjs');
const apiIndex = read('apps/api/src/index.ts');
const poolModule = read('apps/api/src/db/pool.ts');
const server = read('server.js');
const nginx = read('infra/nginx/default.conf');
const ui = read('apps/web/src/features/PublicStorefront.tsx');
const css = read('apps/web/src/features/publicStorefront.css');
const buyer = read('apps/web/src/features/BuyerStoreWorkspace.tsx');
const control = read('apps/web/src/features/AdminControlCenter.tsx');

test('migration registry includes the Amazon-scale tranche', () => {
  for (const version of ['023_product_reviews', '024_payment_providers', '025_tenant_rls']) {
    assert.ok(migrate.includes(`version:'${version}'`), `${version} is not registered`);
  }
  assert.ok(reviewsSql.includes("status text NOT NULL DEFAULT 'pending'"), 'reviews must start unmoderated');
  assert.ok(reviewsSql.includes('CHECK (rating BETWEEN 1 AND 5)'), 'rating must be bounded');
  assert.ok(paymentsSql.includes('payment_events'), 'payment webhook idempotency table is missing');
  assert.ok(paymentsSql.includes("CHECK (payment_status IN ('unpaid','awaiting_payment','paid','failed','refunded'))"), 'payment status must be constrained');
  assert.ok(rlsSql.includes('app_can_access_tenant'), 'tenant predicate is missing');
  assert.ok(rlsSql.includes('ENABLE ROW LEVEL SECURITY'), 'RLS is not enabled');
  assert.ok(poolModule.includes('withTenantContext'), 'request-scoped tenant context is missing');
  assert.ok(poolModule.includes('app.tenant_id'), 'tenant GUC is not applied to queries');
  assert.ok(apiIndex.includes("req.path==='/api/webhooks/stripe'"), 'webhook bypass context is missing');
  assert.ok(apiIndex.includes("decoded.role==='admin'"), 'admin bypass context is missing');
});

test('reviews are public-read, authenticated-write and admin-moderated', () => {
  assert.ok(commerce.includes("app.get('/api/store/products/:id/reviews'"), 'public review read is missing');
  assert.ok(commerce.includes("r.status='published'"), 'public reviews must be moderated first');
  assert.ok(commerce.includes("app.post('/api/store/reviews', auth, allow('buyer', 'admin')"), 'review writes must require a session');
  assert.ok(commerce.includes("app.post('/api/admin/reviews/:id/moderate', auth, allow('admin')"), 'moderation must be admin-only');
  assert.ok(commerce.includes('DUPLICATE_REVIEW'), 'duplicate reviews must be rejected');
  assert.ok(commerce.includes("replace(/<[^>]*>/g, '')"), 'review text must be stripped of HTML');
});

test('payments never trust the client for amount or status', () => {
  assert.ok(commerce.includes('SUM(entered_quantity*unit_price-discount)'), 'server must compute the order total');
  assert.ok(commerce.includes('stripeSignatureValid'), 'Stripe webhook signature verification is missing');
  assert.ok(commerce.includes('ON CONFLICT (provider_code,event_id) DO NOTHING'), 'webhook replay guard is missing');
  assert.ok(commerce.includes("app.post('/api/webhooks/stripe'"), 'Stripe webhook endpoint is missing');
  assert.ok(apiIndex.includes("req.path==='/api/webhooks/stripe'"), 'webhook must bypass cookie CSRF');
  assert.ok(apiIndex.includes("express.raw({type:'application/json'"), 'webhook needs raw body for HMAC');
  assert.ok(!commerce.includes('card_number'), 'card data must never be stored');
});

test('SSR and SEO use published data only', () => {
  assert.ok(renderer.includes('react-dom/server'), 'React SSR renderer is missing');
  assert.ok(renderer.includes('renderToStaticMarkup'), 'static markup rendering is missing');
  assert.ok(!/window\.|document\.|localStorage/.test(renderer), 'SSR renderer must not use browser globals');
  assert.ok(seo.includes('vw_published_pages'), 'SEO must read published snapshots');
  assert.ok(seo.includes('Disallow: /store/preview/'), 'preview routes must not be indexed');
  assert.ok(renderer.includes('application/ld+json'), 'JSON-LD is missing');
  assert.ok(server.includes("p === '/store'"), 'Hostinger entry must proxy SSR routes');
  assert.ok(server.includes("p === '/robots.txt'"), 'robots.txt must be proxied');
  assert.ok(server.includes("p === '/sitemap.xml'"), 'sitemap.xml must be proxied');
  assert.ok(nginx.includes('location = /store'), 'nginx must proxy SSR routes');
});

test('storefront adds autocomplete, gallery and reviews without public writes', () => {
  assert.ok(ui.includes('/api/store/suggest'), 'search autocomplete is missing');
  assert.ok(ui.includes('className="ps-suggestions"'), 'suggestion list is missing');
  assert.ok(ui.includes('className="ps-gallery-thumbs"'), 'gallery thumbnails are missing');
  assert.ok(ui.includes('className="ps-review-form"'), 'review form is missing');
  assert.ok(ui.includes('/api/store/products/${encodeURIComponent(detailId)}/reviews'), 'review list is missing');
  assert.ok(ui.includes('aria-expanded={suggestOpen'), 'combobox state is not exposed');
  assert.ok(css.includes('.ps-review-list'), 'review styling is missing');
  assert.ok(css.includes('.ps-gallery-thumbs'), 'gallery styling is missing');
  assert.ok(!ui.includes('/api/store/orders'), 'public storefront must never post an order');
  assert.ok(!ui.includes('/auth/me'), 'guest storefront must not probe the session');
});

test('buyers can start and track payments; admins moderate and configure providers', () => {
  assert.ok(buyer.includes('/api/store/payment-methods'), 'buyer payment methods are missing');
  assert.ok(buyer.includes('/api/account/orders/${encodeURIComponent(paymentOrderId)}/payments'), 'buyer payment initiation is missing');
  assert.ok(buyer.includes('/api/account/orders/${encodeURIComponent(orderId)}/payment'), 'buyer payment status is missing');
  assert.ok(buyer.includes('payment-status'), 'payment status UI is missing');
  assert.ok(control.includes('/api/admin/reviews'), 'review moderation UI is missing');
  assert.ok(control.includes('/api/admin/payment-providers'), 'provider controls are missing');
  assert.ok(control.includes('/api/admin/payments'), 'payment log is missing');
  assert.ok(commerce.includes("app.post('/api/admin/payment-providers'"), 'provider create endpoint is missing');
  assert.ok(commerce.includes("app.patch('/api/admin/payment-providers/:code'"), 'provider update endpoint is missing');
  assert.ok(commerce.includes("app.delete('/api/admin/payment-providers/:code'"), 'provider disable endpoint is missing');
  assert.ok(commerce.includes("app.get('/api/admin/payments'"), 'admin payment log is missing');
});
