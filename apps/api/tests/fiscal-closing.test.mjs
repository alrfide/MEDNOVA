import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';

// Live end-to-end test for year-end closing (Phase F5): preview revenue and
// expense balances, post the closing entry to retained earnings, close periods,
// refuse a second close and reopen with a reversal. Requires the API on
// API_BASE_URL and a migrated database (migration 044 applied).

const BASE = (process.env.API_BASE_URL || 'http://localhost:4100').replace(/\/$/, '');
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
const YEAR = 2099;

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

test('year-end closing: preview, closing entry, period lock and reopen', async () => {
  const suffix = randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase();
  const manualDescription = `TEST-CLOSE-MANUAL-${suffix}`;
  const yearIds = [];
  const journalIds = [];

  await db.connect();
  let session;
  try {
    const login = await call('/auth/login', { method: 'POST', body: { username: 'admin', password: 'Admin@Mednova2026' } });
    expect(login, 200, 'login');
    session = { cookie: login.cookie, csrf: login.csrf };

    // Clean any leftover test year from an interrupted run.
    await db.query(
      `DELETE FROM fiscal_year_closings WHERE fiscal_year_id IN (SELECT id FROM fiscal_years WHERE code=$1)`, [`FY${YEAR}`]
    );
    await db.query(
      `UPDATE journal_entries SET reversed_by=NULL,reversal_of=NULL WHERE period_id IN (
         SELECT p.id FROM accounting_periods p JOIN fiscal_years fy ON fy.id=p.fiscal_year_id WHERE fy.code=$1)`, [`FY${YEAR}`]
    );
    await db.query(
      `DELETE FROM journal_lines WHERE entry_id IN (
         SELECT je.id FROM journal_entries je JOIN accounting_periods p ON p.id=je.period_id
         JOIN fiscal_years fy ON fy.id=p.fiscal_year_id WHERE fy.code=$1)`, [`FY${YEAR}`]
    );
    await db.query(
      `DELETE FROM journal_entries WHERE period_id IN (
         SELECT p.id FROM accounting_periods p JOIN fiscal_years fy ON fy.id=p.fiscal_year_id WHERE fy.code=$1)`, [`FY${YEAR}`]
    );
    await db.query("DELETE FROM fiscal_years WHERE code=$1", [`FY${YEAR}`]);

    const year = expect(await call('/api/db/finance/fiscal-years', {
      method: 'POST', session, body: { year: YEAR, name: `سنة اختبار ${suffix}` },
    }), 201, 'create fiscal year').item;
    yearIds.push(year.id);
    assert.equal(year.status, 'open');

    const manual = expect(await call('/api/db/finance/journal-entries', {
      method: 'POST', session,
      body: {
        date: `${YEAR}-06-15`, description: manualDescription, voucherType: 'manual', status: 'posted',
        lines: [
          { accountCode: '1100', debit: 1000 },
          { accountCode: '4000', credit: 1000 },
          { accountCode: '5000', debit: 300 },
          { accountCode: '1000', credit: 300 },
        ],
      },
    }), 201, 'post manual journal').item;
    journalIds.push(manual.id);

    // --- preview ------------------------------------------------------------
    const preview = expect(await call(`/api/db/finance/fiscal-years/${year.id}/closing`, { session }), 200, 'preview');
    assert.equal(preview.year.status, 'open');
    assert.equal(preview.year.starts_on, `${YEAR}-01-01`);
    assert.equal(preview.year.ends_on, `${YEAR}-12-31`);
    assert.equal(preview.totals.revenue, 1000);
    assert.equal(preview.totals.expense, 300);
    assert.equal(preview.totals.net_profit, 700);
    assert.equal(preview.closing, null);
    assert.equal(preview.draft_entries, 0);

    // --- close --------------------------------------------------------------
    const closed = expect(await call(`/api/db/finance/fiscal-years/${year.id}/close-year`, {
      method: 'POST', session, body: {},
    }), 201, 'close year').item;
    assert.equal(closed.closing.revenue_total, 1000);
    assert.equal(closed.closing.expense_total, 300);
    assert.equal(closed.closing.net_profit, 700);
    assert.ok(closed.closing.journal_entry_id, 'closing journal is posted');
    journalIds.push(closed.closing.journal_entry_id);

    const lines = (await db.query(
      'SELECT account_code,debit,credit FROM journal_lines WHERE entry_id=$1 ORDER BY account_code',
      [closed.closing.journal_entry_id]
    )).rows.map(line => `${line.account_code}:${Number(line.debit)}/${Number(line.credit)}`);
    assert.deepEqual(lines, ['3100:0/700', '4000:1000/0', '5000:0/300']);

    const closedPreview = expect(await call(`/api/db/finance/fiscal-years/${year.id}/closing`, { session }), 200, 'closed preview');
    assert.equal(closedPreview.year.status, 'closed');
    assert.ok(closedPreview.closing?.id);
    assert.equal(closedPreview.closing.net_profit, 700);

    const periods = (await db.query('SELECT status FROM accounting_periods WHERE fiscal_year_id=$1', [year.id])).rows;
    assert.equal(periods.length, 12);
    assert.equal(periods.every(row => row.status === 'closed'), true);

    expect(await call(`/api/db/finance/fiscal-years/${year.id}/close-year`, {
      method: 'POST', session, body: {},
    }), 409, 'second close refused');

    // --- reopen -------------------------------------------------------------
    const reopened = expect(await call(`/api/db/finance/fiscal-years/${year.id}/reopen-year`, {
      method: 'POST', session, body: { reason: 'اختبار إعادة الفتح' },
    }), 200, 'reopen year').item;
    assert.ok(reopened.reversalJournalId, 'reversal journal is posted');
    journalIds.push(reopened.reversalJournalId);

    const afterReopen = expect(await call(`/api/db/finance/fiscal-years/${year.id}/closing`, { session }), 200, 'after reopen');
    assert.equal(afterReopen.year.status, 'open');
    assert.equal(afterReopen.closing, null);
    const reopenedPeriods = (await db.query('SELECT status FROM accounting_periods WHERE fiscal_year_id=$1', [year.id])).rows;
    assert.equal(reopenedPeriods.every(row => row.status === 'open'), true);

    const reversal = (await db.query(
      'SELECT status,reversal_of FROM journal_entries WHERE id=$1', [reopened.reversalJournalId]
    )).rows[0];
    assert.equal(reversal.status, 'posted');
    assert.equal(reversal.reversal_of, closed.closing.journal_entry_id);

    // --- close again with a fresh row --------------------------------------
    const reclosed = expect(await call(`/api/db/finance/fiscal-years/${year.id}/close-year`, {
      method: 'POST', session, body: {},
    }), 201, 'reclose year').item;
    journalIds.push(reclosed.closing.journal_entry_id);
    assert.notEqual(reclosed.closing.id, closed.closing.id);
  } finally {
    try {
      if (session) {
        const years = yearIds.length ? yearIds : (await db.query('SELECT id FROM fiscal_years WHERE code=$1', [`FY${YEAR}`])).rows.map(row => row.id);
        const closingJournalIds = (await db.query(
          `SELECT journal_entry_id FROM fiscal_year_closings WHERE fiscal_year_id=ANY($1::uuid[])
           UNION SELECT reversal_journal_id FROM fiscal_year_closings WHERE fiscal_year_id=ANY($1::uuid[])`,
          [years]
        )).rows.map(row => row.journal_entry_id).filter(Boolean);
        const allJournals = [...new Set([...journalIds, ...closingJournalIds])];
        if (years.length) {
          await db.query('DELETE FROM fiscal_year_closings WHERE fiscal_year_id=ANY($1::uuid[])', [years]);
        }
        if (allJournals.length) {
          await db.query('UPDATE journal_entries SET reversed_by=NULL,reversal_of=NULL WHERE id=ANY($1::uuid[])', [allJournals]);
          await db.query('DELETE FROM journal_lines WHERE entry_id=ANY($1::uuid[])', [allJournals]);
          await db.query('DELETE FROM journal_entries WHERE id=ANY($1::uuid[])', [allJournals]);
          await db.query('DELETE FROM audit_events WHERE entity_id=ANY($1::uuid[])', [allJournals]);
        }
        if (years.length) {
          await db.query('DELETE FROM audit_events WHERE entity_id=ANY($1::uuid[])', [years]);
          await db.query('DELETE FROM fiscal_years WHERE id=ANY($1::uuid[])', [years]);
        }
      }
    } catch (cleanupError) {
      console.error('CLEANUP_FAILED', cleanupError.message);
    }
    await db.end();
  }
});
