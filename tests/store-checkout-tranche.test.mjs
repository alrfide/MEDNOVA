import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { registerCheckoutRoutes } from '../apps/api/src/checkoutRoutes.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relative) => readFileSync(path.join(root, relative), 'utf8');

const migrate = read('apps/api/src/db/migrate.ts');
const sql = read('apps/api/migrations/034_store_checkout_and_orders.sql');
const routes = read('apps/api/src/checkoutRoutes.mjs');
const index = read('apps/api/src/index.ts');
const client = read('apps/web/src/api/client.mjs');
const storefront = read('apps/web/src/features/PublicStorefront.tsx');
const checkout = read('apps/web/src/features/StoreCheckout.tsx');
const order = read('apps/web/src/features/StoreOrder.tsx');
const account = read('apps/web/src/features/StoreAccount.tsx');
const admin = read('apps/web/src/features/StoreOrdersWorkspace.tsx');
const main = read('apps/web/src/main.tsx');

test('migration 034 adds the complete store-order schema without touching sales orders', () => {
  assert.ok(migrate.includes("version:'034_store_checkout_and_orders'"), 'migration 034 is not registered');
  assert.ok(sql.includes('CREATE TABLE IF NOT EXISTS store_delivery_zones'), 'delivery zones are missing');
  assert.ok(sql.includes('CREATE TABLE IF NOT EXISTS store_orders'), 'store orders are missing');
  assert.ok(sql.includes('CREATE TABLE IF NOT EXISTS store_order_lines'), 'store order lines are missing');
  assert.ok(sql.includes('CREATE TABLE IF NOT EXISTS store_order_events'), 'order timeline is missing');
  assert.ok(sql.includes('CREATE TABLE IF NOT EXISTS store_coupons'), 'coupons are missing');
  assert.ok(sql.includes('CREATE TABLE IF NOT EXISTS store_addresses'), 'saved addresses are missing');
  assert.ok(sql.includes('uq_store_addresses_default'), 'one default address per buyer must be enforced');
  assert.ok(sql.includes('tracking_token text NOT NULL UNIQUE'), 'every order needs a unique tracking token');
  assert.ok(sql.includes('sales_order_id uuid REFERENCES sales_orders(id)'), 'store orders must link to the sales workflow');
  assert.ok(sql.includes("('WELCOME10', 'percent'") && sql.includes("('SAVE5000', 'fixed'"), 'starter coupons are missing');
  assert.ok(sql.includes('bank_transfer_enabled') && sql.includes('cod_enabled'), 'payment toggles are missing');
  assert.ok(!/ALTER TABLE sales_orders|DROP TABLE/.test(sql), 'the quote-to-delivery schema must remain untouched');
});

test('checkout API registers public, buyer and admin surfaces', () => {
  const registered = new Map();
  const app = {
    get: (path, ...handlers) => registered.set(`GET ${path}`, handlers),
    post: (path, ...handlers) => registered.set(`POST ${path}`, handlers),
    delete: (path, ...handlers) => registered.set(`DELETE ${path}`, handlers),
  };
  registerCheckoutRoutes({
    app,
    query: async () => ({rows: []}),
    withTransaction: async (fn) => fn({query: async () => ({rows: []})}),
    auth: () => () => {},
    allow: () => () => {},
    optionalAuth: () => () => {},
  });
  for (const endpoint of [
    'GET /api/store/checkout/options',
    'POST /api/store/checkout/quote',
    'POST /api/store/checkout',
    'POST /api/store/orders/lookup',
    'GET /api/store/orders/:orderNo',
    'POST /api/store/orders/:orderNo/cancel',
    'GET /api/store/my-orders',
    'GET /api/store/addresses',
    'POST /api/store/addresses',
    'POST /api/store/addresses/:id/default',
    'DELETE /api/store/addresses/:id',
    'GET /api/admin/store-orders',
    'GET /api/admin/store-orders/:id',
    'POST /api/admin/store-orders/:id/status',
    'POST /api/admin/store-orders/:id/convert',
  ]) assert.ok(registered.has(endpoint), `missing endpoint ${endpoint}`);
  assert.ok(index.includes('registerCheckoutRoutes({app,query,withTransaction,auth,allow,optionalAuth})'), 'checkout routes are not wired');
  assert.ok(index.includes('async function optionalAuth('), 'optionalAuth must enable buyer pricing without forcing login');
  assert.ok(index.includes("req.path==='/api/store/checkout'"), 'public checkout POSTs must bypass CSRF');
});

