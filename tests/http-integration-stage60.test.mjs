import test from 'node:test';
import assert from 'node:assert/strict';
const base = process.env.MEDNOVA_LIVE_API;
const adminUser = process.env.MEDNOVA_ADMIN_USER;
const adminPassword = process.env.MEDNOVA_ADMIN_PASSWORD;
const ready = Boolean(base && adminUser && adminPassword);
function client() {
  const jar = new Map(); let csrf = '';
  return {
    async call(path, { method = 'GET', body } = {}) {
      const cookie = [...jar.entries()].map(([k, v]) => k + '=' + v).join('; ');
      const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}), ...(csrf && method !== 'GET' ? { 'X-CSRF-Token': csrf } : {}) }, body: body ? JSON.stringify(body) : undefined });
      const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
      for (const c of setCookies) { const pair = c.split(';')[0]; const name = pair.split('=')[0]; const value = pair.split('=').slice(1).join('='); jar.set(name, value); if (name === 'mednova_csrf') csrf = decodeURIComponent(value); }
      const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch {}
      return { status: res.status, json };
    }
  };
}
test('stage60 live: organizations update, server pricing and offers', { skip: !ready }, async () => {
  const c = client();
  assert.equal((await c.call('/auth/login', { method: 'POST', body: { username: adminUser, password: adminPassword } })).status, 200);
  const stamp = Date.now().toString().slice(-6);
  const org = await c.call('/api/db/organizations', { method: 'POST', body: { name: 'منشأة ستين ' + stamp, type: 'pharmacy', phone: '700000000' } });
  assert.equal(org.status, 201);
  const orgId = org.json.item.id;
  const patched = await c.call('/api/db/organizations/' + orgId, { method: 'PATCH', body: { phone: '711111111', credit_limit: 5000 } });
  assert.equal(patched.status, 200);
  assert.equal(patched.json.item.phone, '711111111');
  assert.equal(Number(patched.json.item.credit_limit), 5000);
  const off = await c.call('/api/db/organizations/' + orgId, { method: 'PATCH', body: { active: false } });
  assert.equal(off.status, 200);
  assert.equal(off.json.item.active, false);

  const product = await c.call('/api/db/products', { method: 'POST', body: { sku: 'LIVE-60-' + stamp, name: 'منتج تسعير', unit: 'box', units: [{ unit_code: 'box', unit_label: 'علبة', conversion_to_base: 1, is_base_unit: true, allow_purchase: true, allow_sale: true }] } });
  assert.equal(product.status, 201);
  const productId = product.json.item.id;
  const price = await c.call('/api/db/prices', { method: 'POST', body: { productId, tier: 'جملة', price: 20 } });
  assert.equal(price.status, 201);
  const prices = await c.call('/api/db/prices?productId=' + productId);
  assert.ok((prices.json.items || []).some((x) => Number(x.price) === 20));
  const catalog = await c.call('/api/db/products?limit=100');
  const inCatalog = (catalog.json.items || []).find((x) => x.id === productId);
  assert.equal(Number(inCatalog.price), 20);

  const offer = await c.call('/api/db/offers', { method: 'POST', body: { name: 'عرض حي ' + stamp, type: 'percentage', value: 10, productId } });
  assert.equal(offer.status, 201);
  const offerId = offer.json.item.id;
  const bad = await c.call('/api/db/offers', { method: 'POST', body: { name: 'عرض مرفوض', type: 'percentage', value: 150 } });
  assert.equal(bad.status, 400);
  const offers = await c.call('/api/db/offers');
  assert.ok((offers.json.items || []).some((x) => x.id === offerId && x.product_name === 'منتج تسعير'));
  const offOffer = await c.call('/api/db/offers/' + offerId, { method: 'PATCH', body: { active: false } });
  assert.equal(offOffer.status, 200);
  assert.equal(offOffer.json.item.active, false);
});
