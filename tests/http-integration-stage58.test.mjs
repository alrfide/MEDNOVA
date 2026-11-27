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
test('stage58 live: full purchase -> stock -> sales cycle on PostgreSQL', { skip: !ready }, async () => {
  const c = client();
  const login = await c.call('/auth/login', { method: 'POST', body: { username: adminUser, password: adminPassword } });
  assert.equal(login.status, 200);
  const stamp = Date.now().toString().slice(-6);
  const supplier = await c.call('/api/db/organizations', { method: 'POST', body: { name: 'مورد حي ' + stamp, type: 'supplier' } });
  assert.equal(supplier.status, 201);
  const buyer = await c.call('/api/db/organizations', { method: 'POST', body: { name: 'صيدلية حي ' + stamp, type: 'pharmacy' } });
  assert.equal(buyer.status, 201);
  const warehouse = await c.call('/api/db/warehouses', { method: 'POST', body: { code: 'WH-' + stamp, name: 'مستودع حي ' + stamp } });
  assert.equal(warehouse.status, 201);
  const product = await c.call('/api/db/products', { method: 'POST', body: { sku: 'LIVE-58-' + stamp, name: 'منتج دورة كاملة', unit: 'box', price: 12.5, units: [{ unit_code: 'box', unit_label: 'علبة', conversion_to_base: 1, is_base_unit: true, allow_purchase: true, allow_sale: true }] } });
  assert.equal(product.status, 201);
  const productId = product.json.item.id;

  const po = await c.call('/api/db/purchase-orders', { method: 'POST', body: { supplierId: supplier.json.item.id, warehouseId: warehouse.json.item.id, lines: [{ productId, enteredQuantity: 10, unitCost: 5 }] } });
  assert.equal(po.status, 201);
  const poId = po.json.order.id;
  assert.equal((await c.call('/api/db/purchase-orders/' + poId + '/approve', { method: 'POST', body: {} })).status, 200);
  const detail = await c.call('/api/db/purchase-orders/' + poId);
  assert.equal(detail.status, 200);
  assert.equal(detail.json.lines.length, 1);
  const receive = await c.call('/api/db/purchase-orders/' + poId + '/receive', { method: 'POST', body: { lines: [{ orderLineId: detail.json.lines[0].id, productId, batchNo: 'B58-' + stamp, quantity: 10, expiryDate: '2028-01-31' }] } });
  assert.equal(receive.status, 200);

  const balances1 = await c.call('/api/db/stock-balances');
  const row1 = (balances1.json.items || []).find((x) => x.product_id === productId && x.warehouse_id === warehouse.json.item.id);
  assert.ok(row1, 'stock balance exists after receive');
  assert.equal(Number(row1.quantity), 10);

  const so = await c.call('/api/db/sales-orders', { method: 'POST', body: { buyerId: buyer.json.item.id, warehouseId: warehouse.json.item.id, lines: [{ productId, enteredQuantity: 4, unitPrice: 12.5 }] } });
  assert.equal(so.status, 201);
  const soId = so.json.order.id;
  assert.equal((await c.call('/api/db/sales-orders/' + soId + '/confirm', { method: 'POST', body: {} })).status, 200);
  assert.equal((await c.call('/api/db/sales-orders/' + soId + '/fulfill', { method: 'POST', body: {} })).status, 200);

  const balances2 = await c.call('/api/db/stock-balances');
  const row2 = (balances2.json.items || []).find((x) => x.product_id === productId && x.warehouse_id === warehouse.json.item.id);
  assert.equal(Number(row2.quantity), 6);

  const poList = await c.call('/api/db/purchase-orders');
  assert.ok((poList.json.items || []).some((x) => x.id === poId && x.status === 'received'));
  const soList = await c.call('/api/db/sales-orders');
  assert.ok((soList.json.items || []).some((x) => x.id === soId && x.status === 'shipped'));
});
