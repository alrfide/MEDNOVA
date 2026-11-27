import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const ui = readFileSync(new URL('apps/web/src/features/PublicStorefront.tsx', root), 'utf8');
const css = readFileSync(new URL('apps/web/src/features/publicStorefront.css', root), 'utf8');

test('storefront exposes a published-channel switcher that drives all reads', () => {
  assert.ok(ui.includes("localStorage.getItem('mednova_store_channel')"), 'channel choice is not persisted');
  assert.ok(ui.includes('className="ps-channel"'), 'channel switcher is missing');
  assert.ok(ui.includes('channels.map((item: AnyRecord) =>'), 'published channels are not offered');
  assert.ok(ui.includes('setChannelCode(next);'), 'switcher does not update the active channel');
  assert.ok(ui.includes('bootstrap?channel=${encodeURIComponent(channelCode)}'), 'bootstrap ignores the active channel');
  assert.ok(ui.includes('pages/${encodeURIComponent(slug)}?channel=${encodeURIComponent(bootstrapChannelCode)}'), 'page reads ignore the active channel');
  assert.ok(ui.includes('filters: serializeFilters(query.filters), channel: channelCode'), 'catalog ignores the active channel');
  assert.ok(ui.includes('products/${encodeURIComponent(detailId)}?channel=${encodeURIComponent(channelCode)}'), 'detail ignores the active channel');
  assert.ok(ui.includes('source.channel || channelCode'), 'content blocks ignore the active channel');
  assert.ok(css.includes('.ps-channel {'), 'channel switcher styling is missing');
});

test('storefront wishlist is client-only and never becomes an order by itself', () => {
  assert.ok(ui.includes("from '../cart/favorites.mjs'"), 'wishlist module is not wired in');
  assert.ok(ui.includes('signedIn ? loadBuyerCart() : loadGuestCart()'), 'signed-in storefront cart is not kept in the buyer cart');
  assert.ok(ui.includes('if (signedIn) saveBuyerCart(cart); else saveGuestCart(cart);'), 'signed-in cart is not persisted to the buyer cart');
  assert.ok(ui.includes('aria-pressed={favorite}'), 'favourite toggle state is not exposed');
  assert.ok(ui.includes('role="dialog" aria-modal="true" aria-label={locale === \'en\' ? \'Favourites\''), 'favourites drawer is missing');
  assert.ok(ui.includes('Add all to cart'), 'bulk add to cart is missing');
  assert.ok(!ui.includes("/api/store/orders'"), 'public storefront must not post orders');
});

test('favourites persist locally, dedupe and stay bounded', async () => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => store.set(key, value),
    removeItem: (key) => store.delete(key),
  };
  const mod = await import(new URL('apps/web/src/cart/favorites.mjs', root).href);
  const one = { productId: 'p-1', sku: 'SK-1', name: 'First', price: 10, image: '' };
  const two = { productId: 'p-2', sku: 'SK-2', name: 'Second', price: 20, image: '' };

  assert.deepEqual(mod.loadFavorites(), []);
  assert.equal(mod.toggleFavorite([], one).length, 1);
  const both = mod.toggleFavorite(mod.toggleFavorite([], one), two);
  assert.equal(both.length, 2);
  assert.equal(mod.isFavorite(both, 'p-1'), true);
  const removed = mod.toggleFavorite(both, one);
  assert.deepEqual(removed.map((item) => item.productId), ['p-2']);
  assert.deepEqual(mod.loadFavorites().map((item) => item.productId), ['p-2']);
  const capped = mod.saveFavorites(Array.from({ length: 150 }, (_, i) => ({ ...one, productId: `p-${i}` })));
  assert.equal(capped.length, 100);
  assert.equal(mod.loadFavorites().length, 100);
});

