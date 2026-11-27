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
test('stage59 live: invoice lifecycle, payments and executive reports on PostgreSQL', { skip: !ready }, async () => {
  const c = client();
  assert.equal((await c.call('/auth/login', { method: 'POST', body: { username: adminUser, password: adminPassword } })).status, 200);
  const stamp = Date.now().toString().slice(-6);
  const supplier = await c.call('/api/db/organizations', { method: 'POST', body: { name: 'مورد مالية ' + stamp, type: 'supplier' } });
  const buyer = await c.call('/api/db/organizations', { method: 'POST', body: { name: 'عميل مالية ' + stamp, type: 'pharmacy' } });
  const warehouse = await c.call('/api/db/warehouses', { method: 'POST', body: { code: 'WHF-' + stamp, name: 'مستودع مالية ' + stamp } });
  const product = await c.call('/api/db/products', { method: 'POST', body: { sku: 'LIVE-59-' + stamp, name: 'منتج مالية', unit: 'box', price: 12.5, units: [{ unit_code: 'box', unit_label: 'علبة', conversion_to_base: 1, is_base_unit: true, allow_purchase: true, allow_sale: true }] } });
  const productId = product.json.item.id;
  const po = await c.call('/api/db/purchase-orders', { method: 'POST', body: { supplierId: supplier.json.item.id, warehouseId: warehouse.json.item.id, lines: [{ productId, enteredQuantity: 10, unitCost: 5 }] } });
  const poId = po.json.order.id;
  await c.call('/api/db/purchase-orders/' + poId + '/approve', { method: 'POST', body: {} });
  const poDetail = await c.call('/api/db/purchase-orders/' + poId);
  await c.call('/api/db/purchase-orders/' + poId + '/receive', { method: 'POST', body: { lines: [{ orderLineId: poDetail.json.lines[0].id, productId, batchNo: 'B59-' + stamp, quantity: 10, expiryDate: '2028-06-30' }] } });
  const so = await c.call('/api/db/sales-orders', { method: 'POST', body: { buyerId: buyer.json.item.id, warehouseId: warehouse.json.item.id, lines: [{ productId, enteredQuantity: 4, unitPrice: 12.5 }] } });
  const soId = so.json.order.id;
  await c.call('/api/db/sales-orders/' + soId + '/confirm', { method: 'POST', body: {} });
  await c.call('/api/db/sales-orders/' + soId + '/fulfill', { method: 'POST', body: {} });

  const invoice = await c.call('/api/db/invoices', { method: 'POST', body: { organizationId: buyer.json.item.id, orderId: soId, type: 'sales' } });
  assert.equal(invoice.status, 201);
  assert.equal(Number(invoice.json.item.total), 50);
  assert.equal(invoice.json.item.status, 'unpaid');
  const invoiceId = invoice.json.item.id;
  const dup = await c.call('/api/db/invoices', { method: 'POST', body: { organizationId: buyer.json.item.id, orderId: soId, type: 'sales' } });
  assert.equal(dup.status, 409);

  const pay1 = await c.call('/api/db/invoices/' + invoiceId + '/payments', { method: 'POST', body: { amount: 20, method: 'cash' } });
  assert.equal(pay1.status, 201);
  assert.equal(pay1.json.invoice.status, 'partial');
  assert.equal(Number(pay1.json.invoice.paid), 20);
  const over = await c.call('/api/db/invoices/' + invoiceId + '/payments', { method: 'POST', body: { amount: 40, method: 'cash' } });
  assert.equal(over.status, 400);
  const pay2 = await c.call('/api/db/invoices/' + invoiceId + '/payments', { method: 'POST', body: { amount: 30, method: 'bank' } });
  assert.equal(pay2.status, 201);
  assert.equal(pay2.json.invoice.status, 'paid');

  const list = await c.call('/api/db/invoices');
  assert.ok((list.json.items || []).some((x) => x.id === invoiceId && x.status === 'paid'));

  const dash = await c.call('/api/db/reports/executive-dashboard');
  assert.equal(dash.status, 200);
  assert.equal(dash.json.source, 'postgresql');
  assert.ok(Number(dash.json.summary.sales.total) >= 50);
  assert.ok((dash.json.topProducts || []).some((x) => x.id === productId));
  for (const r of ['trial-balance', 'profit-loss', 'inventory-valuation', 'aging?type=sales', 'cash-flow']) {
    const rep = await c.call('/api/db/reports/' + r);
    assert.equal(rep.status, 200, 'report ' + r);
  }
});
