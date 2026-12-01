import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';

// Live end-to-end test for budgets (Phase F4): draft/approve, delete guards and
// the budget-vs-actual variance computed from posted journals. Requires the API
// on API_BASE_URL and a migrated database (migration 043 applied).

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

test('budgets: draft, approval, delete guard and variance against posted journals', async () => {
  const suffix = randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase();
  const name = `TEST-BUDGET-${suffix}`;
  const journalDescription = `TEST-BUDGET-J-${suffix}`;
  let journalId = null;

  await db.connect();
  let session;
  try {
    const login = await call('/auth/login', { method: 'POST', body: { username: 'admin', password: 'Admin@Mednova2026' } });
    expect(login, 200, 'login');
    session = { cookie: login.cookie, csrf: login.csrf };

    const years = expect(await call('/api/db/finance/fiscal-years', { session }), 200, 'fiscal years').items;
    const year = years[0];
    assert.ok(year, 'a fiscal year is required');

    const today = new Date().toISOString().slice(0, 10);
    const journal = expect(await call('/api/db/finance/journal-entries', {
      method: 'POST', session,
      body: { date: today, description: journalDescription, voucherType: 'manual', status: 'posted', lines: [
        { accountCode: '1000', debit: 200 },
        { accountCode: '4000', credit: 200 },
      ] },
    }), 201, 'post journal').item;
    journalId = journal.id;

    // --- create + approve ---------------------------------------------------
    const budget = expect(await call('/api/db/finance/budgets', {
      method: 'POST', session,
      body: { fiscalYearId: year.id, name, notes: 'اختبار آلي', lines: [
        { accountCode: '1000', amount: 1000 },
        { accountCode: '4000', amount: 5000 },
      ] },
    }), 201, 'create budget').item;
    assert.equal(budget.status, 'draft');
    assert.equal(budget.total, 6000);

    const detail = expect(await call(`/api/db/finance/budgets/${budget.id}`, { session }), 200, 'budget detail');
    assert.equal(detail.lines.length, 2);

    const approved = expect(await call(`/api/db/finance/budgets/${budget.id}/approve`, { method: 'POST', session, body: {} }), 200, 'approve').item;
    assert.equal(approved.status, 'approved');
    expect(await call(`/api/db/finance/budgets/${budget.id}/approve`, { method: 'POST', session, body: {} }), 409, 'double approval refused');
    expect(await call(`/api/db/finance/budgets/${budget.id}`, { method: 'DELETE', session }), 409, 'approved budget cannot be deleted');

    // --- variance -----------------------------------------------------------
    const variance = expect(await call(`/api/db/finance/budgets/${budget.id}/variance`, { session }), 200, 'variance');
    const cash = variance.items.find(line => line.account_code === '1000');
    const revenue = variance.items.find(line => line.account_code === '4000');
    assert.ok(cash && revenue, 'budgeted accounts must appear');
    assert.equal(cash.budget, 1000);
    assert.equal(cash.actual >= 200, true);
    assert.equal(cash.variance, Math.round((cash.budget - cash.actual) * 100) / 100);
    assert.equal(revenue.budget, 5000);
    assert.equal(revenue.actual >= 200, true);
    assert.equal(revenue.variance, Math.round((revenue.budget - revenue.actual) * 100) / 100);
    assert.equal(variance.totals.budget, 6000);
    assert.equal(variance.totals.variance, Math.round((variance.totals.budget - variance.totals.actual) * 100) / 100);

    // --- draft can be deleted ----------------------------------------------
    const draft = expect(await call('/api/db/finance/budgets', {
      method: 'POST', session,
      body: { fiscalYearId: year.id, name: `${name}-DRAFT`, lines: [{ accountCode: '5300', amount: 100 }] },
    }), 201, 'create draft').item;
    expect(await call(`/api/db/finance/budgets/${draft.id}`, { method: 'DELETE', session }), 200, 'delete draft');

    const listed = expect(await call('/api/db/finance/budgets', { session }), 200, 'budget list').items;
    assert.ok(listed.some(item => item.id === budget.id && item.status === 'approved'));
  } finally {
    try {
      if (session) {
        await db.query('DELETE FROM budgets WHERE name LIKE $1', [`${name}%`]);
        if (journalId) {
          await db.query('UPDATE journal_entries SET reversed_by=NULL,reversal_of=NULL WHERE id=$1', [journalId]);
          await db.query('DELETE FROM journal_lines WHERE entry_id=$1', [journalId]);
          await db.query('DELETE FROM journal_entries WHERE id=$1', [journalId]);
          await db.query('DELETE FROM audit_events WHERE entity_id=$1', [journalId]);
        }
        await db.query('DELETE FROM audit_events WHERE entity_type=$1 AND metadata->>\'name\' LIKE $2', ['budget', `${name}%`]);
      }
    } catch (cleanupError) {
      console.error('CLEANUP_FAILED', cleanupError.message);
    }
    await db.end();
  }
});
