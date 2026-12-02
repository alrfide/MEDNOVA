import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';

// Live end-to-end test for Phase F14:
// - trial balance movement is bounded by both `from` and `to`;
// - the classified cash-flow statement separates operating/investing/financing;
// - the cost-center contribution report follows journal line dimensions;
// - a batch write-off posts 5500 / 1200 at the batch unit cost, once.
// Requires the API on API_BASE_URL and a migrated database (migration 051).

const BASE = (process.env.API_BASE_URL || 'http://localhost:4100').replace(/\/$/, '');
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
const YEAR = 2091;
const DOC_DATE = `${YEAR}-05-10`;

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
  try { data = text ? JSON.parse(text) : {}; } catch { /* CSV or other text */ }
  return { status: response.status, data, cookie, csrf: parseCookie(cookie, 'mednova_csrf') };
}

const expect = (result, status, label) => {
  assert.equal(result.status, status, `${label}: ${result.status} ${JSON.stringify(result.data)}`);
  return result.data;
};

async function purgeYear(yearCode) {
  const years = (await db.query('SELECT id FROM fiscal_years WHERE code=$1', [yearCode])).rows.map(row => row.id);
  if (!years.length) return;
  const periods = (await db.query('SELECT id FROM accounting_periods WHERE fiscal_year_id=ANY($1::uuid[])', [years]))
    .rows.map(row => row.id);
  const journals = periods.length
    ? (await db.query('SELECT id FROM journal_entries WHERE period_id=ANY($1::uuid[])', [periods])).rows.map(row => row.id)
    : [];
  if (journals.length) {
    await db.query('UPDATE journal_entries SET reversed_by=NULL,reversal_of=NULL WHERE id=ANY($1::uuid[])', [journals]);
    await db.query('DELETE FROM journal_lines WHERE entry_id=ANY($1::uuid[])', [journals]);
    await db.query('DELETE FROM journal_entries WHERE id=ANY($1::uuid[])', [journals]);
    await db.query('DELETE FROM audit_events WHERE entity_id=ANY($1::uuid[])', [journals]);
  }
  if (periods.length) await db.query('DELETE FROM accounting_periods WHERE id=ANY($1::uuid[])', [periods]);
  await db.query('DELETE FROM audit_events WHERE entity_id=ANY($1::uuid[])', [years]);
  await db.query('DELETE FROM fiscal_years WHERE id=ANY($1::uuid[])', [years]);
}

