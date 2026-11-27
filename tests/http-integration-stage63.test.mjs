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
test('stage63 live: returns lifecycle restocks only restock lines', { skip: !ready }, async () => {
  const c = client();
  assert.equal((await c.call('/auth/login', { method: 'POST', body: { username: adminUser, password: adminPassword } })).status, 200);
  const stamp = Date.now().toString().slice(-6);
  const supplier = await c.call('/api/db/organizations', { method: 'POST', body: { name: 'مورد ٦٣ ' + stamp, type: 'supplier' } });
  const buyer = await c.call('/api/db/organizations', { method: 'POST', body: { name: 'مشتري ٦٣ ' + stamp, type: 'pharmacy' } });
  const warehouse = await c.call('/api/db/warehouses', { method: 'POST', body: { code: 'WH63-' + stamp, name: 'مستودع ٦٣ ' + stamp } });
  const warehouseId = warehouse.json.item.id;
  const product = await c.call('/api/db/products', { method: 'POST', body: { sku: 'LIVE-63-' + stamp, name: 'منتج مرتجعات', unit: 'box', price: 50, units: [{ unit_code: 'box', unit_label: 'علبة', conversion_to_base: 1, is_base_unit: true, allow_purchase: true, allow_sale: true }] } });
  const productId = product.json.item.id;
  const po = await c.call('/api/db/purchase-orders', { method: 'POST', body: { supplierId: supplier.json.item.id, warehouseId, lines: [{ productId, enteredQuantity: 10, unitCost: 30 }] } });
  await c.call('/api/db/purchase-orders/' + po.json.order.id + '/approve', { method: 'POST', body: {} });
  const recv = await c.call('/api/db/purchase-orders/' + po.json.order.id + '/receive', { method: 'POST', body: { lines: [{ orderLineId: po.json.lines[0].id, productId, batchNo: 'B63-' + stamp, quantity: 10, expiryDate: '2028-01-01' }] } });
  assert.equal(recv.status, 200);
  const so = await c.call('/api/db/sales-orders', { method: 'POST', body: { buyerId: buyer.json.item.id, warehouseId, lines: [{ productId, enteredQuantity: 6, unitPrice: 50 }] } });
  assert.equal(so.status, 201);
  await c.call('/api/db/sales-orders/' + so.json.order.id + '/confirm', { method: 'POST', body: {} });
  const ful = await c.call('/api/db/sales-orders/' + so.json.order.id + '/fulfill', { method: 'POST', body: {} });
  assert.equal(ful.status, 200);
  const batchId = ful.json.allocations[0].batchId;
  const inv = await c.call('/api/db/invoices', { method: 'POST', body: { organizationId: buyer.json.item.id, orderId: so.json.order.id, type: 'sales' } });
  assert.equal(inv.status, 201);
  assert.equal(Number(inv.json.item.total), 300);

  const stockOf = async () => { const b = await c.call('/api/db/stock-balances'); const row = b.json.items.find((x) => x.product_id === productId && x.warehouse_id === warehouseId); return row ? Number(row.quantity) : 0; };
  assert.equal(await stockOf(), 4);

  // return 2 restock + 1 discard against the invoice
  const ret = await c.call('/api/db/returns', { method: 'POST', body: { invoiceId: inv.json.item.id, warehouseId, lines: [{ batchId, quantity: 2, disposition: 'restock' }, { batchId, quantity: 1, disposition: 'discard' }] } });
  assert.equal(ret.status, 201, JSON.stringify(ret.json));
  assert.equal(ret.json.item.status, 'requested');
  // receive before approval must fail
  const early = await c.call('/api/db/returns/' + ret.json.item.id + '/receive', { method: 'POST', body: {} });
  assert.equal(early.status, 409);
  const appr = await c.call('/api/db/returns/' + ret.json.item.id + '/approve', { method: 'POST', body: {} });
  assert.equal(appr.status, 200);
  const received = await c.call('/api/db/returns/' + ret.json.item.id + '/receive', { method: 'POST', body: {} });
  assert.equal(received.status, 200, JSON.stringify(received.json));
  assert.equal(received.json.status, 'received');
  // only the 2 restock units come back: 4 + 2 = 6
  assert.equal(await stockOf(), 6);
  const list = await c.call('/api/db/returns');
  const mine = list.json.items.find((x) => x.id === ret.json.item.id);
  assert.equal(mine.status, 'received'); assert.equal(Number(mine.units), 3);
});
