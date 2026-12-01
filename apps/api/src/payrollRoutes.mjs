import { z } from 'zod';
import { postJournal } from './db/financialAdapter.js';
import { buildJournal } from './services/financialPosting.mjs';

const num = value => Number(value || 0);
const money = value => Math.round((num(value) + Number.EPSILON) * 100) / 100;
const uuid = z.string().uuid();
const isoDate = z.string().date();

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

const mapEmployee = row => ({
  ...row,
  base_salary: money(row.base_salary),
  allowances: money(row.allowances),
});
const mapRun = row => ({
  ...row,
  gross_total: money(row.gross_total),
  deductions_total: money(row.deductions_total),
  net_total: money(row.net_total),
});
const mapLine = row => ({
  ...row,
  base_salary: money(row.base_salary),
  allowances: money(row.allowances),
  overtime: money(row.overtime),
  social_insurance: money(row.social_insurance),
  income_tax: money(row.income_tax),
  other_deductions: money(row.other_deductions),
  gross: money(row.gross),
  deductions: money(row.deductions),
  net_pay: money(row.net_pay),
});

const computeLine = ({ baseSalary, allowances, overtime, socialInsurance, incomeTax, otherDeductions }) => {
  const base = money(baseSalary);
  const extra = money(allowances);
  const ot = money(overtime);
  const social = money(socialInsurance);
  const tax = money(incomeTax);
  const other = money(otherDeductions);
  const gross = money(base + extra + ot);
  const deductions = money(social + tax + other);
  return {
    base_salary: base, allowances: extra, overtime: ot,
    social_insurance: social, income_tax: tax, other_deductions: other,
    gross, deductions, net_pay: money(gross - deductions),
  };
};

const cashAccount = method => (method === 'bank' ? '1010' : '1000');

