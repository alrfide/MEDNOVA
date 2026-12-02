import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import { postJournal, reverseJournal } from './db/financialAdapter.js';
import { buildJournal } from './services/financialPosting.mjs';

const num = value => Number(value || 0);
const money = value => Math.round((num(value) + Number.EPSILON) * 100) / 100;
const uuid = z.string().uuid();
const isoDate = z.string().date();
const ADVANCE_ACCOUNT = '1150';

const httpStatus = error => {
  if (error?.status) return error.status;
  if (error?.code === '23505') return 409;
  if (error?.code === '23503') return 400;
  return 500;
};
const fail = (res, error, fallback) => {
  const message = typeof error === 'string' ? error : error?.message || fallback;
  res.status(typeof error === 'string' ? 400 : httpStatus(error)).json({ error: message });
};
const audit = (client, actorId, action, entityType, entityId, metadata = {}) =>
  client.query(
    'INSERT INTO audit_events(actor_id,action,entity_type,entity_id,metadata) VALUES($1,$2,$3,$4,$5::jsonb)',
    [actorId, action, entityType, entityId, JSON.stringify(metadata)]
  );

const mapSettings = row => ({
  employeeSocialRate: num(row.employee_social_rate),
  employerSocialRate: num(row.employer_social_rate),
  eosRate: num(row.eos_rate),
  updatedAt: row.updated_at,
});
const mapLoan = row => ({
  ...row,
  principal: money(row.principal),
  installment_amount: money(row.installment_amount),
  balance: money(row.balance),
});
const mapInstallment = row => ({ ...row, amount: money(row.amount) });

const cashAccount = method => (method === 'bank' ? '1010' : '1000');