test('storefront adds a persisted language switch and channel-aware price refresh', () => {
  assert.ok(ui.includes("localStorage.getItem('mednova_store_locale')"), 'language choice is not persisted');
  assert.ok(ui.includes("localStorage.setItem('mednova_store_locale', next)"), 'language switch does not save');
  assert.ok(ui.includes('className="ps-lang"'), 'language switch is missing');
  assert.ok(ui.includes('const locale = localeOverride || channelLocale;'), 'visitor language does not override channel default');
  assert.ok(ui.includes('const lastChannelRef = useRef(channelCode);'), 'channel change is not detected');
  assert.ok(ui.includes('Prices were refreshed for the selected channel.'), 'channel price refresh notice is missing');
  assert.ok(ui.includes('setCart((current) => current.map((line) => prices.has(String(line.productId))'), 'cart prices are not refreshed');
  assert.ok(css.includes('.ps-lang {'), 'language switch styling is missing');
});

test('recently viewed history is bounded, deduped and client-only', async () => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => store.set(key, value),
    removeItem: (key) => store.delete(key),
  };
  const mod = await import(new URL('apps/web/src/cart/recentlyViewed.mjs', root).href);
  const first = { productId: 'p-1', sku: 'SK-1', name: 'One', price: 12, available: 3 };
  const second = { productId: 'p-2', sku: 'SK-2', name: 'Two', price: 24, available: 1 };

  assert.deepEqual(mod.loadRecentlyViewed(), []);
  const once = mod.rememberViewed([], first);
  const twice = mod.rememberViewed(once, second);
  assert.deepEqual(twice.map((item) => item.productId), ['p-2', 'p-1']);
  const revisited = mod.rememberViewed(twice, first);
  assert.deepEqual(revisited.map((item) => item.productId), ['p-1', 'p-2']);
  assert.equal(revisited.length, 2);
  assert.deepEqual(mod.loadRecentlyViewed().map((item) => item.productId), ['p-1', 'p-2']);
  const capped = mod.saveRecentlyViewed(Array.from({ length: 20 }, (_, i) => ({ ...first, productId: `p-${i}` })));
  assert.equal(capped.length, 12);
  assert.equal(mod.loadRecentlyViewed().length, 12);
  assert.ok(ui.includes('rememberViewed(current, {'), 'product views are not tracked');
  assert.ok(ui.includes('className="ps-block ps-recent"'), 'recently viewed rail is missing');
  assert.ok(ui.includes('className="ps-related"'), 'related products are missing');
  assert.ok(!ui.includes('/api/store/orders'), 'public storefront must never post an order');
});

test('product comparison is bounded, deduped and read-only', async () => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => store.set(key, value),
    removeItem: (key) => store.delete(key),
  };
  const mod = await import(new URL('apps/web/src/cart/compare.mjs', root).href);
  const one = { productId: 'p-1', sku: 'SK-1', name: 'One', price: 10, available: 2 };
  const two = { productId: 'p-2', sku: 'SK-2', name: 'Two', price: 20, available: 4 };

  assert.deepEqual(mod.loadCompare(), []);
  const added = mod.toggleCompare(mod.toggleCompare([], one), two);
  assert.deepEqual(added.map((item) => item.productId), ['p-1', 'p-2']);
  assert.equal(mod.isComparing(added, 'p-1'), true);
  assert.deepEqual(mod.toggleCompare(added, one).map((item) => item.productId), ['p-2']);
  assert.deepEqual(mod.loadCompare().map((item) => item.productId), ['p-2']);
  const capped = mod.toggleCompare(mod.saveCompare(Array.from({ length: 4 }, (_, i) => ({ ...one, productId: `p-${i}` }))), { ...two, productId: 'p-9' });
  assert.equal(capped.length, 4);
  assert.equal(mod.isComparing(capped, 'p-9'), false);
  assert.ok(ui.includes('className="ps-compare-bar"'), 'compare bar is missing');
  assert.ok(ui.includes('className="ps-compare-table"'), 'compare table is missing');
  assert.ok(ui.includes('aria-pressed={comparing}'), 'compare toggle state is not exposed');
  assert.ok(css.includes('.ps-compare-table {'), 'compare table styling is missing');
  assert.ok(!ui.includes('/api/store/orders'), 'comparison must never post an order');
});
