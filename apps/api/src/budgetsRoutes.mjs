import { z } from 'zod';

const num = value => Number(value || 0);
const money = value => Math.round((num(value) + Number.EPSILON) * 100) / 100;
const uuid = z.string().uuid();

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

export function registerBudgetRoutes({ app, auth, allow, query, withTransaction }) {
  const finance = [auth, allow('admin', 'accountant')];

  app.get('/api/db/finance/budgets', ...finance, async (_req, res) => {
    try {
      const items = (await query(
        `SELECT b.*,fy.name AS fiscal_year_name,COUNT(l.id)::int AS line_count,
           COALESCE(SUM(l.amount),0)::numeric AS total
         FROM budgets b
         JOIN fiscal_years fy ON fy.id=b.fiscal_year_id
         LEFT JOIN budget_lines l ON l.budget_id=b.id
         GROUP BY b.id,fy.name,fy.starts_on ORDER BY fy.starts_on DESC,b.created_at DESC`
      )).rows.map(row => ({ ...row, total: money(row.total) }));
      res.json({ items });
    } catch (error) { fail(res, error, 'BUDGETS_QUERY_FAILED'); }
  });

  app.get('/api/db/finance/budgets/:id', ...finance, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return res.status(400).json({ error: 'INVALID_BUDGET_ID' });
    try {
      const budget = (await query(
        `SELECT b.*,fy.name AS fiscal_year_name,fy.starts_on,fy.ends_on
         FROM budgets b JOIN fiscal_years fy ON fy.id=b.fiscal_year_id WHERE b.id=$1`,
        [String(req.params.id)]
      )).rows[0];
      if (!budget) return res.status(404).json({ error: 'BUDGET_NOT_FOUND' });
      const lines = (await query(
        `SELECT l.*,ca.name AS account_name,ca.account_type,ca.normal_balance
         FROM budget_lines l JOIN chart_accounts ca ON ca.code=l.account_code
         WHERE l.budget_id=$1 ORDER BY l.account_code`, [budget.id]
      )).rows.map(row => ({ ...row, amount: money(row.amount) }));
      res.json({ item: budget, lines });
    } catch (error) { fail(res, error, 'BUDGET_QUERY_FAILED'); }
  });

  app.post('/api/db/finance/budgets', ...finance, async (req, res) => {
    const parsed = z.object({
      fiscalYearId: uuid,
      name: z.string().trim().min(2).max(120),
      notes: z.string().trim().max(500).optional(),
      lines: z.array(z.object({
        accountCode: z.string().regex(/^\d{2,10}$/),
        amount: z.number().min(0),
        costCenterId: uuid.nullable().optional(),
        periodMonth: z.number().int().min(1).max(12).nullable().optional(),
      }).strict()).min(1).max(500),
    }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_BUDGET' });
    try {
      const result = await withTransaction(async client => {
        const year = (await client.query('SELECT * FROM fiscal_years WHERE id=$1', [parsed.data.fiscalYearId])).rows[0];
        if (!year) throw Object.assign(new Error('FISCAL_YEAR_NOT_FOUND'), { status: 400 });
        const codes = [...new Set(parsed.data.lines.map(line => line.accountCode))];
        const accounts = await client.query('SELECT code FROM chart_accounts WHERE code=ANY($1::text[])', [codes]);
        if (accounts.rowCount !== codes.length) throw Object.assign(new Error('BUDGET_ACCOUNT_UNKNOWN'), { status: 400 });
        const budget = (await client.query(
          `INSERT INTO budgets(fiscal_year_id,name,notes,created_by) VALUES($1,$2,$3,$4) RETURNING *`,
          [year.id, parsed.data.name, parsed.data.notes || null, req.user.sub]
        )).rows[0];
        for (const line of parsed.data.lines) {
          await client.query(
            `INSERT INTO budget_lines(budget_id,account_code,cost_center_id,period_month,amount)
             VALUES($1,$2,$3,$4,$5)`,
            [budget.id, line.accountCode, line.costCenterId || null, line.periodMonth || null, money(line.amount)]
          );
        }
        await client.query('INSERT INTO audit_events(actor_id,action,entity_type,entity_id,metadata) VALUES($1,$2,$3,$4,$5)',
          [req.user.sub, 'budget_created', 'budget', budget.id, { name: budget.name, lines: parsed.data.lines.length }]);
        return { ...budget, fiscal_year_name: year.name, line_count: parsed.data.lines.length, total: money(parsed.data.lines.reduce((sum, line) => sum + line.amount, 0)) };
      });
      res.status(201).json({ item: result });
    } catch (error) { fail(res, error, 'BUDGET_CREATE_FAILED'); }
  });

  app.post('/api/db/finance/budgets/:id/approve', ...finance, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return res.status(400).json({ error: 'INVALID_BUDGET_ID' });
    try {
      const item = (await query(
        `UPDATE budgets SET status='approved',approved_by=$2,approved_at=now()
         WHERE id=$1 AND status='draft' RETURNING *`, [String(req.params.id), req.user.sub]
      )).rows[0];
      if (!item) {
        const existing = (await query('SELECT status FROM budgets WHERE id=$1', [String(req.params.id)])).rows[0];
        if (!existing) return res.status(404).json({ error: 'BUDGET_NOT_FOUND' });
        return res.status(409).json({ error: 'BUDGET_ALREADY_APPROVED' });
      }
      await query('INSERT INTO audit_events(actor_id,action,entity_type,entity_id,metadata) VALUES($1,$2,$3,$4,$5)',
        [req.user.sub, 'budget_approved', 'budget', item.id, {}]);
      res.json({ item });
    } catch (error) { fail(res, error, 'BUDGET_APPROVE_FAILED'); }
  });

  app.delete('/api/db/finance/budgets/:id', ...finance, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return res.status(400).json({ error: 'INVALID_BUDGET_ID' });
    try {
      const item = (await query("DELETE FROM budgets WHERE id=$1 AND status='draft' RETURNING id", [String(req.params.id)])).rows[0];
      if (!item) {
        const existing = (await query('SELECT status FROM budgets WHERE id=$1', [String(req.params.id)])).rows[0];
        if (!existing) return res.status(404).json({ error: 'BUDGET_NOT_FOUND' });
        return res.status(409).json({ error: 'BUDGET_APPROVED_CANNOT_DELETE' });
      }
      await query('DELETE FROM audit_events WHERE entity_type=$1 AND entity_id=$2', ['budget', item.id]);
      res.json({ removed: true });
    } catch (error) { fail(res, error, 'BUDGET_DELETE_FAILED'); }
  });

  // Budget vs actual: budget is summed per account (all months) and actual is
  // the net movement in the account's natural direction inside the fiscal year.
  app.get('/api/db/finance/budgets/:id/variance', ...finance, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return res.status(400).json({ error: 'INVALID_BUDGET_ID' });
    try {
      const budget = (await query(
        `SELECT b.*,fy.starts_on,fy.ends_on FROM budgets b JOIN fiscal_years fy ON fy.id=b.fiscal_year_id WHERE b.id=$1`,
        [String(req.params.id)]
      )).rows[0];
      if (!budget) return res.status(404).json({ error: 'BUDGET_NOT_FOUND' });
      const budgetRows = (await query(
        `SELECT l.account_code,ca.name AS account_name,ca.normal_balance,SUM(l.amount)::numeric AS budget
         FROM budget_lines l JOIN chart_accounts ca ON ca.code=l.account_code
         WHERE l.budget_id=$1 GROUP BY l.account_code,ca.name,ca.normal_balance ORDER BY l.account_code`,
        [budget.id]
      )).rows;
      const actualRows = (await query(
        `SELECT jl.account_code,SUM(jl.debit)::numeric AS debit,SUM(jl.credit)::numeric AS credit
         FROM journal_lines jl JOIN journal_entries je ON je.id=jl.entry_id
         WHERE je.status IN ('posted','reversed') AND je.entry_date BETWEEN $1::date AND $2::date
         GROUP BY jl.account_code`,
        [budget.starts_on, budget.ends_on]
      )).rows;
      const actualByCode = new Map(actualRows.map(row => [row.account_code, row]));
      const names = new Map(budgetRows.map(row => [row.account_code, row]));
      // Include actual-only accounts that are not budgeted so overspend is visible.
      for (const row of actualRows) {
        if (!names.has(row.account_code)) {
          const account = (await query('SELECT name,normal_balance FROM chart_accounts WHERE code=$1', [row.account_code])).rows[0];
          names.set(row.account_code, { account_code: row.account_code, account_name: account?.name || row.account_code, normal_balance: account?.normal_balance || 'debit' });
        }
      }
      const items = [...names.values()].map(row => {
        const actualRow = actualByCode.get(row.account_code);
        const actual = money(row.normal_balance === 'debit'
          ? num(actualRow?.debit) - num(actualRow?.credit)
          : num(actualRow?.credit) - num(actualRow?.debit));
        const planned = money(budgetRows.find(line => line.account_code === row.account_code)?.budget || 0);
        return {
          account_code: row.account_code, account_name: row.account_name,
          normal_balance: row.normal_balance, budget: planned, actual,
          variance: money(planned - actual),
          variance_pct: planned > 0 ? money(((planned - actual) / planned) * 100) : null,
        };
      }).sort((a, b) => a.account_code.localeCompare(b.account_code));
      res.json({
        budget: { id: budget.id, name: budget.name, status: budget.status, starts_on: budget.starts_on, ends_on: budget.ends_on },
        items,
        totals: {
          budget: money(items.reduce((sum, line) => sum + line.budget, 0)),
          actual: money(items.reduce((sum, line) => sum + line.actual, 0)),
          variance: money(items.reduce((sum, line) => sum + line.variance, 0)),
        },
      });
    } catch (error) { fail(res, error, 'BUDGET_VARIANCE_FAILED'); }
  });
}
