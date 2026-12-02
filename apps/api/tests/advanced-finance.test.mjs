import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';

// Live end-to-end test for Phase F12: employee advances with payroll
// installments, employer social insurance and end-of-service accrual, asset
// transfers/maintenance, and supplier withholding tax with remittance.
// Requires the API on API_BASE_URL and a migrated database (migration 049).

const BASE = (process.env.API_BASE_URL || 'http://localhost:4100').replace(/\/$/, '');
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
const YEAR = 2092;
const DOC_DATE = `${YEAR}-06-15`;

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

const cleanup = async ({ yearCode, employeeCode, assetId, organizationId, whtCode }) => {
  const years = (await db.query('SELECT id FROM fiscal_years WHERE code=$1', [yearCode])).rows.map(row => row.id);
  const runIds = years.length
    ? (await db.query('SELECT id FROM payroll_runs WHERE fiscal_year_id=ANY($1::uuid[])', [years])).rows.map(row => row.id)
    : [];
  const loanIds = (await db.query(
    'SELECT id FROM employee_loans WHERE employee_id IN (SELECT id FROM employees WHERE code LIKE $1)', [employeeCode]
  )).rows.map(row => row.id);
  const certificateIds = (await db.query(
    'SELECT id FROM wht_certificates WHERE organization_id=$1', [organizationId || randomUUID()]
  )).rows.map(row => row.id);
  const remittanceIds = (await db.query(
    'SELECT id FROM wht_remittances WHERE period_start >= $1::date AND period_end <= $2::date',
    [`${YEAR}-01-01`, `${YEAR}-12-31`]
  )).rows.map(row => row.id);
  const maintenanceIds = assetId
    ? (await db.query('SELECT id FROM asset_maintenance WHERE asset_id=$1', [assetId])).rows.map(row => row.id)
    : [];

  await db.query('DELETE FROM wht_certificates WHERE id=ANY($1::uuid[])', [certificateIds]);
  await db.query('DELETE FROM wht_remittances WHERE id=ANY($1::uuid[])', [remittanceIds]);
  if (organizationId) {
    await db.query('DELETE FROM supplier_tax_profiles WHERE organization_id=$1', [organizationId]);
    await db.query('DELETE FROM payments WHERE invoice_id IN (SELECT id FROM invoices WHERE organization_id=$1)', [organizationId]);
    await db.query('DELETE FROM invoices WHERE organization_id=$1', [organizationId]);
    await db.query('DELETE FROM organizations WHERE id=$1', [organizationId]);
  }
  if (whtCode) await db.query('DELETE FROM withholding_tax_codes WHERE code=$1', [whtCode]);
  if (assetId) {
    await db.query('DELETE FROM asset_maintenance WHERE asset_id=$1', [assetId]);
    await db.query('DELETE FROM asset_transfers WHERE asset_id=$1', [assetId]);
    await db.query('DELETE FROM asset_disposals WHERE asset_id=$1', [assetId]);
    await db.query('DELETE FROM fixed_assets WHERE id=$1', [assetId]);
  }
  if (loanIds.length) await db.query('DELETE FROM employee_loans WHERE id=ANY($1::uuid[])', [loanIds]);
  if (years.length) await db.query('DELETE FROM payroll_runs WHERE fiscal_year_id=ANY($1::uuid[])', [years]);
  await db.query('DELETE FROM employees WHERE code LIKE $1', [employeeCode]);

  const sourceIds = [...new Set([
    ...loanIds, ...certificateIds, ...remittanceIds, ...maintenanceIds, ...runIds,
    ...(assetId ? [assetId] : []), ...years,
  ])];
  const baseJournalIds = sourceIds.length
    ? (await db.query('SELECT id FROM journal_entries WHERE source_id=ANY($1::uuid[])', [sourceIds])).rows.map(row => row.id)
    : [];
  const reversalIds = baseJournalIds.length
    ? (await db.query('SELECT id FROM journal_entries WHERE reversal_of=ANY($1::uuid[])', [baseJournalIds])).rows.map(row => row.id)
    : [];
  const journalIds = [...new Set([...baseJournalIds, ...reversalIds])];
  if (journalIds.length) {
    await db.query('UPDATE journal_entries SET reversed_by=NULL,reversal_of=NULL WHERE id=ANY($1::uuid[])', [journalIds]);
    await db.query('DELETE FROM journal_lines WHERE entry_id=ANY($1::uuid[])', [journalIds]);
    await db.query('DELETE FROM journal_entries WHERE id=ANY($1::uuid[])', [journalIds]);
  }
  await db.query('DELETE FROM audit_events WHERE entity_id=ANY($1::uuid[])',
    [[...loanIds, ...certificateIds, ...remittanceIds, ...maintenanceIds, ...runIds, ...years, ...(assetId ? [assetId] : [])]]);
  if (years.length) await db.query('DELETE FROM fiscal_years WHERE id=ANY($1::uuid[])', [years]);
};

