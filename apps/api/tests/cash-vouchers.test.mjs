import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';

// Live end-to-end test for cash vouchers and recurring journals (Phase F9).
// Requires the API on API_BASE_URL and a migrated database (migration 047).

const BASE = (process.env.API_BASE_URL || 'http://localhost:4100').replace(/\/$/, '');
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
const YEAR = 2095;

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

const journalLines = async entryId => (await db.query(
  `SELECT account_code,debit::float8 AS debit,credit::float8 AS credit
   FROM journal_lines WHERE entry_id=$1 ORDER BY line_no,id`, [entryId]
)).rows.map(row => ({ account_code: row.account_code, debit: row.debit, credit: row.credit }));

const cleanupYear = async code => {
  const years = (await db.query('SELECT id FROM fiscal_years WHERE code=$1', [code])).rows.map(row => row.id);
  if (!years.length) return;
  const vouchers = (await db.query(
    `SELECT journal_entry_id,reversal_entry_id FROM cash_vouchers
     WHERE voucher_date BETWEEN $1::date AND $2::date`,
    [`${YEAR}-01-01`, `${YEAR}-12-31`]
  )).rows.flatMap(row => [row.journal_entry_id, row.reversal_entry_id]).filter(Boolean);
  const recurringJournals = (await db.query(
    "SELECT last_journal_id FROM recurring_journals WHERE name LIKE 'TEST-F9-%'"
  )).rows.map(row => row.last_journal_id).filter(Boolean);
  await db.query('DELETE FROM cash_vouchers WHERE voucher_date BETWEEN $1::date AND $2::date',
    [`${YEAR}-01-01`, `${YEAR}-12-31`]);
  await db.query("DELETE FROM recurring_journals WHERE name LIKE 'TEST-F9-%'");
  const journals = (await db.query(
    `SELECT je.id FROM journal_entries je JOIN accounting_periods p ON p.id=je.period_id
     WHERE p.fiscal_year_id=ANY($1::uuid[])`, [years]
  )).rows.map(row => row.id);
  const ids = [...new Set([...journals, ...vouchers, ...recurringJournals])];
  if (ids.length) {
    // A reversal can live in another fiscal year (it posts on the cancellation
    // date), so pull every dependent entry in before breaking the self reference.
    const dependents = (await db.query(
      'SELECT id FROM journal_entries WHERE reversal_of=ANY($1::uuid[]) OR reversed_by=ANY($1::uuid[])',
      [ids]
    )).rows.map(row => row.id);
    const all = [...new Set([...ids, ...dependents])];
    await db.query('UPDATE journal_entries SET reversed_by=NULL,reversal_of=NULL WHERE id=ANY($1::uuid[])', [all]);
    await db.query('DELETE FROM journal_lines WHERE entry_id=ANY($1::uuid[])', [all]);
    await db.query('DELETE FROM journal_entries WHERE id=ANY($1::uuid[])', [all]);
  }
  await db.query('DELETE FROM audit_events WHERE entity_id=ANY($1::uuid[])', [years]);
  await db.query('DELETE FROM fiscal_years WHERE id=ANY($1::uuid[])', [years]);
};

