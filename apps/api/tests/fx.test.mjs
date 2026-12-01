import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';

// Live end-to-end test for multi-currency support (Phase F10): a foreign
// currency, dated rates, a foreign-currency journal and period-end
// revaluation with gain, duplicate guard and reversal.
// Requires the API on API_BASE_URL and a migrated database (migration 048).

const BASE = (process.env.API_BASE_URL || 'http://localhost:4100').replace(/\/$/, '');
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
const YEAR = 2094;
const CURRENCY = 'TST';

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
  `SELECT account_code,debit::float8 AS debit,credit::float8 AS credit,
     foreign_debit::float8 AS foreign_debit,foreign_credit::float8 AS foreign_credit,currency
   FROM journal_lines WHERE entry_id=$1 ORDER BY line_no,id`, [entryId]
)).rows.map(row => ({
  account_code: row.account_code, debit: row.debit, credit: row.credit,
  foreign_debit: row.foreign_debit, foreign_credit: row.foreign_credit, currency: row.currency,
}));

const cleanup = async () => {
  const years = (await db.query('SELECT id FROM fiscal_years WHERE code=$1', [`FY${YEAR}`])).rows.map(row => row.id);
  await db.query(
    `DELETE FROM fx_revaluation_lines WHERE revaluation_id IN
       (SELECT id FROM fx_revaluations WHERE as_of BETWEEN $1::date AND $2::date)`,
    [`${YEAR}-01-01`, `${YEAR}-12-31`]
  );
  await db.query('DELETE FROM fx_revaluations WHERE as_of BETWEEN $1::date AND $2::date',
    [`${YEAR}-01-01`, `${YEAR}-12-31`]);
  await db.query('DELETE FROM exchange_rates WHERE currency=$1', [CURRENCY]);
  await db.query('DELETE FROM currencies WHERE code=$1', [CURRENCY]);
  if (!years.length) return;
  const journals = (await db.query(
    `SELECT je.id FROM journal_entries je JOIN accounting_periods p ON p.id=je.period_id
     WHERE p.fiscal_year_id=ANY($1::uuid[])`, [years]
  )).rows.map(row => row.id);
  if (journals.length) {
    const dependents = (await db.query(
      'SELECT id FROM journal_entries WHERE reversal_of=ANY($1::uuid[]) OR reversed_by=ANY($1::uuid[])',
      [journals]
    )).rows.map(row => row.id);
    const all = [...new Set([...journals, ...dependents])];
    await db.query('UPDATE journal_entries SET reversed_by=NULL,reversal_of=NULL WHERE id=ANY($1::uuid[])', [all]);
    await db.query('DELETE FROM journal_lines WHERE entry_id=ANY($1::uuid[])', [all]);
    await db.query('DELETE FROM journal_entries WHERE id=ANY($1::uuid[])', [all]);
  }
  await db.query('DELETE FROM audit_events WHERE entity_id=ANY($1::uuid[])', [years]);
  await db.query('DELETE FROM fiscal_years WHERE id=ANY($1::uuid[])', [years]);
};