test('prices, stock, delivery, coupons and payment flags are all decided server-side', () => {
  assert.ok(routes.includes('productId: z.string().uuid()') && routes.includes('quantity: z.number().int().positive().max(9999)'), 'quote lines must only carry ids and quantities');
  assert.ok(routes.includes('}).strict();'), 'extra client-controlled fields must be rejected');
  assert.ok(routes.includes('await resolveSalePrice(client, {'), 'server pricing engine must be used');
  assert.ok(routes.includes('await bestOfferDiscount(client, {'), 'server offers must be used');
  assert.ok(routes.includes('await assertProductsCompliant(client, priced.map'), 'compliance must be rechecked at order time');
  assert.ok(routes.includes('available < quantity') && routes.includes('INSUFFICIENT_STOCK'), 'stock must be rechecked server-side');
  assert.ok(routes.includes('findCoupon(client, couponCode, subtotal, { lock: forOrder })'), 'coupons must be locked and validated on placement');
  assert.ok(routes.includes('subtotal < Number(row.min_subtotal || 0)') && routes.includes('COUPON_MIN_SUBTOTAL'), 'coupon minimums must be enforced');
  assert.ok(routes.includes('used_count=used_count+1'), 'coupon usage must be counted');
  assert.ok(routes.includes('zone.free_over !== null && subtotal >= Number(zone.free_over) ? 0 : Number(zone.fee || 0)'), 'free-delivery thresholds must be server-side');
  assert.ok(routes.includes("flags.cod_enabled === false") && routes.includes("flags.bank_transfer_enabled === false"), 'disabled payment methods must be rejected');
  assert.ok(routes.includes("'awaiting_payment'"), 'bank transfers must stay awaiting payment');
  assert.ok(routes.includes('Idempotency-Key') && routes.includes('IDEMPOTENCY_KEY_REUSED'), 'order placement must be idempotent');
  assert.ok(client.includes('extraHeaders'), 'the web API client must forward the idempotency header');
  assert.ok(checkout.includes("apiRequest('/api/store/checkout/quote'") && checkout.includes("apiRequest('/api/store/checkout', {"), 'checkout must quote then place using server totals');
  assert.ok(checkout.includes("'Idempotency-Key': idemRef.current"), 'checkout must send a stable idempotency key');
});

test('guest tracking uses order number plus phone or the private tracking token', () => {
  assert.ok(routes.includes('normalizePhone(order.customer_phone) !== phone') && routes.includes('ORDER_NOT_FOUND'), 'guest lookup must verify phone');
  assert.ok(routes.includes('token && token === order.tracking_token'), 'tracking token must grant private access');
  assert.ok(routes.includes("req.user && ['admin', 'sales'].includes(req.user.role)"), 'staff may inspect orders');
  assert.ok(routes.includes('includeToken: Boolean(token)'), 'tracking tokens must not leak to anonymous readers');
  assert.ok(account.includes('/api/store/orders/lookup') && account.includes('result.trackingToken'), 'guest tracking flow is missing');
  assert.ok(order.includes('?token=${encodeURIComponent(token)}'), 'order pages must carry the private token');
  assert.ok(storefront.includes("parts[1] === 'order' && parts[2]") && storefront.includes("params.get('token')"), 'order deep links need their own route');
});

test('admin queue advances status, marks COD paid and converts into the sales workflow', () => {
  assert.ok(routes.includes("const transitions = {"), 'status transitions must be explicit');
  assert.ok(routes.includes("'delivered' && order.payment_method === 'cash_on_delivery'") && routes.includes("paymentStatus = 'paid'"), 'COD must be marked paid on delivery');
  assert.ok(routes.includes("'store_order_status_changed'"), 'status changes must be audited');
  assert.ok(routes.includes("await insertOrderLines(client, {") && routes.includes("kind: 'sale'"), 'conversion must reuse the sales order line service');
  assert.ok(routes.includes('ORDER_ALREADY_CONVERTED') && routes.includes('UPDATE store_orders SET sales_order_id=$2'), 'conversion must be single-use and linked back');
  assert.ok(routes.includes("'store_order_converted'"), 'conversion must be audited');
  assert.ok(admin.includes('/api/admin/store-orders') && admin.includes('/status') && admin.includes('/convert'), 'admin workspace is missing queue actions');
  assert.ok(main.includes("page==='طلبات المتجر'&&<StoreOrdersWorkspace"), 'admin navigation must expose the store orders page');
});

test('checkout, order and account are standalone storefront pages', () => {
  assert.ok(storefront.includes("kind: 'root' | 'page' | 'preview' | 'section' | 'checkout' | 'order' | 'account'"), 'route kinds are incomplete');
  assert.ok(storefront.includes("parts[1] === 'checkout'") && storefront.includes("parts[1] === 'account'"), 'standalone URLs must be parsed');
  assert.ok(storefront.includes("window.history.pushState({}, '', '/store/checkout')"), 'cart must navigate to the checkout page');
  assert.ok(storefront.includes("window.history.pushState({}, '', '/store/account')"), 'account must have its own URL');
  assert.ok(storefront.includes('onPlaced={finishOrder}') && storefront.includes('<StoreCheckout'), 'checkout page must be rendered');
  assert.ok(storefront.includes('<StoreOrder') && storefront.includes('<StoreAccount'), 'order and account pages must be rendered');
  assert.ok(account.includes('/api/store/my-orders') && account.includes('/api/store/addresses'), 'buyer order history and saved addresses must be wired');
  assert.ok(!/dangerouslySetInnerHTML/.test(checkout + order + account), 'raw HTML must never be rendered');
});
