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
const inDays = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
test('stage67 live: recall impact + FEFO exclusion, quarantine, release, write-off, expiry tiers', { skip: !ready }, async () => {
  const c = client();
  assert.equal((await c.call('/auth/login', { method: 'POST', body: { username: adminUser, password: adminPassword } })).status, 200);
  const stamp = Date.now().toString().slice(-6);
  const supplier = await c.call('/api/db/organizations', { method: 'POST', body: { name: 'مورد ٦٧ ' + stamp, type: 'supplier' } });
  const buyer = await c.call('/api/db/organizations', { method: 'POST', body: { name: 'مشتري ٦٧ ' + stamp, type: 'pharmacy' } });
  const warehouse = await c.call('/api/db/warehouses', { method: 'POST', body: { code: 'WH67-' + stamp, name: 'مستودع ٦٧ ' + stamp } });
  const warehouseId = warehouse.json.item.id;
  const product = await c.call('/api/db/products', { method: 'POST', body: { sku: 'LIVE-67-' + stamp, name: 'منتج سلامة', unit: 'box', price: 60, units: [{ unit_code: 'box', unit_label: 'علبة', conversion_to_base: 1, is_base_unit: true, allow_purchase: true, allow_sale: true }] } });
  const productId = product.json.item.id;
  async function receive(qty, batchNo, expiry) {
    const po = await c.call('/api/db/purchase-orders', { method: 'POST', body: { supplierId: supplier.json.item.id, warehouseId, lines: [{ productId, enteredQuantity: qty, unitCost: 30 }] } });
    await c.call('/api/db/purchase-orders/' + po.json.order.id + '/approve', { method: 'POST', body: {} });
    const r = await c.call('/api/db/purchase-orders/' + po.json.order.id + '/receive', { method: 'POST', body: { lines: [{ orderLineId: po.json.lines[0].id, productId, batchNo, quantity: qty, expiryDate: expiry }] } });
    assert.equal(r.status, 200);
  }
  await receive(10, 'A67-' + stamp, inDays(20));   // near expiry -> FEFO first
  await receive(10, 'B67-' + stamp, inDays(200));  // long expiry
  const batches = await c.call('/api/db/batches');
  const batchA = batches.json.items.find((x) => x.batch_no === 'A67-' + stamp);
  const batchB = batches.json.items.find((x) => x.batch_no === 'B67-' + stamp);
  assert.ok(batchA && batchB);
  assert.equal(batchA.status, 'active');

  // expiry tiers: A within 30 days
  const alerts = await c.call('/api/db/expiry-alerts');
  assert.ok(alerts.json.within30.some((x) => x.batch_no === 'A67-' + stamp));
  assert.ok(!alerts.json.within90.some((x) => x.batch_no === 'B67-' + stamp));

  // sell 4 -> FEFO draws from A
  const so = await c.call('/api/db/sales-orders', { method: 'POST', body: { buyerId: buyer.json.item.id, warehouseId, lines: [{ productId, enteredQuantity: 4, unitPrice: 60 }] } });
  await c.call('/api/db/sales-orders/' + so.json.order.id + '/confirm', { method: 'POST', body: {} });
  const ful = await c.call('/api/db/sales-orders/' + so.json.order.id + '/fulfill', { method: 'POST', body: {} });
  assert.equal(ful.status, 200);
  assert.equal(ful.json.allocations[0].batchId, batchA.id);

  // recall A: impact shows the buyer and the 6 remaining units
  const recall = await c.call('/api/db/batches/' + batchA.id + '/recall', { method: 'POST', body: { reason: 'عيب تصنيع مبلغ عنه' } });
  assert.equal(recall.status, 200, JSON.stringify(recall.json));
  assert.equal(recall.json.batch.status, 'recalled');
  assert.equal(recall.json.impact.unitsShipped, 4);
  assert.equal(recall.json.impact.unitsRemaining, 6);
  assert.equal(recall.json.impact.buyersAffected[0].organization_name, buyer.json.item.name);

  // recalled batch excluded: a 7-unit order can only use B (10) -> confirm ok; 11-unit order fails
  const so2 = await c.call('/api/db/sales-orders', { method: 'POST', body: { buyerId: buyer.json.item.id, warehouseId, lines: [{ productId, enteredQuantity: 7, unitPrice: 60 }] } });
  const conf2 = await c.call('/api/db/sales-orders/' + so2.json.order.id + '/confirm', { method: 'POST', body: {} });
  assert.equal(conf2.status, 200);
  const so3 = await c.call('/api/db/sales-orders', { method: 'POST', body: { buyerId: buyer.json.item.id, warehouseId, lines: [{ productId, enteredQuantity: 4, unitPrice: 60 }] } });
  const conf3 = await c.call('/api/db/sales-orders/' + so3.json.order.id + '/confirm', { method: 'POST', body: {} });
  assert.equal(conf3.status, 409); // only 3 free in B after reserving 7

  // quarantine B -> nothing reservable; release -> reservable again
  const quar = await c.call('/api/db/batches/' + batchB.id + '/quarantine', { method: 'POST', body: { reason: 'اشتباه تخزين' } });
  assert.equal(quar.status, 200);
  const conf3b = await c.call('/api/db/sales-orders/' + so3.json.order.id + '/confirm', { method: 'POST', body: {} });
  assert.equal(conf3b.status, 409);
  const rel = await c.call('/api/db/batches/' + batchB.id + '/release', { method: 'POST', body: {} });
  assert.equal(rel.status, 200);
  const conf3c = await c.call('/api/db/sales-orders/' + so3.json.order.id + '/confirm', { method: 'POST', body: {} });
  assert.equal(conf3c.status, 409); // B has 10, 7 already reserved by so2 -> 3 free, order needs 4
  const cancel2 = await c.call('/api/db/sales-orders/' + so2.json.order.id + '/cancel', { method: 'POST', body: {} });
  assert.equal(cancel2.status, 200);
  const conf3d = await c.call('/api/db/sales-orders/' + so3.json.order.id + '/confirm', { method: 'POST', body: {} });
  assert.equal(conf3d.status, 200);

  // write-off the recalled batch A: its 6 remaining units are removed with an adjustment movement
  const wo = await c.call('/api/db/batches/' + batchA.id + '/write-off', { method: 'POST', body: {} });
  assert.equal(wo.status, 200, JSON.stringify(wo.json));
  assert.equal(Number(wo.json.writtenOffUnits), 6);
  const after = await c.call('/api/db/batches');
  const aNow = after.json.items.find((x) => x.batch_no === 'A67-' + stamp);
  assert.equal(Number(aNow.units), 0);
});