test('cash vouchers: receipt, payment, cancellation reversal and recurring journals', async () => {
  const suffix = randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase();
  const recurringName = `TEST-F9-${suffix}`;

  await db.connect();
  let session;
  try {
    const login = await call('/auth/login', { method: 'POST', body: { username: 'admin', password: 'Admin@Mednova2026' } });
    expect(login, 200, 'login');
    session = { cookie: login.cookie, csrf: login.csrf };

    await cleanupYear(`FY${YEAR}`);
    expect(await call('/api/db/finance/fiscal-years', {
      method: 'POST', session, body: { year: YEAR, name: `سنة سندات اختبار ${suffix}` },
    }), 201, 'create fiscal year');

    // Receipt voucher: debit bank 1010, credit customer 700 and other income 300.
    const receipt = expect(await call('/api/db/finance/cash-vouchers', {
      method: 'POST', session, body: {
        kind: 'receipt', date: `${YEAR}-03-10`, paymentAccount: '1010', partyType: 'customer',
        partyName: `عميل اختبار ${suffix}`, reference: `REF-${suffix}`,
        lines: [
          { accountCode: '1100', description: 'تحصيل فاتورة', amount: 700 },
          { accountCode: '4200', description: 'خصم مكتسب', amount: 300 },
        ],
      },
    }), 201, 'create receipt voucher').item;
    assert.equal(receipt.status, 'draft');
    assert.equal(receipt.total, 1000);
    assert.match(receipt.voucher_no, new RegExp(`^RV-${YEAR}03-\\d{4}$`));

    const receiptDetail = expect(await call(`/api/db/finance/cash-vouchers/${receipt.id}`, { session }), 200, 'receipt detail');
    assert.equal(receiptDetail.lines.length, 2);

    const posted = expect(await call(`/api/db/finance/cash-vouchers/${receipt.id}/post`, { method: 'POST', session }), 201, 'post receipt');
    assert.equal(posted.item.status, 'posted');
    assert.ok(posted.journalEntryId);
    const receiptLines = await journalLines(posted.journalEntryId);
    assert.deepEqual(receiptLines, [
      { account_code: '1010', debit: 1000, credit: 0 },
      { account_code: '1100', debit: 0, credit: 700 },
      { account_code: '4200', debit: 0, credit: 300 },
    ]);
    expect(await call(`/api/db/finance/cash-vouchers/${receipt.id}/post`, { method: 'POST', session }), 409, 'double post refused');

    // Payment voucher: debit expense 250 and payable 150, credit cash 400.
    const payment = expect(await call('/api/db/finance/cash-vouchers', {
      method: 'POST', session, body: {
        kind: 'payment', date: `${YEAR}-03-11`, paymentAccount: '1000', partyType: 'supplier',
        partyName: `مورد اختبار ${suffix}`,
        lines: [
          { accountCode: '5100', description: 'مصروف تشغيلي', amount: 250 },
          { accountCode: '2000', description: 'سداد جزء من الذمة', amount: 150 },
        ],
      },
    }), 201, 'create payment voucher').item;
    assert.match(payment.voucher_no, new RegExp(`^PV-${YEAR}03-\\d{4}$`));
    const paid = expect(await call(`/api/db/finance/cash-vouchers/${payment.id}/post`, { method: 'POST', session }), 201, 'post payment');
    assert.deepEqual(await journalLines(paid.journalEntryId), [
      { account_code: '5100', debit: 250, credit: 0 },
      { account_code: '2000', debit: 150, credit: 0 },
      { account_code: '1000', debit: 0, credit: 400 },
    ]);

    // Cancelling a posted voucher reverses its journal and keeps the audit trail.
    const cancelled = expect(await call(`/api/db/finance/cash-vouchers/${receipt.id}/cancel`, {
      method: 'POST', session, body: { reason: 'إلغاء اختباري' },
    }), 200, 'cancel receipt voucher');
    assert.equal(cancelled.item.status, 'cancelled');
    assert.ok(cancelled.reversalEntryId);
    assert.deepEqual(await journalLines(cancelled.reversalEntryId), [
      { account_code: '1010', debit: 0, credit: 1000 },
      { account_code: '1100', debit: 700, credit: 0 },
      { account_code: '4200', debit: 300, credit: 0 },
    ]);
    expect(await call(`/api/db/finance/cash-vouchers/${receipt.id}/cancel`, {
      method: 'POST', session, body: { reason: 'مرة ثانية' },
    }), 409, 'double cancel refused');

    // Drafts can be deleted; posted vouchers cannot.
    const draft = expect(await call('/api/db/finance/cash-vouchers', {
      method: 'POST', session, body: {
        kind: 'receipt', date: `${YEAR}-03-12`, paymentAccount: '1010',
        lines: [{ accountCode: '1100', amount: 50 }],
      },
    }), 201, 'create draft').item;
    expect(await call(`/api/db/finance/cash-vouchers/${draft.id}`, { method: 'DELETE', session }), 200, 'delete draft');
    expect(await call(`/api/db/finance/cash-vouchers/${payment.id}`, { method: 'DELETE', session }), 409, 'delete posted refused');

    // Recurring journal: run now, then catch up the due months.
    const recurring = expect(await call('/api/db/finance/recurring-journals', {
      method: 'POST', session, body: {
        name: recurringName, description: 'إيجار شهري اختباري', frequency: 'monthly',
        startDate: `${YEAR}-04-01`,
        lines: [
          { accountCode: '5100', debit: 500, memo: 'إيجار' },
          { accountCode: '1010', credit: 500, memo: 'إيجار' },
        ],
      },
    }), 201, 'create recurring journal').item;
    assert.equal(recurring.run_count, 0);

    const runNow = expect(await call(`/api/db/finance/recurring-journals/${recurring.id}/run`, { method: 'POST', session }), 201, 'run recurring');
    assert.equal(runNow.item.date, `${YEAR}-04-01`);
    assert.equal(runNow.item.next_run_date, `${YEAR}-05-01`);
    assert.deepEqual(await journalLines(runNow.item.journalEntryId), [
      { account_code: '5100', debit: 500, credit: 0 },
      { account_code: '1010', debit: 0, credit: 500 },
    ]);

    const due = expect(await call('/api/db/finance/recurring-journals/run-due', {
      method: 'POST', session, body: { asOf: `${YEAR}-06-15` },
    }), 201, 'run due recurring');
    assert.equal(due.runs.length, 2);
    assert.deepEqual(due.runs.map(run => run.date), [`${YEAR}-05-01`, `${YEAR}-06-01`]);
    const refreshed = (await db.query('SELECT run_count,next_run_date::text AS next_run_date FROM recurring_journals WHERE id=$1', [recurring.id])).rows[0];
    assert.equal(refreshed.run_count, 3);
    assert.equal(refreshed.next_run_date, `${YEAR}-07-01`);

    // Pausing stops execution and templates with runs cannot be deleted.
    expect(await call(`/api/db/finance/recurring-journals/${recurring.id}`, {
      method: 'PATCH', session, body: { status: 'paused' },
    }), 200, 'pause recurring');
    expect(await call(`/api/db/finance/recurring-journals/${recurring.id}/run`, { method: 'POST', session }), 409, 'paused run refused');
    expect(await call(`/api/db/finance/recurring-journals/${recurring.id}`, { method: 'DELETE', session }), 409, 'delete template with runs refused');
  } finally {
    await cleanupYear(`FY${YEAR}`).catch(() => {});
    await db.end();
  }
});
