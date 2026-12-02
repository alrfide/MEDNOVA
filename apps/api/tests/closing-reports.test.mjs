import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';

// Live end-to-end test for the year-aware closing reports (Phase F8): trial
// balance with opening/movement/closing, income statement, balance sheet and
// the closing summary. Requires the API on API_BASE_URL.

const BASE = (process.env.API_BASE_URL || 'http://localhost:4100').replace(/\/$/, '');
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
const YEAR = 2096;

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
  await db.query('DELETE FROM payroll_runs WHERE fiscal_year_id=ANY($1::uuid[])', [years]);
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

test('closing reports: trial balance, income statement, balance sheet and summary', async () => {
  const suffix = randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase();

  await db.connect();
  let session;
  try {
    const login = await call('/auth/login', { method: 'POST', body: { username: 'admin', password: 'Admin@Mednova2026' } });
    expect(login, 200, 'login');
    session = { cookie: login.cookie, csrf: login.csrf };

    await cleanupYear(`FY${YEAR}`);
    const year = expect(await call('/api/db/finance/fiscal-years', {
      method: 'POST', session, body: { year: YEAR, name: `سنة تقارير اختبار ${suffix}` },
    }), 201, 'create fiscal year').item;

    // Reports are cumulative on a shared database, so compare the movement
    // against a baseline instead of assuming the whole book starts at zero.
    const baseTrial = expect(await call(`/api/db/finance/reports/trial-balance?fiscalYearId=${year.id}`, { session }), 200, 'baseline trial balance');
    const baseBalance = expect(await call(`/api/db/finance/reports/balance-sheet?fiscalYearId=${year.id}`, { session }), 200, 'baseline balance sheet');
    const baseSummary = expect(await call(`/api/db/finance/reports/closing-summary?fiscalYearId=${year.id}`, { session }), 200, 'baseline closing summary');

    expect(await call('/api/db/finance/journal-entries', {
      method: 'POST', session, body: {
        date: `${YEAR}-05-10`, description: `TEST-REPORTS-${suffix}`, voucherType: 'manual', status: 'posted',
        lines: [
          { accountCode: '1100', debit: 1000 },
          { accountCode: '4000', credit: 1000 },
          { accountCode: '5000', debit: 300 },
          { accountCode: '1000', credit: 300 },
        ],
      },
    }), 201, 'post report journal');

    const trial = expect(await call(`/api/db/finance/reports/trial-balance?fiscalYearId=${year.id}`, { session }), 200, 'trial balance');
    assert.equal(trial.from, `${YEAR}-01-01`);
    assert.equal(trial.to, `${YEAR}-12-31`);
    assert.equal(trial.balanced, true);
    assert.equal(trial.totals.debit - baseTrial.totals.debit, 1300);
    assert.equal(trial.totals.credit - baseTrial.totals.credit, 1300);
    const revenueRow = trial.items.find(row => row.account_code === '4000');
    const expenseRow = trial.items.find(row => row.account_code === '5000');
    const baseRevenue = baseTrial.items.find(row => row.account_code === '4000')?.closing_credit || 0;
    const baseExpense = baseTrial.items.find(row => row.account_code === '5000')?.closing_debit || 0;
    assert.equal(revenueRow.closing_credit - baseRevenue, 1000);
    assert.equal(expenseRow.closing_debit - baseExpense, 300);

    const income = expect(await call(`/api/db/finance/reports/income-statement?fiscalYearId=${year.id}`, { session }), 200, 'income statement');
    assert.equal(income.revenue, 1000);
    assert.equal(income.expenses, 300);
    assert.equal(income.net_profit, 700);

    const balance = expect(await call(`/api/db/finance/reports/balance-sheet?fiscalYearId=${year.id}`, { session }), 200, 'balance sheet');
    assert.equal(balance.as_of, `${YEAR}-12-31`);
    assert.equal(balance.assets - baseBalance.assets, 700);
    assert.equal(balance.current_period_profit - baseBalance.current_period_profit, 700);
    assert.equal(balance.equity - baseBalance.equity, 700);
    assert.equal(balance.balanced, true);

    const summary = expect(await call(`/api/db/finance/reports/closing-summary?fiscalYearId=${year.id}`, { session }), 200, 'closing summary');
    assert.equal(summary.year.status, 'open');
    assert.equal(summary.periods.total, 12);
    assert.equal(summary.periods.open, 12);
    assert.equal(summary.draft_entries, 0);
    assert.equal(summary.statement.net_profit, 700);
    assert.equal(summary.trial_balance_balanced, true);
    assert.equal(summary.retained_earnings, baseSummary.retained_earnings);
    assert.equal(summary.closing, null);
    assert.equal(summary.balance.balanced, true);

    expect(await call('/api/db/finance/reports/trial-balance', { session }), 200, 'trial balance without year uses dates');
  } finally {
    try {
      await cleanupYear(`FY${YEAR}`);
    } catch (cleanupError) {
      console.error('CLEANUP_FAILED', cleanupError.message);
    }
    await db.end();
  }
});