export function registerPayrollExtrasRoutes({ app, auth, allow, query, withTransaction }) {
  const finance = [auth, allow('admin', 'accountant')];

  // -------------------------------------------------------------------------
  // Payroll settings (single row)
  // -------------------------------------------------------------------------
  app.get('/api/db/finance/payroll/settings', ...finance, async (_req, res) => {
    try {
      const row = (await query('SELECT * FROM payroll_settings WHERE id=true')).rows[0];
      if (!row) return res.status(404).json({ error: 'PAYROLL_SETTINGS_NOT_FOUND' });
      res.json({ item: mapSettings(row) });
    } catch (error) { fail(res, error, 'PAYROLL_SETTINGS_QUERY_FAILED'); }
  });

  app.put('/api/db/finance/payroll/settings', ...finance, async (req, res) => {
    const parsed = z.object({
      employeeSocialRate: z.number().min(0).max(1),
      employerSocialRate: z.number().min(0).max(1),
      eosRate: z.number().min(0).max(1),
    }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_PAYROLL_SETTINGS' });
    try {
      const item = (await query(
        `UPDATE payroll_settings SET employee_social_rate=$1,employer_social_rate=$2,eos_rate=$3,
           updated_by=$4,updated_at=now() WHERE id=true RETURNING *`,
        [parsed.data.employeeSocialRate, parsed.data.employerSocialRate, parsed.data.eosRate, String(req.user.sub)]
      )).rows[0];
      await query('INSERT INTO audit_events(actor_id,action,entity_type,entity_id,metadata) VALUES($1,$2,$3,$4,$5)',
        [req.user.sub, 'payroll_settings_updated', 'payroll_settings', null, JSON.stringify(parsed.data)]);
      res.json({ item: mapSettings(item) });
    } catch (error) { fail(res, error, 'PAYROLL_SETTINGS_UPDATE_FAILED'); }
  });

  // -------------------------------------------------------------------------
  // Employee advances / loans
  // -------------------------------------------------------------------------
  app.get('/api/db/finance/employee-loans', ...finance, async (req, res) => {
    const employeeId = req.query.employeeId ? String(req.query.employeeId) : '';
    if (employeeId && !uuid.safeParse(employeeId).success) return res.status(400).json({ error: 'INVALID_EMPLOYEE_ID' });
    const status = ['active', 'settled', 'cancelled'].includes(String(req.query.status)) ? String(req.query.status) : '';
    try {
      const items = (await query(
        `SELECT l.*,e.code AS employee_code,e.full_name,e.department
         FROM employee_loans l JOIN employees e ON e.id=l.employee_id
         WHERE ($1='' OR l.employee_id=$1::uuid) AND ($2='' OR l.status=$2)
         ORDER BY l.status='active' DESC,l.start_date DESC,l.created_at DESC LIMIT 500`,
        [employeeId, status]
      )).rows.map(mapLoan);
      res.json({ items });
    } catch (error) { fail(res, error, 'EMPLOYEE_LOANS_QUERY_FAILED'); }
  });

  app.get('/api/db/finance/employee-loans/:id', ...finance, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return res.status(400).json({ error: 'INVALID_LOAN_ID' });
    try {
      const item = (await query(
        `SELECT l.*,e.code AS employee_code,e.full_name,e.department
         FROM employee_loans l JOIN employees e ON e.id=l.employee_id WHERE l.id=$1`, [String(req.params.id)]
      )).rows[0];
      if (!item) return res.status(404).json({ error: 'EMPLOYEE_LOAN_NOT_FOUND' });
      const installments = (await query(
        `SELECT i.*,r.period_month,r.fiscal_year_id
         FROM employee_loan_installments i LEFT JOIN payroll_runs r ON r.id=i.payroll_run_id
         WHERE i.loan_id=$1 ORDER BY i.applied_on,i.created_at`, [item.id]
      )).rows.map(mapInstallment);
      res.json({ item: mapLoan(item), installments });
    } catch (error) { fail(res, error, 'EMPLOYEE_LOAN_QUERY_FAILED'); }
  });

  app.post('/api/db/finance/employee-loans', ...finance, async (req, res) => {
    const parsed = z.object({
      employeeId: uuid,
      principal: z.number().positive(),
      installmentAmount: z.number().positive(),
      startDate: isoDate,
      paymentAccountCode: z.string().regex(/^\d{2,10}$/).default('1010'),
      notes: z.string().trim().max(500).nullable().optional(),
    }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_EMPLOYEE_LOAN' });
    if (money(parsed.data.installmentAmount) > money(parsed.data.principal)) {
      return res.status(400).json({ error: 'LOAN_INSTALLMENT_TOO_HIGH' });
    }
    try {
      const result = await withTransaction(async client => {
        const employee = (await client.query('SELECT * FROM employees WHERE id=$1 FOR UPDATE', [parsed.data.employeeId])).rows[0];
        if (!employee) throw Object.assign(new Error('EMPLOYEE_NOT_FOUND'), { status: 404 });
        if (employee.status !== 'active') throw Object.assign(new Error('EMPLOYEE_INACTIVE'), { status: 409 });
        const account = (await client.query('SELECT code FROM chart_accounts WHERE code=$1 AND active=true AND is_postable=true',
          [parsed.data.paymentAccountCode])).rows[0];
        if (!account) throw Object.assign(new Error('JOURNAL_ACCOUNT_UNKNOWN'), { status: 400 });

        const seq = (await client.query("SELECT nextval('employee_loan_seq')::int AS n")).rows[0].n;
        const loanNo = `LN-${parsed.data.startDate.slice(0, 4)}-${String(seq).padStart(4, '0')}`;
        const principal = money(parsed.data.principal);
        const loan = (await client.query(
          `INSERT INTO employee_loans(loan_no,employee_id,principal,installment_amount,balance,start_date,
             payment_account_code,notes,created_by)
           VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
          [loanNo, employee.id, principal, money(parsed.data.installmentAmount), principal,
            parsed.data.startDate, parsed.data.paymentAccountCode, parsed.data.notes || null, String(req.user.sub)]
        )).rows[0];

        const journal = buildJournal({
          sourceType: 'employee_loan', sourceId: loan.id, date: parsed.data.startDate,
          description: `سلفة موظف ${employee.full_name} — ${loanNo}`,
          voucherType: 'auto',
          lines: [
            { accountCode: ADVANCE_ACCOUNT, debit: principal, memo: 'سلفة موظف' },
            { accountCode: parsed.data.paymentAccountCode, credit: principal, memo: 'صرف سلفة' },
          ],
        });
        const posted = await postJournal(client, journal, String(req.user.sub));
        const saved = (await client.query(
          'UPDATE employee_loans SET journal_entry_id=$2,updated_at=now() WHERE id=$1 RETURNING *',
          [loan.id, posted.id]
        )).rows[0];
        await audit(client, req.user.sub, 'employee_loan_created', 'employee_loan', loan.id, {
          loanNo, employeeId: employee.id, principal, journalEntryId: posted.id,
        });
        return { ...saved, employee_code: employee.code, full_name: employee.full_name, department: employee.department };
      });
      res.status(201).json({ item: mapLoan(result) });
    } catch (error) { fail(res, error, 'EMPLOYEE_LOAN_CREATE_FAILED'); }
  });

  app.post('/api/db/finance/employee-loans/:id/repay', ...finance, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return res.status(400).json({ error: 'INVALID_LOAN_ID' });
    const parsed = z.object({
      amount: z.number().positive(),
      date: isoDate,
      method: z.enum(['bank', 'cash']).default('bank'),
      notes: z.string().trim().max(300).nullable().optional(),
    }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_LOAN_REPAYMENT' });
    try {
      const result = await withTransaction(async client => {
        const loan = (await client.query(
          `SELECT l.*,e.code AS employee_code,e.full_name FROM employee_loans l
           JOIN employees e ON e.id=l.employee_id WHERE l.id=$1 FOR UPDATE`, [String(req.params.id)]
        )).rows[0];
        if (!loan) throw Object.assign(new Error('EMPLOYEE_LOAN_NOT_FOUND'), { status: 404 });
        if (loan.status !== 'active') throw Object.assign(new Error('EMPLOYEE_LOAN_NOT_ACTIVE'), { status: 409 });
        const amount = money(parsed.data.amount);
        if (amount > money(loan.balance)) throw Object.assign(new Error('LOAN_REPAYMENT_EXCEEDS_BALANCE'), { status: 400 });

        const journal = buildJournal({
          sourceType: 'employee_loan_repayment', sourceId: randomUUID(),
          date: parsed.data.date,
          description: `سداد سلفة ${loan.full_name} — ${loan.loan_no}`,
          voucherType: 'auto',
          lines: [
            { accountCode: cashAccount(parsed.data.method), debit: amount, memo: 'سداد سلفة موظف' },
            { accountCode: ADVANCE_ACCOUNT, credit: amount, memo: 'تخفيض سلفة موظف' },
          ],
        });
        const posted = await postJournal(client, journal, String(req.user.sub));
        await client.query(
          `INSERT INTO employee_loan_installments(loan_id,amount,applied_on,journal_entry_id,notes)
           VALUES($1,$2,$3,$4,$5)`,
          [loan.id, amount, parsed.data.date, posted.id, parsed.data.notes || 'سداد نقدي']
        );
        const balance = money(num(loan.balance) - amount);
        const updated = (await client.query(
          `UPDATE employee_loans SET balance=$2,status=CASE WHEN $2=0 THEN 'settled' ELSE 'active' END,updated_at=now()
           WHERE id=$1 RETURNING *`, [loan.id, balance]
        )).rows[0];
        await audit(client, req.user.sub, 'employee_loan_repaid', 'employee_loan', loan.id, {
          amount, balance, journalEntryId: posted.id, method: parsed.data.method,
        });
        return { ...updated, employee_code: loan.employee_code, full_name: loan.full_name };
      });
      res.status(201).json({ item: mapLoan(result) });
    } catch (error) { fail(res, error, 'EMPLOYEE_LOAN_REPAYMENT_FAILED'); }
  });

  app.post('/api/db/finance/employee-loans/:id/cancel', ...finance, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return res.status(400).json({ error: 'INVALID_LOAN_ID' });
    const parsed = z.object({ reason: z.string().trim().min(2).max(300) }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_LOAN_CANCELLATION' });
    try {
      const result = await withTransaction(async client => {
        const loan = (await client.query('SELECT * FROM employee_loans WHERE id=$1 FOR UPDATE', [String(req.params.id)])).rows[0];
        if (!loan) throw Object.assign(new Error('EMPLOYEE_LOAN_NOT_FOUND'), { status: 404 });
        if (loan.status === 'cancelled') throw Object.assign(new Error('EMPLOYEE_LOAN_ALREADY_CANCELLED'), { status: 409 });
        if (loan.status !== 'active' || money(loan.balance) !== money(loan.principal)) {
          throw Object.assign(new Error('EMPLOYEE_LOAN_HAS_INSTALLMENTS'), { status: 409 });
        }
        let reversalId = null;
        if (loan.journal_entry_id) {
          const reversal = await reverseJournal(client, {
            entryId: loan.journal_entry_id, actorId: String(req.user.sub),
            reason: `إلغاء سلفة: ${parsed.data.reason}`,
          });
          reversalId = reversal.id;
        }
        const updated = (await client.query(
          `UPDATE employee_loans SET status='cancelled',balance=0,updated_at=now() WHERE id=$1 RETURNING *`,
          [loan.id]
        )).rows[0];
        await audit(client, req.user.sub, 'employee_loan_cancelled', 'employee_loan', loan.id, {
          reason: parsed.data.reason, reversalEntryId: reversalId,
        });
        return updated;
      });
      res.json({ item: mapLoan(result) });
    } catch (error) { fail(res, error, 'EMPLOYEE_LOAN_CANCELLATION_FAILED'); }
  });

  // -------------------------------------------------------------------------
  // Payslip (JSON; the browser can print it)
  // -------------------------------------------------------------------------
  app.get('/api/db/finance/payroll-runs/:id/payslips/:lineId', ...finance, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success || !uuid.safeParse(req.params.lineId).success) {
      return res.status(400).json({ error: 'INVALID_PAYSLIP_ID' });
    }
    try {
      const line = (await query(
        `SELECT l.*,e.code AS employee_code,e.full_name,e.job_title,e.department,
           r.period_month,r.fiscal_year_id,r.status AS run_status,
           fy.name AS fiscal_year_name
         FROM payroll_lines l
         JOIN payroll_runs r ON r.id=l.run_id
         JOIN fiscal_years fy ON fy.id=r.fiscal_year_id
         JOIN employees e ON e.id=l.employee_id
         WHERE l.run_id=$1 AND l.id=$2`,
        [String(req.params.id), String(req.params.lineId)]
      )).rows[0];
      if (!line) return res.status(404).json({ error: 'PAYSLIP_NOT_FOUND' });
      const ytd = (await query(
        `SELECT COALESCE(SUM(l.gross),0)::float8 AS gross,
           COALESCE(SUM(l.deductions),0)::float8 AS deductions,
           COALESCE(SUM(l.net_pay),0)::float8 AS net,
           COALESCE(SUM(l.social_insurance),0)::float8 AS social,
           COALESCE(SUM(l.income_tax),0)::float8 AS tax,
           COALESCE(SUM(l.other_deductions),0)::float8 AS other,
           COALESCE(SUM(l.loan_deduction),0)::float8 AS loan,
           COALESCE(SUM(l.employer_social),0)::float8 AS employer_social,
           COALESCE(SUM(l.eos_accrual),0)::float8 AS eos
         FROM payroll_lines l JOIN payroll_runs r ON r.id=l.run_id
         WHERE l.employee_id=$1 AND r.fiscal_year_id=$2 AND r.period_month <= $3
           AND r.status IN ('approved','paid')`,
        [line.employee_id, line.fiscal_year_id, line.period_month]
      )).rows[0];
      const mapped = {
        ...line,
        base_salary: money(line.base_salary), allowances: money(line.allowances),
        overtime: money(line.overtime), social_insurance: money(line.social_insurance),
        income_tax: money(line.income_tax), other_deductions: money(line.other_deductions),
        loan_deduction: money(line.loan_deduction), employer_social: money(line.employer_social),
        eos_accrual: money(line.eos_accrual), gross: money(line.gross),
        deductions: money(line.deductions), net_pay: money(line.net_pay),
      };
      res.json({
        item: mapped,
        ytd: Object.fromEntries(Object.entries(ytd).map(([key, value]) => [key, money(value)])),
      });
    } catch (error) { fail(res, error, 'PAYSLIP_QUERY_FAILED'); }
  });
}
