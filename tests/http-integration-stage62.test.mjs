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
test('stage62 live: auto pricing + offers, stock reservation, cancel release, fulfill consumes reservation', { skip: !ready }, async () => {
  const c = client();
  assert.equal((await c.call('/auth/login', { method: 'POST', body: { username: adminUser, password: adminPassword } })).status, 200);
  const stamp = Date.now().toString().slice(-6);
  const supplier = await c.call('/api/db/organizations', { method: 'POST', body: { name: 'مورد ٦٢ ' + stamp, type: 'supplier' } });
  const buyer = await c.call('/api/db/organizations', { method: 'POST', body: { name: 'مشتري ٦٢ ' + stamp, type: 'pharmacy' } });
  const warehouse = await c.call('/api/db/warehouses', { method: 'POST', body: { code: 'WH62-' + stamp, name: 'مستودع ٦٢ ' + stamp } });
  assert.equal(warehouse.status, 201);
  const warehouseId = warehouse.json.item.id;
  const product = await c.call('/api/db/products', { method: 'POST', body: { sku: 'LIVE-62-' + stamp, name: 'منتج تسعير تلقائي', unit: 'box', price: 100, units: [{ unit_code: 'box', unit_label: 'علبة', conversion_to_base: 1, is_base_unit: true, allow_purchase: true, allow_sale: true }] } });
  assert.equal(product.status, 201);
  const productId = product.json.item.id;
  // 10% offer on the product
  const offer = await c.call('/api/db/offers', { method: 'POST', body: { name: 'خصم إطلاق ٦٢', type: 'percentage', value: 10, productId } });
  assert.equal(offer.status, 201);
  // stock 10 via purchase cycle
  const po = await c.call('/api/db/purchase-orders', { method: 'POST', body: { supplierId: supplier.json.item.id, warehouseId, lines: [{ productId, enteredQuantity: 10, unitCost: 80 }] } });
  assert.equal(po.status, 201);
  await c.call('/api/db/purchase-orders/' + po.json.order.id + '/approve', { method: 'POST', body: {} });
  const recv = await c.call('/api/db/purchase-orders/' + po.json.order.id + '/receive', { method: 'POST', body: { lines: [{ orderLineId: po.json.lines[0].id, productId, batchNo: 'B62-' + stamp, quantity: 10, expiryDate: '2028-06-01' }] } });
  assert.equal(recv.status, 200);

  // sales order WITHOUT unit price -> server resolves 100, offer takes 10% off
  const so = await c.call('/api/db/sales-orders', { method: 'POST', body: { buyerId: buyer.json.item.id, warehouseId, lines: [{ productId, enteredQuantity: 4 }] } });
  assert.equal(so.status, 201, JSON.stringify(so.json));
  assert.equal(Number(so.json.lines[0].unit_price), 100);
  assert.equal(Number(so.json.lines[0].discount), 40);
  assert.match(String(so.json.lines[0].price_note), /offer/);
  const list = await c.call('/api/db/sales-orders');
  const listed = list.json.items.find((x) => x.id === so.json.order.id);
  assert.equal(Number(listed.total), 360);

  // confirm reserves 4
  const conf = await c.call('/api/db/sales-orders/' + so.json.order.id + '/confirm', { method: 'POST', body: {} });
  assert.equal(conf.status, 200, JSON.stringify(conf.json));
  assert.equal(Number(conf.json.order.reservedUnits), 4);
  let balances = await c.call('/api/db/stock-balances?warehouseId=' + warehouseId);
  let bal = balances.json.items.find((x) => x.product_id === productId);
  assert.equal(Number(bal.quantity), 10); assert.equal(Number(bal.reserved), 4);

  // second order for 7 cannot confirm (only 6 free)
  const so2 = await c.call('/api/db/sales-orders', { method: 'POST', body: { buyerId: buyer.json.item.id, warehouseId, lines: [{ productId, enteredQuantity: 7 }] } });
  assert.equal(so2.status, 201);
  const conf2 = await c.call('/api/db/sales-orders/' + so2.json.order.id + '/confirm', { method: 'POST', body: {} });
  assert.equal(conf2.status, 409);
  assert.equal(conf2.json.error, 'INSUFFICIENT_STOCK_FOR_RESERVATION');

  // cancel the first order releases the reservation, then so2 (7) still cannot fit in 10? it can: 10 free
  const cancel = await c.call('/api/db/sales-orders/' + so.json.order.id + '/cancel', { method: 'POST', body: {} });
  assert.equal(cancel.status, 200);
  balances = await c.call('/api/db/stock-balances?warehouseId=' + warehouseId);
  bal = balances.json.items.find((x) => x.product_id === productId);
  assert.equal(Number(bal.reserved), 0);

  // confirm + fulfill so2: consumes reservation, stock 10 -> 3
  const conf3 = await c.call('/api/db/sales-orders/' + so2.json.order.id + '/confirm', { method: 'POST', body: {} });
  assert.equal(conf3.status, 200);
  const ful = await c.call('/api/db/sales-orders/' + so2.json.order.id + '/fulfill', { method: 'POST', body: {} });
  assert.equal(ful.status, 200, JSON.stringify(ful.json));
  assert.equal(ful.json.status, 'shipped');
  balances = await c.call('/api/db/stock-balances?warehouseId=' + warehouseId);
  bal = balances.json.items.find((x) => x.product_id === productId);
  assert.equal(Number(bal.quantity), 3); assert.equal(Number(bal.reserved), 0);
});
