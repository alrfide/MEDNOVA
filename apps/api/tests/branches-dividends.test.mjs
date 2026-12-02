import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';

// Live end-to-end test for Phase F13: branches, profit centers, journal
// approval workflow and partner dividend distribution.
// Requires the API on API_BASE_URL and a migrated database (migration 050).

const BASE = (process.env.API_BASE_URL || 'http://localhost:4100').replace(/\/$/, '');
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
const YEAR = 2093;
const DOC_DATE = `${YEAR}-05-20`;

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
  'SELECT account_code,debit,credit FROM journal_lines WHERE entry_id=$1 ORDER BY account_code,line_no',
  [entryId]
)).rows.map(line => `${line.account_code}:${Number(line.debit)}/${Number(line.credit)}`);

// Removes a test fiscal year together with its periods, journals, reversals and
// any dividend declaration that references those journals. Ordering matters
// because dividend declarations point at journals and journals point at periods.
async function purgeYear(yearCode) {
  const years = (await db.query('SELECT id FROM fiscal_years WHERE code=$1', [yearCode])).rows.map(row => row.id);
  if (!years.length) return;
  const periods = (await db.query('SELECT id FROM accounting_periods WHERE fiscal_year_id=ANY($1::uuid[])', [years]))
    .rows.map(row => row.id);
  const base = periods.length
    ? (await db.query('SELECT id FROM journal_entries WHERE period_id=ANY($1::uuid[])', [periods])).rows.map(row => row.id)
    : [];
  const reversals = base.length
    ? (await db.query('SELECT id FROM journal_entries WHERE reversal_of=ANY($1::uuid[])', [base])).rows.map(row => row.id)
    : [];
  const journals = [...new Set([...base, ...reversals])];
  const declarations = (await db.query(
    `SELECT id FROM dividend_declarations
     WHERE notes LIKE 'TEST-F13-%' OR journal_entry_id=ANY($1::uuid[]) OR payment_journal_id=ANY($1::uuid[])`,
    [journals.length ? journals : [randomUUID()]]
  )).rows.map(row => row.id);
  if (journals.length) {
    await db.query('UPDATE journal_entries SET reversed_by=NULL,reversal_of=NULL WHERE id=ANY($1::uuid[])', [journals]);
  }
  if (declarations.length) {
    await db.query('DELETE FROM dividend_lines WHERE declaration_id=ANY($1::uuid[])', [declarations]);
    await db.query('DELETE FROM dividend_declarations WHERE id=ANY($1::uuid[])', [declarations]);
  }
  if (journals.length) {
    await db.query('DELETE FROM journal_lines WHERE entry_id=ANY($1::uuid[])', [journals]);
    await db.query('DELETE FROM journal_entries WHERE id=ANY($1::uuid[])', [journals]);
  }
  if (periods.length) await db.query('DELETE FROM accounting_periods WHERE id=ANY($1::uuid[])', [periods]);
  await db.query('DELETE FROM fiscal_years WHERE id=ANY($1::uuid[])', [years]);
}

