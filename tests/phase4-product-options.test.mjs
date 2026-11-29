import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relative) => readFileSync(path.join(root, relative), 'utf8');

const migrate = read('apps/api/src/db/migrate.ts');
const migration = read('apps/api/migrations/038_store_order_pack_selection.sql');
const storefront = read('apps/api/src/storefrontRoutes.mjs');
const checkout = read('apps/api/src/checkoutRoutes.mjs');
const quotes = read('apps/api/src/quoteRoutes.mjs');
const rootApi = read('apps/api/src/index.ts');
const cart = read('apps/web/src/cart/guestCart.mjs');
const cartTypes = read('apps/web/src/cart/guestCart.d.mts');
const storeUi = read('apps/web/src/features/PublicStorefront.tsx');
const checkoutUi = read('apps/web/src/features/StoreCheckout.tsx');
const orderUi = read('apps/web/src/features/StoreOrder.tsx');
const accountUi = read('apps/web/src/features/StoreAccount.tsx');
const buyerUi = read('apps/web/src/features/BuyerStoreWorkspace.tsx');
const quoteUi = read('apps/web/src/features/QuoteWorkspace.tsx');
const css = read('apps/web/src/features/publicStorefront.css');
const seed = read('db/mednova-seed.sql');

const gate = 'NOT EXISTS (SELECT 1 FROM vw_noncompliant_products nc WHERE nc.product_id=p.id)';

test('Phase 4.2 registers an additive pack-selection migration', () => {
  assert.ok(migrate.includes("version:'038_store_order_pack_selection'"), 'migration 038 is not registered');
  assert.ok(migration.includes('ALTER TABLE public.store_order_lines'), 'store order lines need selection columns');
  assert.ok(migration.includes('ALTER TABLE public.quote_request_lines'), 'quote request lines need selection columns');
  assert.ok(migration.includes('ADD COLUMN IF NOT EXISTS pack_label text'), 'pack label must be snapshotted');
  assert.ok(migration.includes('ADD COLUMN IF NOT EXISTS variant_id uuid'), 'variant identity must be snapshotted');
  assert.ok(migration.includes('ADD COLUMN IF NOT EXISTS unit_id uuid'), 'sales unit identity must be snapshotted');
  assert.ok(!migration.includes('DROP TABLE'), 'migration must not drop tables');
  assert.ok(!migration.includes('ALTER TABLE public.sales_orders'), 'sales orders must stay untouched');
  assert.ok(!migration.includes('CREATE OR REPLACE VIEW'), 'shared stock and compliance views must stay untouched');
  assert.ok(!migration.includes('FORCE ROW LEVEL SECURITY'), 'additive RLS rules must not force row security');
});

test('Phase 4.2 exposes purchasable options only from the published, compliant detail read', () => {
  assert.ok(storefront.includes('const purchaseOptionsFor = async (productId, item)'), 'public option projection is missing');
  assert.ok(storefront.includes('FROM product_variants'), 'active variants are not exposed as options');
  assert.ok(storefront.includes("WHERE product_id=$1 AND active=true AND status='active'"), 'only active variants may be sold');
  assert.ok(storefront.includes('FROM product_units'), 'sale units are not exposed as options');
  assert.ok(storefront.includes('allow_sale=true AND conversion_to_base=1'), 'options must not change unit conversion');
  assert.ok(storefront.includes('upper(field_code)=\'PACK\''), 'pack profile values must be considered');
  assert.ok(storefront.includes('purchaseOptions }'), 'detail response must return purchaseOptions');
  assert.ok(storefront.includes(gate), 'compliance gate is missing');
  assert.ok(storefront.split(gate).length >= 11, 'every public read must keep the same compliance gate');
  assert.ok(!storefront.includes('/auth/me'), 'public product detail must stay anonymous');
});

test('Phase 4.2 validates selections server-side without bypassing pricing or stock', () => {
  assert.ok(checkout.includes('variantId: z.string().uuid().optional()'), 'checkout must accept a variant id');
  assert.ok(checkout.includes('unitId: z.string().uuid().optional()'), 'checkout must accept a unit id');
  assert.ok(checkout.includes('}).strict())') && checkout.includes('}).strict();'), 'unexpected client fields must stay rejected');
  assert.ok(checkout.includes('VARIANT_NOT_AVAILABLE'), 'invalid variants must be rejected');
  assert.ok(checkout.includes('UNIT_NOT_AVAILABLE'), 'invalid units must be rejected');
  assert.ok(checkout.includes('await resolveSalePrice(client, {'), 'shared pricing engine must stay authoritative');
  assert.ok(checkout.includes("['base_price', 'legacy_price'].includes(String(resolved.source))"), 'variant price must not override negotiated tiers');
  assert.ok(checkout.includes('available < quantity'), 'product-level stock check must remain');
  assert.ok(checkout.includes('variant_id,variant_sku,variant_name,unit_id,unit_label,pack_label'), 'order lines must persist the selection');
  assert.ok(checkout.includes('packLabel: line.pack_label || line.unit_label || line.variant_name || null'), 'order reads must return the selection');
  assert.ok(quotes.includes('l.variant_id,l.variant_sku,l.variant_name,l.unit_id,l.unit_label,l.pack_label'), 'quote reads must return the selection');
  assert.ok(quotes.includes('VARIANT_NOT_AVAILABLE'), 'quote variants must be validated');
  assert.ok(quotes.includes('quote:${item.request_no}'), 'quote conversion must preserve the chosen pack in the sales note');
  assert.ok(rootApi.includes('variantId:z.string().uuid().optional(),unitId:z.string().uuid().optional()'), 'buyer store orders must accept option ids');
});