test('multi-currency: dated rates, foreign journal lines, revaluation and reversal', async () => {
  await db.connect();
  let session;
  try {
    const login = await call('/auth/login', { method: 'POST', body: { username: 'admin', password: 'Admin@Mednova2026' } });
    expect(login, 200, 'login');
    session = { cookie: login.cookie, csrf: login.csrf };

    await cleanup();
    expect(await call('/api/db/finance/fiscal-years', {
      method: 'POST', session, body: { year: YEAR, name: `سنة عملات اختبار ${YEAR}` },
    }), 201, 'create fiscal year');

    const currency = expect(await call('/api/db/finance/currencies', {
      method: 'POST', session, body: { code: CURRENCY, nameAr: 'عملة اختبار', symbol: 'T', decimals: 2 },
    }), 201, 'create currency').item;
    assert.equal(currency.code, CURRENCY);

    expect(await call('/api/db/finance/exchange-rates', {
      method: 'POST', session,
      body: { currency: CURRENCY, rate: 500, effectiveDate: `${YEAR}-01-01` },
    }), 201, 'create opening rate');
    expect(await call('/api/db/finance/exchange-rates', {
      method: 'POST', session, body: { currency: CURRENCY, rate: 0, effectiveDate: `${YEAR}-01-01` },
    }), 400, 'refuse invalid rate');

    // Foreign-currency journal: 100 TST receivable at 500 = 50,000 base.
    const entry = expect(await call('/api/db/finance/journal-entries', {
      method: 'POST', session, body: {
        date: `${YEAR}-02-01`, description: `فاتورة بعملة أجنبية ${CURRENCY}`,
        currency: CURRENCY, exchangeRate: 500, lines: [
          { accountCode: '1100', currency: CURRENCY, foreignDebit: 100, exchangeRate: 500 },
          { accountCode: '4000', credit: 50000 },
        ],
      },
    }), 201, 'post foreign journal').item;
    assert.equal(entry.status, 'posted');
    const foreignLines = await journalLines(entry.id);
    assert.equal(foreignLines[0].debit, 50000);
    assert.equal(foreignLines[0].foreign_debit, 100);
    assert.equal(foreignLines[0].currency, CURRENCY);

    expect(await call('/api/db/finance/journal-entries', {
      method: 'POST', session, body: {
        date: `${YEAR}-02-02`, description: 'قيد رصيد أجنبي غير متطابق',
        currency: CURRENCY, exchangeRate: 500, lines: [
          { accountCode: '1100', currency: CURRENCY, foreignDebit: 100, debit: 49000 },
          { accountCode: '4000', credit: 49000 },
        ],
      },
    }), 400, 'refuse mismatched base amount');

    // Revalue at a higher rate: 100 TST now worth 60,000 => 10,000 gain.
    expect(await call('/api/db/finance/exchange-rates', {
      method: 'POST', session, body: { currency: CURRENCY, rate: 600, effectiveDate: `${YEAR}-06-01` },
    }), 201, 'create closing rate');

    const preview = expect(await call('/api/db/finance/fx/revaluations/preview', {
      method: 'POST', session, body: { asOf: `${YEAR}-06-30`, accountCodes: ['1100'] },
    }), 200, 'preview revaluation');
    const position = preview.positions.find(row => row.account_code === '1100' && row.currency === CURRENCY);
    assert.ok(position, 'position present');
    assert.equal(position.foreign_balance, 100);
    assert.equal(position.base_balance, 50000);
    assert.equal(position.rate, 600);
    assert.equal(position.base_after, 60000);
    assert.equal(position.delta, 10000);
    assert.equal(preview.totals.gain, 10000);
    assert.equal(preview.totals.net, 10000);

    const posted = expect(await call('/api/db/finance/fx/revaluations', {
      method: 'POST', session, body: { asOf: `${YEAR}-06-30`, accountCodes: ['1100'], notes: 'إقفال نصف السنة' },
    }), 201, 'post revaluation');
    assert.equal(posted.item.status, 'posted');
    assert.equal(posted.totals.gain, 10000);
    assert.deepEqual(await journalLines(posted.journalEntryId), [
      { account_code: '1100', debit: 10000, credit: 0, foreign_debit: null, foreign_credit: null, currency: 'TST' },
      { account_code: '4300', debit: 0, credit: 10000, foreign_debit: null, foreign_credit: null, currency: null },
    ]);

    expect(await call('/api/db/finance/fx/revaluations', {
      method: 'POST', session, body: { asOf: `${YEAR}-06-30` },
    }), 409, 'duplicate revaluation refused');

    const afterPreview = expect(await call('/api/db/finance/fx/revaluations/preview', {
      method: 'POST', session, body: { asOf: `${YEAR}-06-30`, accountCodes: ['1100'] },
    }), 200, 'preview after posting');
    assert.equal(afterPreview.positions.length, 0);
    assert.equal(afterPreview.totals.net, 0);

    const detail = expect(await call(`/api/db/finance/fx/revaluations/${posted.item.id}`, { session }), 200, 'revaluation detail');
    assert.equal(detail.lines.length, 1);
    assert.equal(detail.lines[0].old_rate, 500);
    assert.equal(detail.lines[0].new_rate, 600);
    assert.equal(detail.lines[0].delta, 10000);

    const reversed = expect(await call(`/api/db/finance/fx/revaluations/${posted.item.id}/reverse`, {
      method: 'POST', session, body: { reason: 'عكس اختباري لإعادة التقييم' },
    }), 200, 'reverse revaluation');
    assert.equal(reversed.item.status, 'reversed');
    assert.deepEqual(await journalLines(reversed.reversalEntryId), [
      { account_code: '1100', debit: 0, credit: 10000, foreign_debit: null, foreign_credit: null, currency: 'TST' },
      { account_code: '4300', debit: 10000, credit: 0, foreign_debit: null, foreign_credit: null, currency: null },
    ]);
    expect(await call(`/api/db/finance/fx/revaluations/${posted.item.id}/reverse`, {
      method: 'POST', session, body: { reason: 'مرة ثانية' },
    }), 409, 'double reversal refused');

    // After the reversal a new revaluation is allowed again.
    const again = expect(await call('/api/db/finance/fx/revaluations', {
      method: 'POST', session, body: { asOf: `${YEAR}-06-30`, accountCodes: ['1100'] },
    }), 201, 'revaluation after reversal');
    assert.equal(again.totals.gain, 10000);

    const rates = expect(await call(`/api/db/finance/exchange-rates?currency=${CURRENCY}`, { session }), 200, 'rate list');
    assert.equal(rates.items[0].effective_date, `${YEAR}-06-01`);
    assert.equal(rates.items[0].rate, 600);
  } finally {
    await cleanup().catch(() => {});
    await db.end();
  }
});