test('trial-balance bounds, cash-flow classes, cost centers and write-off journal', async () => {
  const suffix = randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase();
  const yearCode = `FY${YEAR}`;
  const ccCode = `CC14-${suffix.slice(0, 6)}`;
  const sku = `FC14-${suffix}`;
  const warehouseCode = `WH14-${suffix}`;
  const batchNo = `B14-${suffix}`;
  const created = { yearId: null, ccId: null, productId: null, warehouseId: null, batchId: null };

  await db.connect();
  let session;
  try {
    const login = await call('/auth/login', { method: 'POST', body: { username: 'admin', password: 'Admin@Mednova2026' } });
    expect(login, 200, 'login');
    session = { cookie: login.cookie, csrf: login.csrf };

    await purgeYear(yearCode);
    await db.query('DELETE FROM cost_centers WHERE code=$1', [ccCode]);
    await db.query('DELETE FROM stock_movements WHERE batch_id IN (SELECT id FROM batches WHERE batch_no=$1)', [batchNo]);
    await db.query('DELETE FROM stock_balances WHERE batch_id IN (SELECT id FROM batches WHERE batch_no=$1)', [batchNo]);
    await db.query('DELETE FROM journal_lines WHERE entry_id IN (SELECT id FROM journal_entries WHERE source_type=\'batch_write_off\' AND source_id IN (SELECT id FROM batches WHERE batch_no=$1))', [batchNo]);
    await db.query('DELETE FROM journal_entries WHERE source_type=\'batch_write_off\' AND source_id IN (SELECT id FROM batches WHERE batch_no=$1)', [batchNo]);
    await db.query('DELETE FROM batches WHERE batch_no=$1', [batchNo]);
    await db.query('DELETE FROM products WHERE sku=$1', [sku]);
    await db.query('DELETE FROM warehouses WHERE code=$1', [warehouseCode]);

    const year = expect(await call('/api/db/finance/fiscal-years', {
      method: 'POST', session, body: { year: YEAR, name: `سنة اختبار الإكمال المالي ${suffix}` },
    }), 201, 'create fiscal year').item;
    created.yearId = year.id;

    // Baseline for the February-only window before any 2092 movement exists.
    const febQuery = `from=${YEAR}-02-01&to=${YEAR}-02-28`;
    const febBase = expect(await call(`/api/db/finance/reports/trial-balance?${febQuery}`, { session }), 200, 'baseline february trial');

    // --- trial-balance upper bound -----------------------------------------
    expect(await call('/api/db/finance/journal-entries', {
      method: 'POST', session, body: {
        date: DOC_DATE, description: `TEST-F14-BOUND-${suffix}`, voucherType: 'manual', status: 'posted',
        lines: [
          { accountCode: '1100', debit: 1000 },
          { accountCode: '4000', credit: 1000 },
        ],
      },
    }), 201, 'post May-bound journal');
    const febAfter = expect(await call(`/api/db/finance/reports/trial-balance?${febQuery}`, { session }), 200, 'february trial after May entry');
    assert.equal(febAfter.totals.debit, febBase.totals.debit, 'May movement must not appear in a February-only trial balance');
    assert.equal(febAfter.totals.credit, febBase.totals.credit, 'May movement must not appear in a February-only trial balance');
    const fullYear = expect(await call(`/api/db/finance/reports/trial-balance?fiscalYearId=${year.id}`, { session }), 200, 'full-year trial');
    assert.ok(fullYear.totals.debit >= 1000, 'full-year trial includes the May journal');

    // --- classified cash-flow statement ------------------------------------
    const post = body => call('/api/db/finance/journal-entries', { method: 'POST', session, body: { date: DOC_DATE, voucherType: 'manual', status: 'posted', ...body } });
    // operating inflow 500
    expect(await post({ description: `TEST-F14-OP-IN-${suffix}`, lines: [
      { accountCode: '1000', debit: 500 }, { accountCode: '4000', credit: 500 },
    ] }), 201, 'operating inflow');
    // operating outflow 120
    expect(await post({ description: `TEST-F14-OP-OUT-${suffix}`, lines: [
      { accountCode: '5100', debit: 120 }, { accountCode: '1010', credit: 120 },
    ] }), 201, 'operating outflow');
    // investing outflow 200
    expect(await post({ description: `TEST-F14-INV-${suffix}`, lines: [
      { accountCode: '1300', debit: 200 }, { accountCode: '1010', credit: 200 },
    ] }), 201, 'investing outflow');
    // financing inflow 300
    expect(await post({ description: `TEST-F14-FIN-${suffix}`, lines: [
      { accountCode: '1010', debit: 300 }, { accountCode: '3000', credit: 300 },
    ] }), 201, 'financing inflow');
    // closing voucher touching cash must be excluded from the statement
    expect(await call('/api/db/finance/journal-entries', {
      method: 'POST', session, body: {
        date: DOC_DATE, description: `TEST-F14-CLOSE-${suffix}`, voucherType: 'closing', status: 'posted',
        lines: [{ accountCode: '1200', debit: 77 }, { accountCode: '1000', credit: 77 }],
      },
    }), 201, 'post closing voucher');

    const cash = expect(await call(`/api/db/finance/reports/cash-flow?fiscalYearId=${year.id}`, { session }), 200, 'cash flow');
    assert.equal(cash.operating.net, 380);
    assert.equal(cash.investing.net, -200);
    assert.equal(cash.financing.net, 300);
    assert.equal(cash.net_change, 480);
    assert.equal(cash.closing_cash - cash.opening_cash, 480);
    assert.equal(cash.balanced, true);
    assert.ok(cash.items.some(item => item.account_code === '4000' && item.section === 'operating' && item.amount === 500));
    assert.ok(cash.items.some(item => item.account_code === '1300' && item.section === 'investing' && item.amount === -200));
    assert.ok(cash.items.some(item => item.account_code === '3000' && item.section === 'financing' && item.amount === 300));
    assert.ok(!cash.items.some(item => item.account_code === '1200'), 'closing voucher must not be classified');

    const cashCsv = await call(`/api/db/finance/reports/cash-flow?fiscalYearId=${year.id}&format=csv`, { session });
    assert.equal(cashCsv.status, 200, 'cash flow csv');
    assert.equal(typeof cashCsv.data, 'string');
    assert.ok(cashCsv.data.includes('الأنشطة التشغيلية'));
    assert.ok(cashCsv.data.includes('النقدية آخر الفترة'));

    // --- cost-center contribution report -----------------------------------
    const center = expect(await call('/api/db/finance/cost-centers', {
      method: 'POST', session, body: { code: ccCode, name: `مركز تكلفة اختبار ${suffix}` },
    }), 201, 'create cost center').item;
    created.ccId = center.id;
    expect(await post({ description: `TEST-F14-CC-${suffix}`, lines: [
      { accountCode: '5100', debit: 250, costCenterId: center.id },
      { accountCode: '1000', credit: 250, costCenterId: center.id },
    ] }), 201, 'cost-center journal');
    const ccReport = expect(await call(
      `/api/db/finance/reports/cost-centers?from=${DOC_DATE}&to=${DOC_DATE}`, { session }
    ), 200, 'cost-center report');
    const ccRow = ccReport.rows.find(row => row.key === center.id);
    assert.ok(ccRow, 'cost center appears in report');
    assert.equal(ccRow.expenses, 250);
    assert.equal(ccRow.net, -250);
    assert.equal(ccRow.entry_count, 1);

    // --- inventory write-off journal ---------------------------------------
    created.productId = (await db.query(
      "INSERT INTO products(sku,name,unit) VALUES($1,$2,'box') RETURNING id",
      [sku, `منتج إتلاف ${suffix}`]
    )).rows[0].id;
    created.warehouseId = (await db.query(
      'INSERT INTO warehouses(code,name) VALUES($1,$2) RETURNING id',
      [warehouseCode, `مستودع إتلاف ${suffix}`]
    )).rows[0].id;
    created.batchId = (await db.query(
      "INSERT INTO batches(product_id,batch_no,unit_cost,status) VALUES($1,$2,12.5,'quarantined') RETURNING id",
      [created.productId, batchNo]
    )).rows[0].id;
    await db.query(
      'INSERT INTO stock_balances(warehouse_id,batch_id,quantity,reserved) VALUES($1,$2,4,0)',
      [created.warehouseId, created.batchId]
    );

    const writeOff = expect(await call(`/api/db/batches/${created.batchId}/write-off`, {
      method: 'POST', session, body: { reason: 'اختبار إتلاف F14' },
    }), 200, 'write off batch');
    assert.equal(writeOff.writtenOffUnits, 4);
    assert.equal(writeOff.unitCost, 12.5);
    assert.equal(writeOff.writeOffValue, 50);
    assert.ok(writeOff.journalEntryId, 'write-off must return a journal entry');

    const lines = (await db.query(
      'SELECT account_code,debit,credit FROM journal_lines WHERE entry_id=$1 ORDER BY account_code',
      [writeOff.journalEntryId]
    )).rows;
    assert.deepEqual(lines.map(line => `${line.account_code}:${Number(line.debit)}/${Number(line.credit)}`), [
      '1200:0/50', '5500:50/0',
    ]);
    const remaining = (await db.query(
      'SELECT COALESCE(SUM(quantity),0)::numeric AS quantity FROM stock_balances WHERE batch_id=$1',
      [created.batchId]
    )).rows[0].quantity;
    assert.equal(Number(remaining), 0);
  } finally {
    try {
      await purgeYear(yearCode);
      if (created.ccId) {
        await db.query('DELETE FROM audit_events WHERE entity_id=$1', [created.ccId]);
        await db.query('DELETE FROM cost_centers WHERE id=$1', [created.ccId]);
      }
      if (created.batchId) {
        await db.query("DELETE FROM journal_lines WHERE entry_id IN (SELECT id FROM journal_entries WHERE source_type='batch_write_off' AND source_id=$1)", [created.batchId]);
        await db.query("DELETE FROM journal_entries WHERE source_type='batch_write_off' AND source_id=$1", [created.batchId]);
        await db.query('DELETE FROM stock_movements WHERE batch_id=$1', [created.batchId]);
        await db.query('DELETE FROM stock_balances WHERE batch_id=$1', [created.batchId]);
        await db.query('DELETE FROM audit_events WHERE entity_id=$1', [created.batchId]);
        await db.query('DELETE FROM batches WHERE id=$1', [created.batchId]);
      }
      if (created.productId) await db.query('DELETE FROM products WHERE id=$1', [created.productId]);
      if (created.warehouseId) await db.query('DELETE FROM warehouses WHERE id=$1', [created.warehouseId]);
    } catch (cleanupError) {
      console.error('CLEANUP_FAILED', cleanupError.message);
    }
    await db.end();
  }
});
