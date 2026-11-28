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
test('stage64 live: warehouse transfer moves stock only on receive', { skip: !ready }, async () => {
  const c = client();
  assert.equal((await c.call('/auth/login', { method: 'POST', body: { username: adminUser, password: adminPassword } })).status, 200);
  const stamp = Date.now().toString().slice(-6);
  const supplier = await c.call('/api/db/organizations', { method: 'POST', body: { name: 'مورد ٦٤ ' + stamp, type: 'supplier' } });
  const whA = await c.call('/api/db/warehouses', { method: 'POST', body: { code: 'WHA64-' + stamp, name: 'مصدر ٦٤ ' + stamp } });
  const whB = await c.call('/api/db/warehouses', { method: 'POST', body: { code: 'WHB64-' + stamp, name: 'وجهة ٦٤ ' + stamp } });
  const product = await c.call('/api/db/products', { method: 'POST', body: { sku: 'LIVE-64-' + stamp, name: 'منتج تحويلات', unit: 'box', price: 40, units: [{ unit_code: 'box', unit_label: 'علبة', conversion_to_base: 1, is_base_unit: true, allow_purchase: true, allow_sale: true }] } });
  const productId = product.json.item.id;
  const po = await c.call('/api/db/purchase-orders', { method: 'POST', body: { supplierId: supplier.json.item.id, warehouseId: whA.json.item.id, lines: [{ productId, enteredQuantity: 12, unitCost: 25 }] } });
  await c.call('/api/db/purchase-orders/' + po.json.order.id + '/approve', { method: 'POST', body: {} });
  const recv = await c.call('/api/db/purchase-orders/' + po.json.order.id + '/receive', { method: 'POST', body: { lines: [{ orderLineId: po.json.lines[0].id, productId, batchNo: 'B64-' + stamp, quantity: 12, expiryDate: '2028-03-01' }] } });
  assert.equal(recv.status, 200);
  const qtyAt = async (wh) => { const b = await c.call('/api/db/stock-balances'); const row = b.json.items.find((x) => x.product_id === productId && x.warehouse_id === wh); return row ? Number(row.quantity) : 0; };
  const batchId = (await c.call('/api/db/stock-balances')).json.items.find((x) => x.product_id === productId && x.warehouse_id === whA.json.item.id).batch_id;
  assert.equal(await qtyAt(whA.json.item.id), 12); assert.equal(await qtyAt(whB.json.item.id), 0);

  // over-transfer is rejected at creation
  const tooMuch = await c.call('/api/db/transfers', { method: 'POST', body: { fromWarehouseId: whA.json.item.id, toWarehouseId: whB.json.item.id, lines: [{ batchId, quantity: 99 }] } });
  assert.equal(tooMuch.status, 409);
  const tr = await c.call('/api/db/transfers', { method: 'POST', body: { fromWarehouseId: whA.json.item.id, toWarehouseId: whB.json.item.id, lines: [{ batchId, quantity: 5 }] } });
  assert.equal(tr.status, 201, JSON.stringify(tr.json));
  // receive before approval fails; stock unchanged while draft/approved
  const early = await c.call('/api/db/transfers/' + tr.json.item.id + '/receive', { method: 'POST', body: {} });
  assert.equal(early.status, 409);
  const appr = await c.call('/api/db/transfers/' + tr.json.item.id + '/approve', { method: 'POST', body: {} });
  assert.equal(appr.status, 200);
  assert.equal(await qtyAt(whA.json.item.id), 12);
  const done = await c.call('/api/db/transfers/' + tr.json.item.id + '/receive', { method: 'POST', body: {} });
  assert.equal(done.status, 200, JSON.stringify(done.json));
  assert.equal(done.json.status, 'received');
  assert.equal(await qtyAt(whA.json.item.id), 7);
  assert.equal(await qtyAt(whB.json.item.id), 5);
  const list = await c.call('/api/db/transfers');
  const mine = list.json.items.find((x) => x.id === tr.json.item.id);
  assert.equal(Number(mine.units), 5);
});