test('advanced finance: loans, employer contributions, asset movement and withholding tax', async () => {
  const suffix = randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase();
  const employeeCode = `TEST-F12-${suffix}`;
  const whtCode = `WHT${suffix.slice(0, 4)}`;
  const created = { assetId: null, organizationId: null };
  const journalIds = [];

  await db.connect();
  let session;
  try {
    const login = await call('/auth/login', { method: 'POST', body: { username: 'admin', password: 'Admin@Mednova2026' } });
    expect(login, 200, 'login');
    session = { cookie: login.cookie, csrf: login.csrf };

    await cleanup({ yearCode: `FY${YEAR}`, employeeCode: `TEST-F12-%`, organizationId: null, whtCode: null });

    const year = expect(await call('/api/db/finance/fiscal-years', {
      method: 'POST', session, body: { year: YEAR, name: `سنة اختبار متقدم ${suffix}` },
    }), 201, 'create fiscal year').item;

    // --- payroll settings ---------------------------------------------------
    const settings = expect(await call('/api/db/finance/payroll/settings', {
      method: 'PUT', session, body: { employeeSocialRate: 0.05, employerSocialRate: 0.1, eosRate: 0.05 },
    }), 200, 'save payroll settings').item;
    assert.equal(settings.employeeSocialRate, 0.05);

    const employee = expect(await call('/api/db/finance/employees', {
      method: 'POST', session, body: {
        code: employeeCode, fullName: `موظف متقدم ${suffix}`, jobTitle: 'فني',
        department: 'العمليات', hireDate: `${YEAR}-01-01`, baseSalary: 1000, allowances: 0,
      },
    }), 201, 'create employee').item;

    // --- employee advance ---------------------------------------------------
    const loan = expect(await call('/api/db/finance/employee-loans', {
      method: 'POST', session, body: {
        employeeId: employee.id, principal: 1200, installmentAmount: 200,
        startDate: `${YEAR}-01-10`, paymentAccountCode: '1010', notes: `TEST-F12-${suffix}`,
      },
    }), 201, 'create loan').item;
    assert.equal(loan.balance, 1200);
    assert.equal(loan.status, 'active');
    journalIds.push(loan.journal_entry_id);
    assert.deepEqual(await journalLines(loan.journal_entry_id), ['1010:0/1200', '1150:1200/0']);

    // --- payroll run with auto social + loan installment --------------------
    const run = expect(await call('/api/db/finance/payroll-runs', {
      method: 'POST', session, body: { fiscalYearId: year.id, periodMonth: 6 },
    }), 201, 'create payroll run').item;
    assert.equal(run.gross_total, 1000);
    assert.equal(run.loan_total, 200);
    assert.equal(run.employer_social_total, 100);
    assert.equal(run.eos_total, 50);
    assert.equal(run.deductions_total, 250);
    assert.equal(run.net_total, 750);

    const detail = expect(await call(`/api/db/finance/payroll-runs/${run.id}`, { session }), 200, 'run detail');
    assert.equal(detail.lines[0].social_insurance, 50);
    assert.equal(detail.lines[0].loan_deduction, 200);
    assert.equal(detail.lines[0].employer_social, 100);
    assert.equal(detail.lines[0].eos_accrual, 50);

    const approved = expect(await call(`/api/db/finance/payroll-runs/${run.id}/approve`, {
      method: 'POST', session, body: {},
    }), 201, 'approve run').item;
    journalIds.push(approved.journalEntryId);
    assert.deepEqual(await journalLines(approved.journalEntryId), [
      '1150:0/200', '2150:0/750', '2160:0/150', '2180:0/50', '5200:1000/0', '5250:100/0', '5260:50/0',
    ]);

    const loanAfter = expect(await call(`/api/db/finance/employee-loans/${loan.id}`, { session }), 200, 'loan after payroll').item;
    assert.equal(loanAfter.balance, 1000);
    const installments = expect(await call(`/api/db/finance/employee-loans/${loan.id}`, { session }), 200, 'loan detail').installments;
    assert.equal(installments.length, 1);
    assert.equal(installments[0].amount, 200);
    assert.equal(installments[0].payroll_run_id, run.id);

    const payslip = expect(await call(
      `/api/db/finance/payroll-runs/${run.id}/payslips/${detail.lines[0].id}`, { session }
    ), 200, 'payslip');
    assert.equal(payslip.item.net_pay, 750);
    assert.equal(payslip.item.employer_social, 100);
    assert.equal(payslip.ytd.gross, 1000);
    assert.equal(payslip.ytd.net, 750);
    assert.equal(payslip.ytd.loan, 200);

    const paid = expect(await call(`/api/db/finance/payroll-runs/${run.id}/pay`, {
      method: 'POST', session, body: { method: 'bank' },
    }), 201, 'pay run').item;
    journalIds.push(paid.journalEntryId);
    assert.deepEqual(await journalLines(paid.journalEntryId), ['1010:0/750', '2150:750/0']);

    // --- asset transfer + maintenance --------------------------------------
    const categories = expect(await call('/api/db/finance/asset-categories', { session }), 200, 'asset categories').items;
    const category = categories.find(item => item.code === 'IT') || categories[0];
    const center = expect(await call('/api/db/finance/cost-centers', {
      method: 'POST', session, body: { code: `CC-${suffix}`, name: `مركز اختبار ${suffix}` },
    }), 201, 'create cost center').item;
    const asset = expect(await call('/api/db/finance/fixed-assets', {
      method: 'POST', session, body: {
        code: `TEST-F12-FA-${suffix}`, name: `أصل متقدم ${suffix}`, categoryId: category.id,
        acquisitionDate: `${YEAR}-06-01`, cost: 1200, salvageValue: 0, usefulLifeMonths: 24,
        paymentAccountCode: '1010',
      },
    }), 201, 'create asset').item;
    created.assetId = asset.id;
    journalIds.push((await db.query("SELECT id FROM journal_entries WHERE source_type='fixed_asset' AND source_id=$1", [asset.id])).rows[0].id);

    const transfer = expect(await call(`/api/db/finance/fixed-assets/${asset.id}/transfer`, {
      method: 'POST', session, body: { toCostCenterId: center.id, transferDate: `${YEAR}-06-10`, notes: 'نقل اختبار' },
    }), 201, 'transfer asset').item;
    assert.equal(transfer.to_cost_center_id, center.id);

    const maintenance = expect(await call(`/api/db/finance/fixed-assets/${asset.id}/maintenance`, {
      method: 'POST', session, body: {
        maintenanceDate: `${YEAR}-06-12`, description: 'صيانة دورية', cost: 100,
        expenseAccountCode: '5100', paymentAccountCode: '1010',
      },
    }), 201, 'asset maintenance').item;
    journalIds.push(maintenance.journal_entry_id);
    assert.deepEqual(await journalLines(maintenance.journal_entry_id), ['1010:0/100', '5100:100/0']);

    const assetDetail = expect(await call(`/api/db/finance/fixed-assets/${asset.id}`, { session }), 200, 'asset detail');
    assert.equal(assetDetail.transfers.length, 1);
    assert.equal(assetDetail.maintenance.length, 1);
    assert.equal(assetDetail.maintenance[0].cost, 100);

    const csv = await call('/api/db/finance/fixed-assets/export.csv', { session });
    assert.equal(csv.status, 200);
    assert.match(String(csv.data), /TEST-F12-FA-/);

    // --- withholding tax ----------------------------------------------------
    const code = expect(await call('/api/db/finance/wht/codes', {
      method: 'POST', session, body: { code: whtCode, name: `استقطاع اختبار ${suffix}`, rate: 0.05 },
    }), 201, 'create wht code').item;
    assert.equal(code.rate, 0.05);

    const organization = (await db.query(
      `INSERT INTO organizations(name,type,registration_no,tax_no)
       VALUES($1,'supplier',$2,$3) RETURNING *`,
      [`مورد اختبار ${suffix}`, `REG-${suffix}`, `TAX-${suffix}`]
    )).rows[0];
    created.organizationId = organization.id;
    const invoice = (await db.query(
      `INSERT INTO invoices(invoice_no,organization_id,tenant_id,type,total,paid,status,issued_at)
       VALUES($1,$2,$2,'purchase',1000,0,'unpaid',$3) RETURNING *`,
      [`TEST-F12-INV-${suffix}`, organization.id, `${YEAR}-06-15`]
    )).rows[0];

    const certificate = expect(await call('/api/db/finance/wht/certificates', {
      method: 'POST', session, body: {
        organizationId: organization.id, invoiceId: invoice.id, certificateDate: DOC_DATE,
        baseAmount: 1000, whtCode, notes: `TEST-F12-${suffix}`,
      },
    }), 201, 'create certificate').item;
    assert.equal(certificate.wht_amount, 50);
    assert.equal(certificate.status, 'draft');

    const posted = expect(await call(`/api/db/finance/wht/certificates/${certificate.id}/post`, {
      method: 'POST', session, body: {},
    }), 201, 'post certificate').item;
    journalIds.push(posted.journal_entry_id);
    assert.deepEqual(await journalLines(posted.journal_entry_id), ['2000:50/0', '2250:0/50']);

    expect(await call(`/api/db/finance/wht/certificates/${certificate.id}/cancel`, {
      method: 'POST', session, body: { reason: 'should fail after posting and before remittance' },
    }), 200, 'cancel posted certificate creates reversal');
    const cancelled = expect(await call(`/api/db/finance/wht/certificates?from=${YEAR}-01-01&to=${YEAR}-12-31`, {
      session,
    }), 200, 'list certificates').items.find(item => item.id === certificate.id);
    assert.equal(cancelled.status, 'cancelled');

    // A second certificate is the one that gets remitted.
    const second = expect(await call('/api/db/finance/wht/certificates', {
      method: 'POST', session, body: {
        organizationId: organization.id, invoiceId: invoice.id, certificateDate: DOC_DATE,
        baseAmount: 1000, whtCode, notes: `TEST-F12-${suffix}-2`,
      },
    }), 201, 'create second certificate').item;
    const secondPosted = expect(await call(`/api/db/finance/wht/certificates/${second.id}/post`, {
      method: 'POST', session, body: {},
    }), 201, 'post second certificate').item;
    journalIds.push(secondPosted.journal_entry_id);

    const report = expect(await call(`/api/db/finance/wht/report?from=${YEAR}-06-01&to=${YEAR}-06-30`, { session }), 200, 'wht report');
    assert.equal(report.totals.posted_amount, 50);
    assert.equal(report.totals.outstanding, 50);

    const remittance = expect(await call('/api/db/finance/wht/remittances', {
      method: 'POST', session, body: {
        periodStart: `${YEAR}-06-01`, periodEnd: `${YEAR}-06-30`, paymentAccountCode: '1010',
      },
    }), 201, 'create remittance').item;
    assert.equal(remittance.amount, 50);

    const paidRemittance = expect(await call(`/api/db/finance/wht/remittances/${remittance.id}/pay`, {
      method: 'POST', session, body: { date: `${YEAR}-06-30`, method: 'bank' },
    }), 201, 'pay remittance').item;
    journalIds.push(paidRemittance.journal_entry_id);
    assert.deepEqual(await journalLines(paidRemittance.journal_entry_id), ['1010:0/50', '2250:50/0']);

    const finalReport = expect(await call(`/api/db/finance/wht/report?from=${YEAR}-06-01&to=${YEAR}-06-30`, { session }), 200, 'final wht report');
    assert.equal(finalReport.totals.outstanding, 0);
    assert.equal(finalReport.totals.remitted_amount, 50);

    // Remitted certificates cannot be cancelled, and paid remittances cannot be deleted.
    expect(await call(`/api/db/finance/wht/certificates/${second.id}/cancel`, {
      method: 'POST', session, body: { reason: 'already remitted' },
    }), 409, 'remitted certificate cannot be cancelled');
    expect(await call(`/api/db/finance/wht/remittances/${remittance.id}`, { method: 'DELETE', session }), 409, 'paid remittance cannot be deleted');
  } finally {
    try {
      await db.query('UPDATE payroll_settings SET employee_social_rate=0,employer_social_rate=0,eos_rate=0 WHERE id=true');
      await cleanup({
        yearCode: `FY${YEAR}`, employeeCode: `TEST-F12-%`,
        assetId: created.assetId, organizationId: created.organizationId, whtCode,
      });
      if (journalIds.filter(Boolean).length) {
        await db.query('DELETE FROM audit_events WHERE entity_id=ANY($1::uuid[])', [journalIds.filter(Boolean)]);
      }
      await db.query('DELETE FROM audit_events WHERE entity_id IN (SELECT id FROM cost_centers WHERE code LIKE $1)', ['CC-%']);
      await db.query('DELETE FROM cost_centers WHERE code LIKE $1', ['CC-%']);
    } catch (cleanupError) {
      console.error('CLEANUP_FAILED', cleanupError.message);
    }
    await db.end();
  }
});
