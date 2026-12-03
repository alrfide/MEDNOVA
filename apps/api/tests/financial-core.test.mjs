import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';

// Live end-to-end test for the financial core: chart of accounts, fiscal
// periods, manual journals with reversal, and the full purchase → payment →
// sale → collection → return cycle, asserting the exact double-entry lines
// that the operational workflows post. Requires the API on API_BASE_URL and a
// migrated database in DATABASE_URL.

const BASE = (process.env.API_BASE_URL || 'http://localhost:4100').replace(/\/$/, '');
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });

const parseCookie = (cookie, name) => {
  const part = String(cookie || '').split(';').map(x => x.trim()).find(x => x.startsWith(`${name}=`));
  return part ? decodeURIComponent(part.slice(name.length + 1)) : '';
};
const mergeCookies = (setCookies, previous = '') => {
  const jar = new Map();
  for (const part of String(previous).split(';')) {
    const i = part.indexOf('=');
    if (i > 0) jar.set(part.slice(0, i).trim(), part.slice(i + 1).trim());
  }
  for (const line of setCookies || []) {
    const pair = String(line).split(';')[0];
    const i = pair.indexOf('=');
    if (i < 0) continue;
    const key = pair.slice(0, i).trim();
    const value = pair.slice(i + 1).trim();
    if (!value || /Max-Age=0/i.test(line)) jar.delete(key); else jar.set(key, value);
  }
  return [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
};

async function call(path, { method = 'GET', body, session } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json; charset=utf-8';
  if (session) {
    if (session.cookie) headers.Cookie = session.cookie;
    if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && session.csrf) headers['X-CSRF-Token'] = session.csrf;
  }
  const response = await fetch(`${BASE}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const cookie = mergeCookies(response.headers.getSetCookie?.() || [], session?.cookie || '');
  const text = await response.text();
  let data = text;
  try { data = text ? JSON.parse(text) : {}; } catch { /* ignore */ }
  return { status: response.status, data, cookie, csrf: parseCookie(cookie, 'mednova_csrf') };
}

const expect = (result, status, label) => {
  assert.equal(result.status, status, `${label}: ${result.status} ${JSON.stringify(result.data)}`);
  return result.data;
};

test('financial core posts balanced operational journals and enforces period locks', async () => {
  const suffix = randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase();
  const created = { orders: [], invoices: [], payments: [], returns: [], journals: [], batches: [] };
  const journalFor = async (sourceType, sourceId) => {
    const entry = (await db.query('SELECT * FROM journal_entries WHERE source_type=$1 AND source_id=$2', [sourceType, sourceId])).rows[0];
    if (!entry) return null;
    entry.lines = (await db.query('SELECT account_code,debit,credit FROM journal_lines WHERE entry_id=$1 ORDER BY line_no,id', [entry.id])).rows
      .map(line => ({ accountCode: line.account_code, debit: Number(line.debit), credit: Number(line.credit) }));
    created.journals.push(entry.id);
    return entry;
  };
  const assertLines = (entry, expected, label) => {
    assert.ok(entry, `${label}: journal missing`);
    const actual = entry.lines.map(line => `${line.accountCode}:${line.debit}/${line.credit}`).sort();
    const wanted = expected.map(line => `${line.accountCode}:${line.debit}/${line.credit}`).sort();
    assert.deepEqual(actual, wanted, `${label}: ${JSON.stringify(entry.lines)}`);
  };

  await db.connect();
  let session;
  try {
    const login = await call('/auth/login', { method: 'POST', body: { username: 'admin', password: 'Admin@Mednova2026' } });
    expect(login, 200, 'login');
    session = { cookie: login.cookie, csrf: login.csrf };

    // --- core reads ---------------------------------------------------------
    const overview = expect(await call('/api/db/finance/overview', { session }), 200, 'overview');
    assert.ok('cash' in overview && 'receivables' in overview, 'overview shape');

    const accounts = expect(await call('/api/db/finance/accounts', { session }), 200, 'accounts').items;
    for (const code of ['2100', '4100', '1205', '2200']) assert.ok(accounts.some(a => a.code === code), `account ${code} missing`);

    const years = expect(await call('/api/db/finance/fiscal-years', { session }), 200, 'fiscal years').items;
    assert.ok(years.length > 0 && years[0].periods.length === 12, 'current fiscal year must have 12 periods');

    // --- manual journal: post then reverse ----------------------------------
    const today = new Date().toISOString().slice(0, 10);
    const manual = expect(await call('/api/db/finance/journal-entries', {
      method: 'POST', session,
      body: { date: today, description: `TEST-FIN-${suffix}`, voucherType: 'manual', status: 'posted', lines: [
        { accountCode: '1000', debit: 100, memo: 'اختبار' },
        { accountCode: '4000', credit: 100, memo: 'اختبار' },
      ] },
    }), 201, 'manual journal');
    created.journals.push(manual.item.id);
    assert.equal(manual.item.status, 'posted');

    const reversal = expect(await call(`/api/db/finance/journal-entries/${manual.item.id}/reverse`, {
      method: 'POST', session, body: { reason: 'اختبار آلي' },
    }), 201, 'reverse journal');
    created.journals.push(reversal.item.id);

    const statement = expect(await call(`/api/db/finance/account-statement/1000?from=${today}&to=${today}`, { session }), 200, 'statement');
    assert.equal(statement.items.length >= 2, true, 'statement must show original and reversal');
    // Other same-day journals may also hit account 1000, so assert the
    // original/reversal pair nets to zero instead of assuming the whole
    // statement does.
    const pair = statement.items.filter(item => [manual.item.id, reversal.item.id].includes(item.entry_id));
    assert.equal(pair.length, 2, 'statement must show original and reversal');
    const pairNet = pair.reduce((sum, item) => sum + Number(item.debit) - Number(item.credit), 0);
    assert.equal(Number(pairNet.toFixed(2)), 0, 'reversal must net to zero');

    // --- period lock blocks posting -----------------------------------------
    const period = years.flatMap(year => year.periods).find(p =>
      p.status === 'open' && String(p.starts_on).slice(0, 10) <= today && String(p.ends_on).slice(0, 10) >= today);
    assert.ok(period, 'open period containing today required');
    expect(await call(`/api/db/finance/periods/${period.id}/close`, { method: 'POST', session, body: { mode: 'closed' } }), 200, 'close period');
    try {
      const blocked = await call('/api/db/finance/journal-entries', {
        method: 'POST', session,
        body: { date: today, description: `TEST-LOCKED-${suffix}`, lines: [
          { accountCode: '1000', debit: 1 }, { accountCode: '4000', credit: 1 },
        ] },
      });
      assert.equal(blocked.status, 409, `closed period must block: ${JSON.stringify(blocked.data)}`);
      assert.equal(blocked.data.error, 'ACCOUNTING_PERIOD_CLOSED');
    } finally {
      expect(await call(`/api/db/finance/periods/${period.id}/reopen`, { method: 'POST', session, body: { reason: 'اختبار آلي' } }), 200, 'reopen period');
    }

    // --- purchase cycle -----------------------------------------------------
    const supplier = (await db.query("SELECT id FROM organizations WHERE type='supplier' AND active=true LIMIT 1")).rows[0];
    const warehouse = (await db.query('SELECT id FROM warehouses WHERE active=true LIMIT 1')).rows[0];
    assert.ok(supplier && warehouse, 'supplier/warehouse required');
    // Pick a compliant product with no stock in this warehouse so the test's own
    // receipt is the only FEFO candidate and cost is deterministic.
    const product = (await db.query(`SELECT p.id FROM products p JOIN product_units pu ON pu.product_id=p.id AND pu.is_base_unit=true
      WHERE p.active=true AND p.rx_required=false AND p.controlled_schedule='none'
        AND p.registration_status NOT IN ('expired','rejected') AND p.device_class IS NULL AND p.leaflet_required=false
        AND NOT EXISTS (SELECT 1 FROM stock_balances sb JOIN batches b ON b.id=sb.batch_id
          WHERE b.product_id=p.id AND sb.warehouse_id=$1 AND sb.quantity>0)
      LIMIT 1`, [warehouse.id])).rows[0];
    assert.ok(product, 'compliant product without stock required');

    const po = expect(await call('/api/db/purchase-orders', {
      method: 'POST', session,
      body: { supplierId: supplier.id, warehouseId: warehouse.id, lines: [{ productId: product.id, enteredQuantity: 1, unitCost: 50 }] },
    }), 201, 'create PO');
    created.orders.push(po.order.id);
    expect(await call(`/api/db/purchase-orders/${po.order.id}/approve`, { method: 'POST', session, body: {} }), 200, 'approve PO');
    expect(await call(`/api/db/purchase-orders/${po.order.id}/receive`, {
      method: 'POST', session,
      body: { lines: [{ orderLineId: po.lines[0].id, productId: product.id, batchNo: `TEST-${suffix}`, quantity: 1, expiryDate: '2028-12-31' }] },
    }), 200, 'receive PO');

    const receiptJournal = await journalFor('purchase_receipt', po.order.id);
    assertLines(receiptJournal, [{ accountCode: '1200', debit: 50, credit: 0 }, { accountCode: '2100', debit: 0, credit: 50 }], 'purchase receipt');

    const purchaseInvoice = expect(await call('/api/db/invoices', {
      method: 'POST', session, body: { organizationId: supplier.id, type: 'purchase', total: 50 },
    }), 201, 'purchase invoice');
    created.invoices.push(purchaseInvoice.item.id);
    assertLines(await journalFor('purchase_invoice', purchaseInvoice.item.id),
      [{ accountCode: '2100', debit: 50, credit: 0 }, { accountCode: '2000', debit: 0, credit: 50 }], 'purchase invoice');

    const supplierPayment = expect(await call(`/api/db/invoices/${purchaseInvoice.item.id}/payments`, {
      method: 'POST', session, body: { amount: 50, method: 'cash' },
    }), 201, 'supplier payment');
    created.payments.push(supplierPayment.payment.id);
    const supplierPaymentJournal = await journalFor('supplier_payment', supplierPayment.payment.id);
    assertLines(supplierPaymentJournal, [{ accountCode: '2000', debit: 50, credit: 0 }, { accountCode: '1000', debit: 0, credit: 50 }], 'supplier payment');
    assert.ok(!supplierPaymentJournal.lines.some(line => line.accountCode === '1100'), 'supplier payment must not touch customer receivables');

    // --- sales cycle + return -----------------------------------------------
    const buyer = (await db.query("SELECT id FROM organizations WHERE type IN ('pharmacy','hospital','clinic','medical_center','other') AND active=true LIMIT 1")).rows[0];
    assert.ok(buyer, 'buyer required');

    const so = expect(await call('/api/db/sales-orders', {
      method: 'POST', session,
      body: { buyerId: buyer.id, warehouseId: warehouse.id, lines: [{ productId: product.id, enteredQuantity: 1, unitPrice: 100 }] },
    }), 201, 'create sales order');
    created.orders.push(so.order.id);
    expect(await call(`/api/db/sales-orders/${so.order.id}/confirm`, { method: 'POST', session, body: {} }), 200, 'confirm sales order');
    expect(await call(`/api/db/sales-orders/${so.order.id}/fulfill`, { method: 'POST', session, body: {} }), 200, 'fulfill sales order');

    const costJournal = await journalFor('sales_fulfillment', so.order.id);
    assertLines(costJournal, [{ accountCode: '5000', debit: 50, credit: 0 }, { accountCode: '1200', debit: 0, credit: 50 }], 'sales cost');

    const salesInvoice = expect(await call('/api/db/invoices', {
      method: 'POST', session, body: { organizationId: buyer.id, type: 'sales', orderId: so.order.id },
    }), 201, 'sales invoice');
    created.invoices.push(salesInvoice.item.id);
    assertLines(await journalFor('sales_invoice', salesInvoice.item.id),
      [{ accountCode: '1100', debit: 100, credit: 0 }, { accountCode: '4000', debit: 0, credit: 100 }], 'sales invoice');

    const customerPayment = expect(await call(`/api/db/invoices/${salesInvoice.item.id}/payments`, {
      method: 'POST', session, body: { amount: 100, method: 'cash' },
    }), 201, 'customer payment');
    created.payments.push(customerPayment.payment.id);
    assertLines(await journalFor('customer_payment', customerPayment.payment.id),
      [{ accountCode: '1000', debit: 100, credit: 0 }, { accountCode: '1100', debit: 0, credit: 100 }], 'customer payment');

    const batch = (await db.query('SELECT b.id,b.product_id FROM batches b WHERE b.batch_no=$1 AND b.product_id=$2', [`TEST-${suffix}`, product.id])).rows[0];
    assert.ok(batch, 'test batch must exist');
    created.batches.push(batch.id);

    const salesReturn = expect(await call('/api/db/returns', {
      method: 'POST', session,
      body: { invoiceId: salesInvoice.item.id, warehouseId: warehouse.id, lines: [{ batchId: batch.id, quantity: 1, disposition: 'restock' }] },
    }), 201, 'create return');
    created.returns.push(salesReturn.item.id);
    expect(await call(`/api/db/returns/${salesReturn.item.id}/approve`, { method: 'POST', session, body: {} }), 200, 'approve return');
    expect(await call(`/api/db/returns/${salesReturn.item.id}/receive`, { method: 'POST', session, body: {} }), 200, 'receive return');

    assertLines(await journalFor('sales_return', salesReturn.item.id),
      [{ accountCode: '4100', debit: 100, credit: 0 }, { accountCode: '1100', debit: 0, credit: 100 }], 'sales return revenue');
    assertLines(await journalFor('sales_return_cost', salesReturn.item.id),
      [{ accountCode: '1200', debit: 50, credit: 0 }, { accountCode: '5000', debit: 0, credit: 50 }], 'sales return cost');
  } finally {
    // --- cleanup: remove only rows created by this test --------------------
    try {
      if (session) {
        const ids = created.journals.filter(Boolean);
        if (ids.length) {
          await db.query('UPDATE journal_entries SET reversed_by=NULL,reversal_of=NULL WHERE id=ANY($1::uuid[]) OR reversed_by=ANY($1::uuid[]) OR reversal_of=ANY($1::uuid[])', [ids]);
          await db.query('DELETE FROM journal_lines WHERE entry_id=ANY($1::uuid[])', [ids]);
          await db.query('DELETE FROM journal_entries WHERE id=ANY($1::uuid[])', [ids]);
        }
        // Safety net: any TEST- journal left behind by this run (for example a
        // posting that should have been blocked) is removed by suffix.
        const stray = (await db.query('SELECT id FROM journal_entries WHERE description LIKE $1', [`TEST-%${suffix}`])).rows.map(row => row.id);
        if (stray.length) {
          await db.query('UPDATE journal_entries SET reversed_by=NULL,reversal_of=NULL WHERE id=ANY($1::uuid[]) OR reversed_by=ANY($1::uuid[]) OR reversal_of=ANY($1::uuid[])', [stray]);
          await db.query('DELETE FROM journal_lines WHERE entry_id=ANY($1::uuid[])', [stray]);
          await db.query('DELETE FROM journal_entries WHERE id=ANY($1::uuid[])', [stray]);
        }
        const returnIds = created.returns;
        if (returnIds.length) {
          await db.query('DELETE FROM return_lines WHERE return_id=ANY($1::uuid[])', [returnIds]);
          await db.query('DELETE FROM returns WHERE id=ANY($1::uuid[])', [returnIds]);
        }
        const invoiceIds = created.invoices;
        if (invoiceIds.length) {
          await db.query('DELETE FROM payments WHERE invoice_id=ANY($1::uuid[])', [invoiceIds]);
          await db.query('DELETE FROM invoices WHERE id=ANY($1::uuid[])', [invoiceIds]);
        }
        const orderIds = created.orders;
        if (orderIds.length) {
          await db.query('DELETE FROM sales_order_reservations WHERE order_id=ANY($1::uuid[])', [orderIds]);
          await db.query('DELETE FROM stock_movements WHERE reference_id=ANY($1::uuid[])', [orderIds]);
          await db.query('DELETE FROM sales_order_lines WHERE order_id=ANY($1::uuid[])', [orderIds]);
          await db.query('DELETE FROM sales_orders WHERE id=ANY($1::uuid[])', [orderIds]);
          await db.query('DELETE FROM purchase_order_lines WHERE purchase_order_id=ANY($1::uuid[])', [orderIds]);
          await db.query('DELETE FROM purchase_orders WHERE id=ANY($1::uuid[])', [orderIds]);
        }
        const batchIds = created.batches;
        if (batchIds.length) {
          await db.query('DELETE FROM stock_movements WHERE batch_id=ANY($1::uuid[])', [batchIds]);
          await db.query('DELETE FROM stock_balances WHERE batch_id=ANY($1::uuid[])', [batchIds]);
          await db.query('DELETE FROM batches WHERE id=ANY($1::uuid[])', [batchIds]);
        }
        await db.query('DELETE FROM audit_events WHERE entity_id=ANY($1::uuid[])', [[...created.journals, ...created.invoices, ...created.orders, ...created.returns].filter(Boolean)]);
      }
    } catch (cleanupError) {
      console.error('CLEANUP_FAILED', cleanupError.message);
    }
    await db.end();
  }
});
