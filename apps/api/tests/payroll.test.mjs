import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';

// Live end-to-end test for payroll (Phase F6): employee master data, a monthly
// run, approval posting the salary journal and payment clearing the payable.
// Requires the API on API_BASE_URL and a migrated database (migration 045).

const BASE = (process.env.API_BASE_URL || 'http://localhost:4100').replace(/\/$/, '');
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
const YEAR = 2098;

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
  await db.query('DELETE FROM payroll_runs WHERE fiscal_year_id=ANY($1::uuid[])', [years]);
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

test('payroll: employee, run, approval journal, payment and draft deletion', async () => {
  const suffix = randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase();
  const employeeCode = `TEST-PAY-${suffix}`;
  const journalIds = [];

  await db.connect();
  let session;
  try {
    const login = await call('/auth/login', { method: 'POST', body: { username: 'admin', password: 'Admin@Mednova2026' } });
    expect(login, 200, 'login');
    session = { cookie: login.cookie, csrf: login.csrf };

    await cleanupYear(`FY${YEAR}`);
    await db.query('DELETE FROM payroll_lines WHERE employee_id IN (SELECT id FROM employees WHERE code LIKE $1)', ['TEST-PAY-%']);
    await db.query('DELETE FROM employees WHERE code LIKE $1', ['TEST-PAY-%']);

    const year = expect(await call('/api/db/finance/fiscal-years', {
      method: 'POST', session, body: { year: YEAR, name: `سنة رواتب اختبار ${suffix}` },
    }), 201, 'create fiscal year').item;

    const employee = expect(await call('/api/db/finance/employees', {
      method: 'POST', session, body: {
        code: employeeCode, fullName: `موظف اختبار ${suffix}`, jobTitle: 'محاسب', department: 'المالية',
        hireDate: `${YEAR}-01-05`, baseSalary: 1000, allowances: 200,
      },
    }), 201, 'create employee').item;
    assert.equal(employee.base_salary, 1000);
    assert.equal(employee.allowances, 200);

    const run = expect(await call('/api/db/finance/payroll-runs', {
      method: 'POST', session, body: { fiscalYearId: year.id, periodMonth: 6 },
    }), 201, 'create payroll run').item;
    assert.equal(run.status, 'draft');
    assert.equal(run.gross_total, 1200);
    assert.equal(run.deductions_total, 0);
    assert.equal(run.net_total, 1200);
    assert.equal(run.line_count, 1);

    const detail = expect(await call(`/api/db/finance/payroll-runs/${run.id}`, { session }), 200, 'run detail');
    assert.equal(detail.lines.length, 1);
    assert.equal(detail.lines[0].employee_code, employeeCode);
    assert.equal(detail.lines[0].net_pay, 1200);

    const approved = expect(await call(`/api/db/finance/payroll-runs/${run.id}/approve`, {
      method: 'POST', session, body: {},
    }), 201, 'approve run').item;
    assert.equal(approved.run.status, 'approved');
    journalIds.push(approved.journalEntryId);
    const salaryLines = (await db.query(
      'SELECT account_code,debit,credit FROM journal_lines WHERE entry_id=$1 ORDER BY account_code',
      [approved.journalEntryId]
    )).rows.map(line => `${line.account_code}:${Number(line.debit)}/${Number(line.credit)}`);
    assert.deepEqual(salaryLines, ['2150:0/1200', '5200:1200/0']);

    expect(await call(`/api/db/finance/payroll-runs/${run.id}/approve`, {
      method: 'POST', session, body: {},
    }), 409, 'second approval refused');

    const paid = expect(await call(`/api/db/finance/payroll-runs/${run.id}/pay`, {
      method: 'POST', session, body: { method: 'bank' },
    }), 201, 'pay run').item;
    assert.equal(paid.run.status, 'paid');
    journalIds.push(paid.journalEntryId);
    const paymentLines = (await db.query(
      'SELECT account_code,debit,credit FROM journal_lines WHERE entry_id=$1 ORDER BY account_code',
      [paid.journalEntryId]
    )).rows.map(line => `${line.account_code}:${Number(line.debit)}/${Number(line.credit)}`);
    assert.deepEqual(paymentLines, ['1010:0/1200', '2150:1200/0']);

    // A draft run can be deleted; an approved one cannot.
    const draft = expect(await call('/api/db/finance/payroll-runs', {
      method: 'POST', session, body: { fiscalYearId: year.id, periodMonth: 7 },
    }), 201, 'create draft run').item;
    expect(await call(`/api/db/finance/payroll-runs/${draft.id}`, { method: 'DELETE', session }), 200, 'delete draft run');
    expect(await call(`/api/db/finance/payroll-runs/${draft.id}`, { session }), 404, 'deleted run is gone');
    expect(await call(`/api/db/finance/payroll-runs/${run.id}`, { method: 'DELETE', session }), 409, 'paid run cannot be deleted');

    // Deductions route to their own payable accounts.
    const deductionRun = expect(await call('/api/db/finance/payroll-runs', {
      method: 'POST', session, body: {
        fiscalYearId: year.id, periodMonth: 8,
        lines: [{ employeeId: employee.id, baseSalary: 1000, allowances: 0, socialInsurance: 50, incomeTax: 30, otherDeductions: 20 }],
      },
    }), 201, 'create deduction run').item;
    assert.equal(deductionRun.gross_total, 1000);
    assert.equal(deductionRun.deductions_total, 100);
    assert.equal(deductionRun.net_total, 900);
    const deductionApproved = expect(await call(`/api/db/finance/payroll-runs/${deductionRun.id}/approve`, {
      method: 'POST', session, body: {},
    }), 201, 'approve deduction run').item;
    journalIds.push(deductionApproved.journalEntryId);
    const deductionLines = (await db.query(
      'SELECT account_code,debit,credit FROM journal_lines WHERE entry_id=$1 ORDER BY account_code',
      [deductionApproved.journalEntryId]
    )).rows.map(line => `${line.account_code}:${Number(line.debit)}/${Number(line.credit)}`);
    assert.deepEqual(deductionLines, ['2150:0/900', '2160:0/50', '2170:0/20', '2210:0/30', '5200:1000/0']);
  } finally {
    try {
      await cleanupYear(`FY${YEAR}`);
      await db.query('DELETE FROM payroll_lines WHERE employee_id IN (SELECT id FROM employees WHERE code LIKE $1)', ['TEST-PAY-%']);
      await db.query('DELETE FROM employees WHERE code LIKE $1', ['TEST-PAY-%']);
      if (journalIds.length) {
        await db.query('DELETE FROM audit_events WHERE entity_id=ANY($1::uuid[])', [journalIds]);
      }
    } catch (cleanupError) {
      console.error('CLEANUP_FAILED', cleanupError.message);
    }
    await db.end();
  }
});