export function registerPayrollRoutes({ app, auth, allow, query, withTransaction }) {
  const finance = [auth, allow('admin', 'accountant')];

  // -------------------------------------------------------------------------
  // Employees
  // -------------------------------------------------------------------------
  app.get('/api/db/finance/employees', ...finance, async (req, res) => {
    try {
      const status = req.query.status === 'inactive' ? 'inactive' : req.query.status === 'active' ? 'active' : '';
      const items = (await query(
        `SELECT e.*,b.name AS bank_account_name
         FROM employees e LEFT JOIN bank_accounts b ON b.id=e.bank_account_id
         WHERE ($1='' OR e.status=$1) ORDER BY e.full_name,e.code`, [status]
      )).rows.map(mapEmployee);
      res.json({ items });
    } catch (error) { fail(res, error, 'EMPLOYEES_QUERY_FAILED'); }
  });

  app.post('/api/db/finance/employees', ...finance, async (req, res) => {
    const parsed = z.object({
      code: z.string().trim().min(1).max(40),
      fullName: z.string().trim().min(2).max(200),
      jobTitle: z.string().trim().max(120).nullable().optional(),
      department: z.string().trim().max(120).nullable().optional(),
      hireDate: isoDate.nullable().optional(),
      baseSalary: z.number().min(0),
      allowances: z.number().min(0).optional(),
      bankAccountId: uuid.nullable().optional(),
    }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_EMPLOYEE' });
    try {
      const item = (await query(
        `INSERT INTO employees(code,full_name,job_title,department,hire_date,base_salary,allowances,bank_account_id,created_by)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
        [parsed.data.code, parsed.data.fullName, parsed.data.jobTitle || null, parsed.data.department || null,
          parsed.data.hireDate || null, money(parsed.data.baseSalary), money(parsed.data.allowances || 0),
          parsed.data.bankAccountId || null, String(req.user.sub)]
      )).rows[0];
      await query('INSERT INTO audit_events(actor_id,action,entity_type,entity_id,metadata) VALUES($1,$2,$3,$4,$5)',
        [req.user.sub, 'employee_created', 'employee', item.id, { code: item.code }]);
      res.status(201).json({ item: mapEmployee(item) });
    } catch (error) { fail(res, error, 'EMPLOYEE_CREATE_FAILED'); }
  });

  app.patch('/api/db/finance/employees/:id', ...finance, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return res.status(400).json({ error: 'INVALID_EMPLOYEE_ID' });
    const parsed = z.object({
      fullName: z.string().trim().min(2).max(200).optional(),
      jobTitle: z.string().trim().max(120).nullable().optional(),
      department: z.string().trim().max(120).nullable().optional(),
      baseSalary: z.number().min(0).optional(),
      allowances: z.number().min(0).optional(),
      bankAccountId: uuid.nullable().optional(),
      status: z.enum(['active', 'inactive']).optional(),
    }).strict().safeParse(req.body);
    if (!parsed.success || Object.keys(parsed.data).length === 0) return res.status(400).json({ error: 'INVALID_EMPLOYEE_UPDATE' });
    const fields = parsed.data;
    try {
      const item = (await query(
        `UPDATE employees SET
           full_name=COALESCE($2,full_name),
           job_title=CASE WHEN $3::boolean THEN $4 ELSE job_title END,
           department=CASE WHEN $5::boolean THEN $6 ELSE department END,
           base_salary=COALESCE($7,base_salary),
           allowances=COALESCE($8,allowances),
           bank_account_id=CASE WHEN $9::boolean THEN $10 ELSE bank_account_id END,
           status=COALESCE($11,status),
           updated_at=now()
         WHERE id=$1 RETURNING *`,
        [String(req.params.id), fields.fullName ?? null,
          fields.jobTitle !== undefined, fields.jobTitle ?? null,
          fields.department !== undefined, fields.department ?? null,
          fields.baseSalary === undefined ? null : money(fields.baseSalary),
          fields.allowances === undefined ? null : money(fields.allowances),
          fields.bankAccountId !== undefined, fields.bankAccountId ?? null,
          fields.status ?? null]
      )).rows[0];
      if (!item) return res.status(404).json({ error: 'EMPLOYEE_NOT_FOUND' });
      await query('INSERT INTO audit_events(actor_id,action,entity_type,entity_id,metadata) VALUES($1,$2,$3,$4,$5)',
        [req.user.sub, 'employee_updated', 'employee', item.id, { fields: Object.keys(fields) }]);
      res.json({ item: mapEmployee(item) });
    } catch (error) { fail(res, error, 'EMPLOYEE_UPDATE_FAILED'); }
  });

  // -------------------------------------------------------------------------
  // Payroll runs
  // -------------------------------------------------------------------------
  app.get('/api/db/finance/payroll-runs', ...finance, async (req, res) => {
    try {
      const yearId = req.query.fiscalYearId ? String(req.query.fiscalYearId) : '';
      if (yearId && !uuid.safeParse(yearId).success) return res.status(400).json({ error: 'INVALID_FISCAL_YEAR_ID' });
      const items = (await query(
        `SELECT r.*,fy.name AS fiscal_year_name,
           (SELECT COUNT(*)::int FROM payroll_lines l WHERE l.run_id=r.id) AS line_count
         FROM payroll_runs r JOIN fiscal_years fy ON fy.id=r.fiscal_year_id
         WHERE ($1='' OR r.fiscal_year_id=$1::uuid)
         ORDER BY fy.starts_on DESC,r.period_month DESC`, [yearId]
      )).rows.map(mapRun);
      res.json({ items });
    } catch (error) { fail(res, error, 'PAYROLL_RUNS_QUERY_FAILED'); }
  });

  app.get('/api/db/finance/payroll-runs/:id', ...finance, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return res.status(400).json({ error: 'INVALID_PAYROLL_RUN_ID' });
    try {
      const run = (await query(
        `SELECT r.*,fy.name AS fiscal_year_name FROM payroll_runs r
         JOIN fiscal_years fy ON fy.id=r.fiscal_year_id WHERE r.id=$1`, [String(req.params.id)]
      )).rows[0];
      if (!run) return res.status(404).json({ error: 'PAYROLL_RUN_NOT_FOUND' });
      const lines = (await query(
        `SELECT l.*,e.code AS employee_code,e.full_name,e.job_title,e.department
         FROM payroll_lines l JOIN employees e ON e.id=l.employee_id
         WHERE l.run_id=$1 ORDER BY e.full_name`, [run.id]
      )).rows.map(mapLine);
      res.json({ item: mapRun(run), lines });
    } catch (error) { fail(res, error, 'PAYROLL_RUN_QUERY_FAILED'); }
  });

  app.post('/api/db/finance/payroll-runs', ...finance, async (req, res) => {
    const parsed = z.object({
      fiscalYearId: uuid,
      periodMonth: z.number().int().min(1).max(12),
      notes: z.string().trim().max(500).nullable().optional(),
      lines: z.array(z.object({
        employeeId: uuid,
        baseSalary: z.number().min(0).optional(),
        allowances: z.number().min(0).optional(),
        overtime: z.number().min(0).optional(),
        socialInsurance: z.number().min(0).optional(),
        incomeTax: z.number().min(0).optional(),
        otherDeductions: z.number().min(0).optional(),
        memo: z.string().trim().max(300).nullable().optional(),
      }).strict()).max(500).optional(),
    }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_PAYROLL_RUN' });
    try {
      const result = await withTransaction(async client => {
        const year = (await client.query('SELECT * FROM fiscal_years WHERE id=$1 FOR UPDATE', [parsed.data.fiscalYearId])).rows[0];
        if (!year) throw Object.assign(new Error('FISCAL_YEAR_NOT_FOUND'), { status: 404 });
        if (year.status === 'closed') throw Object.assign(new Error('FISCAL_YEAR_CLOSED'), { status: 409 });
        const period = (await client.query(
          'SELECT * FROM accounting_periods WHERE fiscal_year_id=$1 AND period_no=$2',
          [year.id, parsed.data.periodMonth]
        )).rows[0];
        if (!period) throw Object.assign(new Error('ACCOUNTING_PERIOD_NOT_FOUND'), { status: 404 });
        if (period.status !== 'open') throw Object.assign(new Error('ACCOUNTING_PERIOD_CLOSED'), { status: 409 });

        const existing = (await client.query(
          'SELECT 1 FROM payroll_runs WHERE fiscal_year_id=$1 AND period_month=$2',
          [year.id, parsed.data.periodMonth]
        )).rows[0];
        if (existing) throw Object.assign(new Error('PAYROLL_RUN_EXISTS'), { status: 409 });

        const employees = (await client.query(
          "SELECT * FROM employees WHERE status='active' ORDER BY full_name,code"
        )).rows;
        if (!employees.length) throw Object.assign(new Error('PAYROLL_NO_EMPLOYEES'), { status: 409 });

        const overrideById = new Map((parsed.data.lines || []).map(line => [line.employeeId, line]));
        const selected = parsed.data.lines?.length
          ? employees.filter(employee => overrideById.has(employee.id))
          : employees;
        if (!selected.length) throw Object.assign(new Error('PAYROLL_NO_EMPLOYEES'), { status: 409 });
        if (parsed.data.lines?.length) {
          const unknown = parsed.data.lines.filter(line => !employees.some(employee => employee.id === line.employeeId));
          if (unknown.length) throw Object.assign(new Error('EMPLOYEE_NOT_FOUND'), { status: 400 });
        }

        const run = (await client.query(
          `INSERT INTO payroll_runs(fiscal_year_id,period_month,notes,created_by)
           VALUES($1,$2,$3,$4) RETURNING *`,
          [year.id, parsed.data.periodMonth, parsed.data.notes || null, String(req.user.sub)]
        )).rows[0];

        let grossTotal = 0, deductionsTotal = 0, netTotal = 0;
        for (const employee of selected) {
          const override = overrideById.get(employee.id) || {};
          const computed = computeLine({
            baseSalary: override.baseSalary ?? employee.base_salary,
            allowances: override.allowances ?? employee.allowances,
            overtime: override.overtime ?? 0,
            socialInsurance: override.socialInsurance ?? 0,
            incomeTax: override.incomeTax ?? 0,
            otherDeductions: override.otherDeductions ?? 0,
          });
          if (computed.net_pay < 0) throw Object.assign(new Error('PAYROLL_NET_NEGATIVE'), { status: 400 });
          await client.query(
            `INSERT INTO payroll_lines(run_id,employee_id,base_salary,allowances,overtime,social_insurance,
               income_tax,other_deductions,gross,deductions,net_pay,memo)
             VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
            [run.id, employee.id, computed.base_salary, computed.allowances, computed.overtime,
              computed.social_insurance, computed.income_tax, computed.other_deductions,
              computed.gross, computed.deductions, computed.net_pay, override.memo || null]
          );
          grossTotal = money(grossTotal + computed.gross);
          deductionsTotal = money(deductionsTotal + computed.deductions);
          netTotal = money(netTotal + computed.net_pay);
        }
        if (grossTotal <= 0) throw Object.assign(new Error('PAYROLL_EMPTY'), { status: 409 });

        const updated = (await client.query(
          'UPDATE payroll_runs SET gross_total=$2,deductions_total=$3,net_total=$4 WHERE id=$1 RETURNING *',
          [run.id, grossTotal, deductionsTotal, netTotal]
        )).rows[0];
        await audit(client, req.user.sub, 'payroll_run_created', 'payroll_run', run.id, {
          fiscalYearId: year.id, periodMonth: parsed.data.periodMonth, lines: selected.length, grossTotal,
        });
        return { ...updated, fiscal_year_name: year.name, line_count: selected.length };
      });
      res.status(201).json({ item: mapRun(result) });
    } catch (error) { fail(res, error, 'PAYROLL_RUN_CREATE_FAILED'); }
  });

  app.post('/api/db/finance/payroll-runs/:id/approve', ...finance, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return res.status(400).json({ error: 'INVALID_PAYROLL_RUN_ID' });
    try {
      const result = await withTransaction(async client => {
        const run = (await client.query(
          'SELECT r.*,fy.name AS fiscal_year_name FROM payroll_runs r JOIN fiscal_years fy ON fy.id=r.fiscal_year_id WHERE r.id=$1 FOR UPDATE',
          [String(req.params.id)]
        )).rows[0];
        if (!run) throw Object.assign(new Error('PAYROLL_RUN_NOT_FOUND'), { status: 404 });
        if (run.status !== 'draft') throw Object.assign(new Error('PAYROLL_RUN_NOT_DRAFT'), { status: 409 });

        const lines = (await client.query(
          'SELECT * FROM payroll_lines WHERE run_id=$1 ORDER BY id', [run.id]
        )).rows;
        if (!lines.length) throw Object.assign(new Error('PAYROLL_EMPTY'), { status: 409 });

        const totals = lines.reduce((acc, line) => ({
          gross: money(acc.gross + num(line.gross)),
          deductions: money(acc.deductions + num(line.deductions)),
          net: money(acc.net + num(line.net_pay)),
          social: money(acc.social + num(line.social_insurance)),
          tax: money(acc.tax + num(line.income_tax)),
          other: money(acc.other + num(line.other_deductions)),
        }), { gross: 0, deductions: 0, net: 0, social: 0, tax: 0, other: 0 });
        if (totals.gross <= 0) throw Object.assign(new Error('PAYROLL_EMPTY'), { status: 409 });

        const period = (await client.query(
          'SELECT ends_on FROM accounting_periods WHERE fiscal_year_id=$1 AND period_no=$2',
          [run.fiscal_year_id, run.period_month]
        )).rows[0];
        const journalLines = [
          { accountCode: '5200', debit: totals.gross, memo: `مصروف رواتب ${run.period_month}/${String(run.fiscal_year_name)}` },
        ];
        if (totals.net > 0) journalLines.push({ accountCode: '2150', credit: totals.net, memo: 'صافي رواتب مستحقة' });
        if (totals.social > 0) journalLines.push({ accountCode: '2160', credit: totals.social, memo: 'تأمينات اجتماعية' });
        if (totals.tax > 0) journalLines.push({ accountCode: '2210', credit: totals.tax, memo: 'ضريبة دخل' });
        if (totals.other > 0) journalLines.push({ accountCode: '2170', credit: totals.other, memo: 'استقطاعات أخرى' });

        const journal = buildJournal({
          sourceType: 'payroll', sourceId: run.id, date: period?.ends_on,
          description: `رواتب ${run.period_month}/${run.fiscal_year_name}`,
          voucherType: 'auto', lines: journalLines,
        });
        const posted = await postJournal(client, journal, String(req.user.sub));

        const updated = (await client.query(
          `UPDATE payroll_runs SET status='approved',gross_total=$2,deductions_total=$3,net_total=$4,
             journal_entry_id=$5,approved_by=$6,approved_at=now() WHERE id=$1 RETURNING *`,
          [run.id, totals.gross, totals.deductions, totals.net, posted.id, String(req.user.sub)]
        )).rows[0];
        await audit(client, req.user.sub, 'payroll_run_approved', 'payroll_run', run.id, {
          journalEntryId: posted.id, ...totals,
        });
        return { run: mapRun(updated), journalEntryId: posted.id };
      });
      res.status(201).json({ item: result });
    } catch (error) { fail(res, error, 'PAYROLL_APPROVE_FAILED'); }
  });

  app.post('/api/db/finance/payroll-runs/:id/pay', ...finance, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return res.status(400).json({ error: 'INVALID_PAYROLL_RUN_ID' });
    const parsed = z.object({
      method: z.enum(['bank', 'cash']).default('bank'),
      date: isoDate.optional(),
    }).strict().safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_PAYROLL_PAYMENT' });
    try {
      const result = await withTransaction(async client => {
        const run = (await client.query(
          'SELECT r.*,fy.name AS fiscal_year_name FROM payroll_runs r JOIN fiscal_years fy ON fy.id=r.fiscal_year_id WHERE r.id=$1 FOR UPDATE',
          [String(req.params.id)]
        )).rows[0];
        if (!run) throw Object.assign(new Error('PAYROLL_RUN_NOT_FOUND'), { status: 404 });
        if (run.status === 'paid') throw Object.assign(new Error('PAYROLL_ALREADY_PAID'), { status: 409 });
        if (run.status !== 'approved') throw Object.assign(new Error('PAYROLL_RUN_NOT_APPROVED'), { status: 409 });
        if (num(run.net_total) <= 0) throw Object.assign(new Error('PAYROLL_EMPTY'), { status: 409 });

        const journal = buildJournal({
          sourceType: 'payroll_payment', sourceId: run.id,
          date: parsed.data.date || new Date().toISOString().slice(0, 10),
          description: `صرف رواتب ${run.period_month}/${run.fiscal_year_name}`,
          voucherType: 'auto',
          lines: [
            { accountCode: '2150', debit: money(run.net_total), memo: 'سداد رواتب مستحقة' },
            { accountCode: cashAccount(parsed.data.method), credit: money(run.net_total), memo: 'صرف رواتب' },
          ],
        });
        const posted = await postJournal(client, journal, String(req.user.sub));

        const updated = (await client.query(
          `UPDATE payroll_runs SET status='paid',payment_journal_id=$2,paid_by=$3,paid_at=now()
           WHERE id=$1 RETURNING *`,
          [run.id, posted.id, String(req.user.sub)]
        )).rows[0];
        await audit(client, req.user.sub, 'payroll_run_paid', 'payroll_run', run.id, {
          journalEntryId: posted.id, method: parsed.data.method,
        });
        return { run: mapRun(updated), journalEntryId: posted.id };
      });
      res.status(201).json({ item: result });
    } catch (error) { fail(res, error, 'PAYROLL_PAYMENT_FAILED'); }
  });

  app.delete('/api/db/finance/payroll-runs/:id', ...finance, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return res.status(400).json({ error: 'INVALID_PAYROLL_RUN_ID' });
    try {
      const removed = await withTransaction(async client => {
        const run = (await client.query('SELECT * FROM payroll_runs WHERE id=$1 FOR UPDATE', [String(req.params.id)])).rows[0];
        if (!run) throw Object.assign(new Error('PAYROLL_RUN_NOT_FOUND'), { status: 404 });
        if (run.status !== 'draft') throw Object.assign(new Error('PAYROLL_RUN_NOT_DRAFT'), { status: 409 });
        await client.query('DELETE FROM payroll_lines WHERE run_id=$1', [run.id]);
        await client.query('DELETE FROM payroll_runs WHERE id=$1', [run.id]);
        await client.query('DELETE FROM audit_events WHERE entity_type=$1 AND entity_id=$2', ['payroll_run', run.id]);
        return { removed: true };
      });
      res.json(removed);
    } catch (error) { fail(res, error, 'PAYROLL_DELETE_FAILED'); }
  });
}