test('branches, profit centers, approvals and dividends', async () => {
  const suffix = randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase();
  const branchCode = `BR-T${suffix.slice(0, 5)}`;
  const pcCode = `PC-T${suffix.slice(0, 5)}`;
  const partnerCode = `PT-${suffix.slice(0, 6)}`;
  const yearCode = `FY${YEAR}`;
  const created = { branchId: null, pcId: null, partnerIds: [], yearId: null, dividendId: null, approvalIds: [] };

  await db.connect();
  let session;
  try {
    const login = await call('/auth/login', { method: 'POST', body: { username: 'admin', password: 'Admin@Mednova2026' } });
    expect(login, 200, 'login');
    session = { cookie: login.cookie, csrf: login.csrf };

    // cleanup leftovers from a previous failed run
    await purgeYear(yearCode);
    await db.query('DELETE FROM partners WHERE code LIKE $1', [`${partnerCode}%`]);
    await db.query('DELETE FROM approval_requests WHERE notes LIKE $1', [`TEST-F13-${suffix}%`]);
    await db.query('DELETE FROM branches WHERE code=$1', [branchCode]);
    await db.query('DELETE FROM profit_centers WHERE code=$1', [pcCode]);

    const year = expect(await call('/api/db/finance/fiscal-years', {
      method: 'POST', session, body: { year: YEAR, name: `سنة اختبار الفروع ${suffix}` },
    }), 201, 'create fiscal year').item;
    created.yearId = year.id;

    // --- branches and profit centers ---------------------------------------
    const branch = expect(await call('/api/db/finance/branches', {
      method: 'POST', session, body: { code: branchCode, name: `فرع اختبار ${suffix}`, phone: '000000' },
    }), 201, 'create branch').item;
    created.branchId = branch.id;
    assert.equal(branch.code, branchCode);

    const pc = expect(await call('/api/db/finance/profit-centers', {
      method: 'POST', session, body: { code: pcCode, name: `مركز اختبار ${suffix}` },
    }), 201, 'create profit center').item;
    created.pcId = pc.id;

    expect(await call('/api/db/finance/branches', {
      method: 'POST', session, body: { code: branchCode, name: 'مكرر' },
    }), 409, 'duplicate branch rejected');

    const branchList = expect(await call('/api/db/finance/branches', { session }), 200, 'list branches').items;
    assert.ok(branchList.some(row => row.id === branch.id));

    // --- draft journal with branch and profit center ------------------------
    const draft = expect(await call('/api/db/finance/journal-entries', {
      method: 'POST', session, body: {
        date: DOC_DATE, description: `قيد فروع ${suffix}`, voucherType: 'manual', status: 'draft',
        branchId: branch.id,
        lines: [
          { accountCode: '5100', debit: 300, memo: 'مصروف فرع', profitCenterId: pc.id },
          { accountCode: '1000', credit: 300, memo: 'صندوق', profitCenterId: pc.id },
        ],
      },
    }), 201, 'create draft journal');
    const draftId = draft.item?.id || draft.id;
    assert.ok(draftId);

    const listed = expect(await call('/api/db/finance/journal-entries?status=draft&limit=200', { session }), 200, 'list journals').items;
    const listedDraft = listed.find(row => row.id === draftId);
    assert.ok(listedDraft, 'draft appears in list');
    assert.equal(listedDraft.branch_id, branch.id);

    const detail = expect(await call(`/api/db/finance/journal-entries/${draftId}`, { session }), 200, 'journal detail');
    assert.equal(detail.item.branch_id, branch.id);
    assert.ok((detail.lines || []).every(line => line.profit_center_id === pc.id));
    assert.ok((detail.lines || []).every(line => line.profit_center_name));

    // --- approval workflow --------------------------------------------------
    const request = expect(await call('/api/db/finance/approvals', {
      method: 'POST', session, body: { journalEntryId: draftId, notes: `TEST-F13-${suffix}` },
    }), 201, 'request approval').item;
    created.approvalIds.push(request.id);

    expect(await call('/api/db/finance/approvals', {
      method: 'POST', session, body: { journalEntryId: draftId, notes: `TEST-F13-${suffix}` },
    }), 409, 'duplicate pending approval rejected');

    const approved = expect(await call(`/api/db/finance/approvals/${request.id}/approve`, {
      method: 'POST', session, body: {},
    }), 200, 'approve').item;
    assert.equal(approved.request.status, 'approved');

    const posted = (await db.query('SELECT status,posted_at,approved_by FROM journal_entries WHERE id=$1', [draftId])).rows[0];
    assert.equal(posted.status, 'posted');
    assert.ok(posted.posted_at);
    assert.ok(posted.approved_by);

    expect(await call(`/api/db/finance/approvals/${request.id}/approve`, {
      method: 'POST', session, body: {},
    }), 409, 'approval cannot be decided twice');

    // rejected draft stays a draft
    const draft2 = expect(await call('/api/db/finance/journal-entries', {
      method: 'POST', session, body: {
        date: DOC_DATE, description: `قيد مرفوض ${suffix}`, voucherType: 'manual', status: 'draft',
        branchId: branch.id,
        lines: [
          { accountCode: '5100', debit: 50, memo: 'مصروف' },
          { accountCode: '1000', credit: 50, memo: 'صندوق' },
        ],
      },
    }), 201, 'create second draft');
    const draft2Id = draft2.item?.id || draft2.id;
    const request2 = expect(await call('/api/db/finance/approvals', {
      method: 'POST', session, body: { journalEntryId: draft2Id, notes: `TEST-F13-${suffix}` },
    }), 201, 'request second approval').item;
    created.approvalIds.push(request2.id);
    expect(await call(`/api/db/finance/approvals/${request2.id}/reject`, {
      method: 'POST', session, body: { reason: 'مستند ناقص' },
    }), 200, 'reject');
    assert.equal((await db.query('SELECT status FROM journal_entries WHERE id=$1', [draft2Id])).rows[0].status, 'draft');

    // --- analytical reports -------------------------------------------------
    const branchReport = expect(await call(
      `/api/db/finance/reports/branches?from=${DOC_DATE}&to=${DOC_DATE}`, { session }
    ), 200, 'branch report');
    const branchRow = branchReport.rows.find(row => row.key === branch.id);
    assert.ok(branchRow, 'branch appears in report');
    assert.equal(branchRow.expenses, 300);

    const pcReport = expect(await call(
      `/api/db/finance/reports/profit-centers?from=${DOC_DATE}&to=${DOC_DATE}`, { session }
    ), 200, 'profit center report');
    const pcRow = pcReport.rows.find(row => row.key === pc.id);
    assert.ok(pcRow, 'profit center appears in report');
    assert.equal(pcRow.expenses, 300);

    // --- partners and dividends --------------------------------------------
    const partnerA = expect(await call('/api/db/finance/partners', {
      method: 'POST', session, body: { code: `${partnerCode}A`, name: `شريك أ ${suffix}`, sharePercent: 60 },
    }), 201, 'create partner A').item;
    const partnerB = expect(await call('/api/db/finance/partners', {
      method: 'POST', session, body: { code: `${partnerCode}B`, name: `شريك ب ${suffix}`, sharePercent: 40 },
    }), 201, 'create partner B').item;
    created.partnerIds.push(partnerA.id, partnerB.id);

    const dividend = expect(await call('/api/db/finance/dividends', {
      method: 'POST', session, body: {
        declarationDate: DOC_DATE, fiscalYearId: year.id, paymentAccountCode: '1010',
        notes: `TEST-F13-${suffix}`, lines: [
          { partnerId: partnerA.id, amount: 600 },
          { partnerId: partnerB.id, amount: 400 },
        ],
      },
    }), 201, 'create dividend').item;
    created.dividendId = dividend.id;
    assert.equal(dividend.total_amount, 1000);
    assert.equal(dividend.status, 'draft');

    expect(await call('/api/db/finance/dividends', {
      method: 'POST', session, body: {
        declarationDate: DOC_DATE, notes: `TEST-F13-${suffix}`, lines: [
          { partnerId: partnerA.id, amount: 100 },
          { partnerId: partnerA.id, amount: 100 },
        ],
      },
    }), 400, 'duplicate partner rejected');

    const dividendDetail = expect(await call(`/api/db/finance/dividends/${dividend.id}`, { session }), 200, 'dividend detail');
    assert.equal(dividendDetail.lines.length, 2);

    const postedDividend = expect(await call(`/api/db/finance/dividends/${dividend.id}/post`, {
      method: 'POST', session, body: {},
    }), 201, 'post dividend').item;
    assert.equal(postedDividend.status, 'posted');
    assert.deepEqual(await journalLines(postedDividend.journal_entry_id), ['2260:0/1000', '3200:1000/0']);

    const report = expect(await call(`/api/db/finance/dividends/report?fiscalYearId=${year.id}`, { session }), 200, 'dividend report');
    assert.equal(report.totals.declared, 1000);
    assert.equal(report.totals.paid, 0);

    const paidDividend = expect(await call(`/api/db/finance/dividends/${dividend.id}/pay`, {
      method: 'POST', session, body: { date: DOC_DATE, method: 'bank' },
    }), 201, 'pay dividend').item;
    assert.equal(paidDividend.status, 'paid');
    assert.deepEqual(await journalLines(paidDividend.payment_journal_id), ['1010:0/1000', '2260:1000/0']);

    const reportPaid = expect(await call(`/api/db/finance/dividends/report?fiscalYearId=${year.id}`, { session }), 200, 'paid report');
    assert.equal(reportPaid.totals.paid, 1000);
    assert.equal(reportPaid.totals.outstanding, 0);

    const cancelled = expect(await call(`/api/db/finance/dividends/${dividend.id}/cancel`, {
      method: 'POST', session, body: { reason: 'اختبار إلغاء' },
    }), 200, 'cancel dividend').item;
    assert.equal(cancelled.status, 'cancelled');
    assert.ok(cancelled.reversal_entry_id);

    const reversalCount = (await db.query(
      "SELECT COUNT(*)::int AS n FROM journal_entries WHERE source_type='reversal' AND source_id=ANY($1::uuid[])",
      [[postedDividend.journal_entry_id, paidDividend.payment_journal_id]]
    )).rows[0].n;
    assert.equal(reversalCount, 2);
  } finally {
    try {
      const sourceIds = [created.dividendId, created.yearId, created.branchId, created.pcId,
        ...created.partnerIds, ...created.approvalIds].filter(Boolean);
      await db.query('DELETE FROM approval_requests WHERE id=ANY($1::uuid[])',
        [created.approvalIds.length ? created.approvalIds : [randomUUID()]]);
      // purgeYear removes dividend declarations, journals, reversals, periods and
      // the fiscal year in dependency order.
      await purgeYear(yearCode);
      if (created.partnerIds.length) {
        await db.query('DELETE FROM partners WHERE id=ANY($1::uuid[])', [created.partnerIds]);
      }
      if (created.branchId) await db.query('DELETE FROM branches WHERE id=$1', [created.branchId]);
      if (created.pcId) await db.query('DELETE FROM profit_centers WHERE id=$1', [created.pcId]);
      await db.query('DELETE FROM audit_events WHERE entity_id=ANY($1::uuid[])',
        [sourceIds.length ? sourceIds : [randomUUID()]]);
    } catch (error) {
      console.error('cleanup failed', error.message);
    }
    await db.end();
  }
});
