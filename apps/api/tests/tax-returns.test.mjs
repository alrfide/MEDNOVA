import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';

// Live end-to-end test for VAT/tax returns (Phase F7): summary from posted
// journal movement, draft return, filing, payment journal and delete guards.
// Requires the API on API_BASE_URL and a migrated database (migration 046).

const BASE = (process.env.API_BASE_URL || 'http://localhost:4100').replace(/\/$/, '');
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
const YEAR = 2097;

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

const cleanupYear = async code => {
  const years = (await db.query('SELECT id FROM fiscal_years WHERE code=$1', [code])).rows.map(row => row.id);
  if (!years.length) return;
  await db.query('DELETE FROM tax_returns WHERE fiscal_year_id=ANY($1::uuid[])', [years]);
  const journals = (await db.query(
    `SELECT je.id FROM journal_entries je JOIN accounting_periods p ON p.id=je.period_id
     WHERE p.fiscal_year_id=ANY($1::uuid[])`, [years]
  )).rows.map(row => row.id);
  if (journals.length) {
    await db.query('UPDATE journal_entries SET reversed_by=NULL,reversal_of=NULL WHERE id=ANY($1::uuid[])', [journals]);
    await db.query('DELETE FROM journal_lines WHERE entry_id=ANY($1::uuid[])', [journals]);
    await db.query('DELETE FROM journal_entries WHERE id=ANY($1::uuid[])', [journals]);
    await db.query('DELETE FROM audit_events WHERE entity_id=ANY($1::uuid[])', [journals]);
  }
  await db.query('DELETE FROM audit_events WHERE entity_id=ANY($1::uuid[])', [years]);
  await db.query('DELETE FROM fiscal_years WHERE id=ANY($1::uuid[])', [years]);
};

test('tax returns: VAT summary, filing, payment journal and guards', async () => {
  const suffix = randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase();

  await db.connect();
  let session;
  try {
    const login = await call('/auth/login', { method: 'POST', body: { username: 'admin', password: 'Admin@Mednova2026' } });
    expect(login, 200, 'login');
    session = { cookie: login.cookie, csrf: login.csrf };

    await cleanupYear(`FY${YEAR}`);
    const year = expect(await call('/api/db/finance/fiscal-years', {
      method: 'POST', session, body: { year: YEAR, name: `سنة ضريبة اختبار ${suffix}` },
    }), 201, 'create fiscal year').item;

    // Sales with 5% output VAT and a purchase with input VAT.
    const journal = expect(await call('/api/db/finance/journal-entries', {
      method: 'POST', session, body: {
        date: `${YEAR}-03-15`, description: `TEST-TAX-${suffix}`, voucherType: 'manual', status: 'posted',
        lines: [
          { accountCode: '1100', debit: 1050 },
          { accountCode: '4000', credit: 1000 },
          { accountCode: '2200', credit: 50 },
          { accountCode: '1205', debit: 20 },
          { accountCode: '5000', debit: 380 },
          { accountCode: '2000', credit: 400 },
        ],
      },
    }), 201, 'post tax journal').item;

    const summary = expect(await call(`/api/db/finance/tax/summary?from=${YEAR}-01-01&to=${YEAR}-12-31&taxCode=VAT5`, { session }), 200, 'tax summary');
    assert.equal(summary.output_tax, 50);
    assert.equal(summary.input_tax, 20);
    assert.equal(summary.net_tax, 30);
    assert.equal(summary.tax_code, 'VAT5');
    assert.equal(summary.monthly.length, 1);
    assert.equal(summary.monthly[0].month, `${YEAR}-03`);
    assert.equal(summary.monthly[0].net_tax, 30);

    const created = expect(await call('/api/db/finance/tax/returns', {
      method: 'POST', session, body: {
        taxCode: 'VAT5', periodStart: `${YEAR}-01-01`, periodEnd: `${YEAR}-03-31`,
        fiscalYearId: year.id, notes: 'اختبار إقرار ضريبي',
      },
    }), 201, 'create tax return').item;
    assert.equal(created.status, 'draft');
    assert.equal(created.output_tax, 50);
    assert.equal(created.input_tax, 20);
    assert.equal(created.net_tax, 30);

    const filed = expect(await call(`/api/db/finance/tax/returns/${created.id}/file`, {
      method: 'POST', session, body: {},
    }), 200, 'file return').item;
    assert.equal(filed.status, 'filed');

    expect(await call(`/api/db/finance/tax/returns/${created.id}/file`, {
      method: 'POST', session, body: {},
    }), 409, 'second filing refused');
    expect(await call(`/api/db/finance/tax/returns/${created.id}`, { method: 'DELETE', session }), 409, 'filed return cannot be deleted');

    const paid = expect(await call(`/api/db/finance/tax/returns/${created.id}/pay`, {
      method: 'POST', session, body: { method: 'bank' },
    }), 201, 'pay return').item;
    assert.equal(paid.return.status, 'paid');
    const paymentLines = (await db.query(
      'SELECT account_code,debit,credit FROM journal_lines WHERE entry_id=$1 ORDER BY account_code',
      [paid.journalEntryId]
    )).rows.map(line => `${line.account_code}:${Number(line.debit)}/${Number(line.credit)}`);
    assert.deepEqual(paymentLines, ['1010:0/30', '2200:30/0']);

    expect(await call(`/api/db/finance/tax/returns/${created.id}/pay`, {
      method: 'POST', session, body: { method: 'bank' },
    }), 409, 'second payment refused');

    const returns = expect(await call('/api/db/finance/tax/returns', { session }), 200, 'list returns');
    assert.equal(returns.items.some(item => item.id === created.id && item.status === 'paid'), true);

    // A draft return is deletable.
    const draft = expect(await call('/api/db/finance/tax/returns', {
      method: 'POST', session, body: {
        taxCode: 'VAT5', periodStart: `${YEAR}-04-01`, periodEnd: `${YEAR}-06-30`, fiscalYearId: year.id,
      },
    }), 201, 'create second draft').item;
    assert.equal(draft.status, 'draft');
    expect(await call(`/api/db/finance/tax/returns/${draft.id}`, { method: 'DELETE', session }), 200, 'delete draft return');

    // Clean up the manual journal through the same year cleanup path.
    assert.ok(journal.id);
  } finally {
    try {
      await cleanupYear(`FY${YEAR}`);
    } catch (cleanupError) {
      console.error('CLEANUP_FAILED', cleanupError.message);
    }
    await db.end();
  }
});
