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
test('stage57 live: product create -> list with price -> patch -> deactivate -> stock balances', { skip: !ready }, async () => {
  const c = client();
  const login = await c.call('/auth/login', { method: 'POST', body: { username: adminUser, password: adminPassword } });
  assert.equal(login.status, 200);
  const sku = 'LIVE-57-' + Date.now().toString().slice(-6);
  const created = await c.call('/api/db/products', { method: 'POST', body: { sku, name: 'منتج اختبار حي', unit: 'box', price: 12.5, units: [{ unit_code: 'box', unit_label: 'علبة', conversion_to_base: 1, is_base_unit: true, allow_purchase: true, allow_sale: true }] } });
  assert.equal(created.status, 201);
  const id = created.json.item.id;
  assert.ok(id);
  const listed = await c.call('/api/db/products?limit=100');
  const found = (listed.json.items || []).find((x) => x.sku === sku);
  assert.ok(found, 'created product appears in server list');
  assert.equal(Number(found.price), 12.5);
  const patched = await c.call('/api/db/products/' + id, { method: 'PATCH', body: { name: 'منتج اختبار حي محدّث' } });
  assert.equal(patched.status, 200);
  assert.equal(patched.json.product.name, 'منتج اختبار حي محدّث');
  const balances = await c.call('/api/db/stock-balances');
  assert.equal(balances.status, 200);
  assert.ok(Array.isArray(balances.json.items));
  const off = await c.call('/api/db/products/' + id, { method: 'PATCH', body: { active: false } });
  assert.equal(off.status, 200);
  const after = await c.call('/api/db/products?limit=100');
  assert.ok(!(after.json.items || []).some((x) => x.sku === sku), 'deactivated product leaves the active list');
});
