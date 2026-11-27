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
test('stage65 live: buyer store catalog with own price, server order, staff confirmation', { skip: !ready }, async () => {
  const admin = client();
  assert.equal((await admin.call('/auth/login', { method: 'POST', body: { username: adminUser, password: adminPassword } })).status, 200);
  const stamp = Date.now().toString().slice(-6);
  const supplier = await admin.call('/api/db/organizations', { method: 'POST', body: { name: 'مورد ٦٥ ' + stamp, type: 'supplier' } });
  const buyerOrg = await admin.call('/api/db/organizations', { method: 'POST', body: { name: 'صيدلية المتجر ' + stamp, type: 'pharmacy' } });
  const warehouse = await admin.call('/api/db/warehouses', { method: 'POST', body: { code: 'WH65-' + stamp, name: 'مستودع ٦٥ ' + stamp } });
  const warehouseId = warehouse.json.item.id;
  const product = await admin.call('/api/db/products', { method: 'POST', body: { sku: 'LIVE-65-' + stamp, name: 'منتج متجر', unit: 'box', price: 100, units: [{ unit_code: 'box', unit_label: 'علبة', conversion_to_base: 1, is_base_unit: true, allow_purchase: true, allow_sale: true }] } });
  const productId = product.json.item.id;
  // the buyer's own price: 77 instead of base 100
  const orgPrice = await admin.call('/api/db/prices', { method: 'POST', body: { productId, organizationId: buyerOrg.json.item.id, price: 77 } });
  assert.equal(orgPrice.status, 201);
  const po = await admin.call('/api/db/purchase-orders', { method: 'POST', body: { supplierId: supplier.json.item.id, warehouseId, lines: [{ productId, enteredQuantity: 10, unitCost: 40 }] } });
  await admin.call('/api/db/purchase-orders/' + po.json.order.id + '/approve', { method: 'POST', body: {} });
  const recv = await admin.call('/api/db/purchase-orders/' + po.json.order.id + '/receive', { method: 'POST', body: { lines: [{ orderLineId: po.json.lines[0].id, productId, batchNo: 'B65-' + stamp, quantity: 10, expiryDate: '2028-05-01' }] } });
  assert.equal(recv.status, 200);
  // buyer user + link
  const buyerUser = await admin.call('/api/db/users', { method: 'POST', body: { username: 'buyer' + stamp, full_name: 'مشتري المتجر', role: 'buyer', password: 'Buyer!Pass2026' } });
  assert.equal(buyerUser.status, 201, JSON.stringify(buyerUser.json));
  const link = await admin.call('/api/db/users/' + buyerUser.json.user.id + '/organization', { method: 'POST', body: { organizationId: buyerOrg.json.item.id } });
  assert.equal(link.status, 200);

  const buyer = client();
  assert.equal((await buyer.call('/auth/login', { method: 'POST', body: { username: 'buyer' + stamp, password: 'Buyer!Pass2026' } })).status, 200);
  const catalog = await buyer.call('/api/db/store/catalog');
  assert.equal(catalog.status, 200, JSON.stringify(catalog.json));
  assert.equal(catalog.json.organizationId, buyerOrg.json.item.id);
  const entry = catalog.json.items.find((x) => x.id === productId);
  assert.equal(Number(entry.price), 77);
  assert.equal(entry.price_source, 'org_price');
  assert.equal(Number(entry.available), 10);
  const order = await buyer.call('/api/db/store/orders', { method: 'POST', body: { warehouseId, lines: [{ productId, enteredQuantity: 3 }] } });
  assert.equal(order.status, 201, JSON.stringify(order.json));
  assert.equal(Number(order.json.lines[0].unit_price), 77);
  const mine = await buyer.call('/api/db/store/orders');
  const listed = mine.json.items.find((x) => x.id === order.json.order.id);
  assert.equal(Number(listed.total), 231);
  assert.equal(listed.status, 'submitted');
  // staff confirms -> reservation applies to the store order too
  const conf = await admin.call('/api/db/sales-orders/' + order.json.order.id + '/confirm', { method: 'POST', body: {} });
  assert.equal(conf.status, 200);
  assert.equal(Number(conf.json.order.reservedUnits), 3);
});