test('Phase 4.2 keeps two presentations of one product as separate cart lines', () => {
  assert.ok(cart.includes('export function cartLineKey(raw)'), 'cart lines need a stable option-aware key');
  assert.ok(cart.includes("[line.productId, line.variantId || '', line.unitId || '', line.packLabel || ''].join('|')"), 'cart identity must include the chosen option');
  assert.ok(cart.includes('mergeCartLines(lines, [nextLine])'), 'add-to-cart must use option-aware merging');
  assert.ok(cart.includes('export function updateCartLineByKey'), 'quantity changes must be option aware');
  assert.ok(cart.includes('export function removeCartLineByKey'), 'removal must be option aware');
  assert.ok(cart.includes('export const GUEST_CART_KEY = \'mednova_guest_cart\''), 'guest cart storage key must remain');
  assert.ok(cartTypes.includes('packLabel?: string;'), 'TypeScript cart lines must preserve pack labels');
  assert.ok(cartTypes.includes('variantId?: string;'), 'TypeScript cart lines must preserve variant ids');
});

test('Phase 4.2 carries the selected pack from the product modal to the order', () => {
  assert.ok(storeUi.includes('const [selectedOptionId, setSelectedOptionId]'), 'product option state is missing');
  assert.ok(storeUi.includes('className="ps-detail-options" role="radiogroup"'), 'buyers must be able to choose a pack');
  assert.ok(storeUi.includes('addToCart(detail, detailQty, selectedOption)'), 'cart line must snapshot the chosen option');
  assert.ok(storeUi.includes('openQuote(detail, selectedOption)'), 'quote request must snapshot the chosen option');
  assert.ok(storeUi.includes("variantId: quoteOption?.variantId || undefined, unitId: quoteOption?.unitId || undefined"), 'quote modal must send option ids');
  assert.ok(storeUi.includes('const lineKey = cartLineKey(line);'), 'cart drawer must use option-aware keys');
  assert.ok(storeUi.includes('changeLineQuantity(lineKey'), 'cart drawer quantity must be option aware');
  assert.ok(storeUi.includes('removeLineByKey(lineKey)'), 'cart drawer removal must be option aware');
  assert.ok(checkoutUi.includes('const checkoutLines = useMemo'), 'checkout must shape option-aware lines');
  assert.ok(checkoutUi.includes('lines: checkoutLines'), 'checkout must send option ids instead of prices');
  assert.ok(checkoutUi.includes('className="ps-co-pack"'), 'checkout summary must identify the pack');
  assert.ok(orderUi.includes('className="ps-co-pack"'), 'order history must identify the pack');
  assert.ok(accountUi.includes('optionId: line.variantId ? `variant:${line.variantId}`'), 'reorder must round-trip the option');
  assert.ok(buyerUi.includes('cartLineKey(line)'), 'buyer workspace must not collapse different packs');
  assert.ok(quoteUi.includes('l.pack_label || l.variant_sku || l.unit_label'), 'quote workspace must show the chosen pack');
  assert.ok(css.includes('.ps-detail-options'), 'option selector needs visible styling');
  assert.ok(!storeUi.includes('/auth/me'), 'public store must never probe the session');
});

test('Phase 4.2 seed snapshot restores migration 038 and its columns', () => {
  assert.ok(seed.includes('038_store_order_pack_selection\t2026-11-30 09:15:00+03\tb53dfcb22161b75fcfd5792f172215c59fca97fb09163259438c652232395978'), 'seed migration row is missing or stale');
  assert.ok(seed.includes('ADD CONSTRAINT quote_request_lines_variant_id_fkey FOREIGN KEY (variant_id) REFERENCES public.product_variants(id) ON DELETE SET NULL'), 'seed quote variant FK is missing');
  assert.ok(seed.includes('ADD CONSTRAINT store_order_lines_variant_id_fkey FOREIGN KEY (variant_id) REFERENCES public.product_variants(id) ON DELETE SET NULL'), 'seed order variant FK is missing');
  assert.ok(seed.includes('ADD CONSTRAINT store_order_lines_unit_id_fkey FOREIGN KEY (unit_id) REFERENCES public.product_units(id) ON DELETE SET NULL'), 'seed order sales unit FK is missing');
  assert.ok(seed.includes('COPY public.quote_request_lines (id, request_id, product_id, quantity, quoted_unit_price, notes, variant_id, variant_sku, variant_name, unit_id, unit_label, pack_label) FROM stdin;'), 'quote line COPY header is stale');
  assert.ok(seed.includes('COPY public.store_order_lines (id, order_id, product_id, sku, name, name_en, image, unit_price, quantity, line_total, created_at, variant_id, variant_sku, variant_name, unit_id, unit_label, pack_label) FROM stdin;'), 'store order line COPY header is stale');
  assert.ok(seed.includes('CREATE INDEX idx_store_order_lines_variant'), 'seed partial variant index is missing');
  assert.ok(!seed.includes('FORCE ROW LEVEL SECURITY'), 'seed must not force tenant RLS');
});
