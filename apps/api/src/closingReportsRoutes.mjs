import { z } from 'zod';

const num = value => Number(value || 0);
const money = value => Math.round((num(value) + Number.EPSILON) * 100) / 100;
const uuid = z.string().uuid();
const isoDate = z.string().date();

const httpStatus = error => {
  if (error?.status) return error.status;
  return 500;
};
const fail = (res, error, fallback) => {
  const message = typeof error === 'string' ? error : error?.message || fallback;
  res.status(typeof error === 'string' ? 400 : httpStatus(error)).json({ error: message });
};

const today = () => new Date().toISOString().slice(0, 10);

const resolveRange = async (client, { fiscalYearId, from, to }) => {
  if (fiscalYearId) {
    if (!uuid.safeParse(fiscalYearId).success) throw Object.assign(new Error('INVALID_FISCAL_YEAR_ID'), { status: 400 });
    const year = (await client.query(
      `SELECT id,code,name,status,
         to_char(starts_on,'YYYY-MM-DD') AS starts_on,
         to_char(ends_on,'YYYY-MM-DD') AS ends_on
       FROM fiscal_years WHERE id=$1`, [fiscalYearId]
    )).rows[0];
    if (!year) throw Object.assign(new Error('FISCAL_YEAR_NOT_FOUND'), { status: 404 });
    return { year, from: year.starts_on, to: year.ends_on };
  }
  const start = from || `${new Date().getFullYear()}-01-01`;
  const end = to || today();
  if (start > end) throw Object.assign(new Error('INVALID_DATE_RANGE'), { status: 400 });
  return { year: null, from: start, to: end };
};

const parseRange = query => {
  const parsed = z.object({
    fiscalYearId: z.string().optional(),
    from: isoDate.optional(),
    to: isoDate.optional(),
  }).safeParse({ fiscalYearId: query.fiscalYearId, from: query.from, to: query.to });
  if (!parsed.success) throw Object.assign(new Error('INVALID_DATE_RANGE'), { status: 400 });
  return parsed.data;
};

// Trial balance with opening, period movement and closing per account. Closing
// vouchers are included by default so the report always balances; callers can
// exclude them to see the pre-closing position.
const trialBalance = async (client, { from, to, excludeClosing }) => {
  const closingFilter = excludeClosing ? "AND je.voucher_type <> 'closing'" : '';
  const rows = (await client.query(
    `SELECT ca.code AS account_code,ca.name AS account_name,ca.account_type,ca.normal_balance,
       COALESCE(SUM(CASE WHEN je.entry_date < $1::date THEN jl.debit-jl.credit ELSE 0 END),0)::numeric AS opening,
       COALESCE(SUM(CASE WHEN je.entry_date >= $1::date THEN jl.debit ELSE 0 END),0)::numeric AS debit,
       COALESCE(SUM(CASE WHEN je.entry_date >= $1::date THEN jl.credit ELSE 0 END),0)::numeric AS credit
     FROM chart_accounts ca
     LEFT JOIN journal_lines jl ON jl.account_code=ca.code
     LEFT JOIN journal_entries je ON je.id=jl.entry_id AND je.status IN ('posted','reversed') ${closingFilter}
     WHERE ca.active=true
     GROUP BY ca.code,ca.name,ca.account_type,ca.normal_balance
     ORDER BY ca.code`,
    [from]
  )).rows;
  const items = rows.map(row => {
    const opening = money(row.opening);
    const debit = money(row.debit);
    const credit = money(row.credit);
    const net = money(opening + debit - credit);
    return {
      account_code: row.account_code, account_name: row.account_name,
      account_type: row.account_type, normal_balance: row.normal_balance,
      opening, debit, credit,
      closing_debit: Math.max(0, net), closing_credit: Math.max(0, -net), net,
    };
  }).filter(row => row.opening !== 0 || row.debit !== 0 || row.credit !== 0 || row.net !== 0);
  const total = key => money(items.reduce((sum, row) => sum + num(row[key]), 0));
  return {
    items,
    totals: {
      opening: total('opening'), debit: total('debit'), credit: total('credit'),
      closing_debit: total('closing_debit'), closing_credit: total('closing_credit'),
    },
    balanced: money(total('debit') - total('credit')) === 0,
  };
};

// Operational income statement: revenue and expense movement in the period,
// excluding closing vouchers so a closed year still shows its result.
const incomeStatement = async (client, { from, to }) => {
  const rows = (await client.query(
    `SELECT ca.code AS account_code,ca.name AS account_name,ca.account_type,
       COALESCE(SUM(jl.debit),0)::numeric AS debit,
       COALESCE(SUM(jl.credit),0)::numeric AS credit
     FROM chart_accounts ca
     JOIN journal_lines jl ON jl.account_code=ca.code
     JOIN journal_entries je ON je.id=jl.entry_id
     WHERE ca.account_type IN ('revenue','expense') AND ca.is_postable=true AND ca.active=true
       AND je.status IN ('posted','reversed')
       AND je.voucher_type <> 'closing'
       AND je.entry_date >= $1::date AND je.entry_date < ($2::date + interval '1 day')
     GROUP BY ca.code,ca.name,ca.account_type
     ORDER BY ca.code`,
    [from, to]
  )).rows;
  const items = rows.map(row => {
    const amount = money(row.account_type === 'revenue'
      ? num(row.credit) - num(row.debit)
      : num(row.debit) - num(row.credit));
    return {
      account_code: row.account_code, account_name: row.account_name,
      account_type: row.account_type, amount,
    };
  }).filter(row => row.amount !== 0);
  const revenue = money(items.filter(row => row.account_type === 'revenue').reduce((sum, row) => sum + row.amount, 0));
  const expenses = money(items.filter(row => row.account_type === 'expense').reduce((sum, row) => sum + row.amount, 0));
  return { items, revenue, expenses, net_profit: money(revenue - expenses) };
};

// Balance sheet as of a date: cumulative natural balances, with the unclosed
// profit (revenue - expense) added to equity. After closing, revenue and
// expense are zero and retained earnings already holds the result.
const balanceSheet = async (client, asOf) => {
  const rows = (await client.query(
    `SELECT ca.code AS account_code,ca.name AS account_name,ca.account_type,ca.normal_balance,
       COALESCE(SUM(CASE WHEN je.id IS NOT NULL THEN jl.debit-jl.credit ELSE 0 END),0)::numeric AS net_debit
     FROM chart_accounts ca
     LEFT JOIN journal_lines jl ON jl.account_code=ca.code
     LEFT JOIN journal_entries je ON je.id=jl.entry_id AND je.status IN ('posted','reversed')
       AND je.entry_date < ($1::date + interval '1 day')
     WHERE ca.active=true
     GROUP BY ca.code,ca.name,ca.account_type,ca.normal_balance
     ORDER BY ca.code`,
    [asOf]
  )).rows;
  const items = rows.map(row => {
    const net = money(row.net_debit);
    const balance = row.normal_balance === 'debit' ? net : money(-net);
    return {
      account_code: row.account_code, account_name: row.account_name,
      account_type: row.account_type, normal_balance: row.normal_balance, balance,
    };
  }).filter(row => row.balance !== 0);
  const total = type => money(items.filter(row => row.account_type === type).reduce((sum, row) => sum + row.balance, 0));
  const assets = total('asset');
  const liabilities = total('liability');
  const equityAccounts = total('equity');
  const revenue = total('revenue');
  const expenses = total('expense');
  const netProfit = money(revenue - expenses);
  const equity = money(equityAccounts + netProfit);
  return {
    as_of: asOf,
    items,
    assets, liabilities, equity_accounts: equityAccounts, current_period_profit: netProfit, equity,
    liabilities_and_equity: money(liabilities + equity),
    balanced: money(assets - liabilities - equity) === 0,
  };
};

export function registerClosingReportRoutes({ app, auth, allow, query }) {
  const finance = [auth, allow('admin', 'accountant')];

  app.get('/api/db/finance/reports/trial-balance', ...finance, async (req, res) => {
    try {
      const range = parseRange(req.query);
      const resolved = await resolveRange({ query }, range);
      const report = await trialBalance({ query }, {
        from: resolved.from, to: resolved.to, excludeClosing: req.query.excludeClosing === 'true',
      });
      res.json({ ...report, from: resolved.from, to: resolved.to, year: resolved.year, exclude_closing: req.query.excludeClosing === 'true' });
    } catch (error) { fail(res, error, 'TRIAL_BALANCE_FAILED'); }
  });

  app.get('/api/db/finance/reports/income-statement', ...finance, async (req, res) => {
    try {
      const range = parseRange(req.query);
      const resolved = await resolveRange({ query }, range);
      const report = await incomeStatement({ query }, { from: resolved.from, to: resolved.to });
      res.json({ ...report, from: resolved.from, to: resolved.to, year: resolved.year });
    } catch (error) { fail(res, error, 'INCOME_STATEMENT_FAILED'); }
  });

  app.get('/api/db/finance/reports/balance-sheet', ...finance, async (req, res) => {
    try {
      const range = parseRange(req.query);
      const resolved = await resolveRange({ query }, range);
      const asOf = req.query.asOf && isoDate.safeParse(String(req.query.asOf)).success
        ? String(req.query.asOf) : resolved.to;
      const report = await balanceSheet({ query }, asOf);
      res.json({ ...report, year: resolved.year });
    } catch (error) { fail(res, error, 'BALANCE_SHEET_FAILED'); }
  });

  app.get('/api/db/finance/reports/closing-summary', ...finance, async (req, res) => {
    const fiscalYearId = String(req.query.fiscalYearId || '');
    if (!uuid.safeParse(fiscalYearId).success) return res.status(400).json({ error: 'INVALID_FISCAL_YEAR_ID' });
    try {
      const resolved = await resolveRange({ query }, { fiscalYearId });
      const year = resolved.year;
      const statement = await incomeStatement({ query }, { from: resolved.from, to: resolved.to });
      const balance = await balanceSheet({ query }, resolved.to);
      const trial = await trialBalance({ query }, { from: resolved.from, to: resolved.to, excludeClosing: false });
      const periods = (await query(
        `SELECT COUNT(*)::int AS total,
           COUNT(*) FILTER (WHERE status='open')::int AS open,
           COUNT(*) FILTER (WHERE status='locked')::int AS locked,
           COUNT(*) FILTER (WHERE status='closed')::int AS closed
         FROM accounting_periods WHERE fiscal_year_id=$1`, [year.id]
      )).rows[0];
      const drafts = (await query(
        `SELECT COUNT(*)::int AS total FROM journal_entries je
         JOIN accounting_periods p ON p.id=je.period_id
         WHERE p.fiscal_year_id=$1 AND je.status='draft'`, [year.id]
      )).rows[0].total;
      const closing = (await query(
        `SELECT c.*,u.full_name AS closed_by_name FROM fiscal_year_closings c
         LEFT JOIN app_users u ON u.id=c.closed_by
         WHERE c.fiscal_year_id=$1 AND c.reversed_at IS NULL
         ORDER BY c.closed_at DESC LIMIT 1`, [year.id]
      )).rows[0] || null;
      const retained = (await query(
        `SELECT COALESCE(SUM(jl.credit-jl.debit),0)::numeric AS balance
         FROM journal_lines jl JOIN journal_entries je ON je.id=jl.entry_id
         WHERE jl.account_code='3100' AND je.status IN ('posted','reversed')
           AND je.entry_date < ($1::date + interval '1 day')`, [resolved.to]
      )).rows[0].balance;
      res.json({
        year,
        periods: {
          total: num(periods.total), open: num(periods.open),
          locked: num(periods.locked), closed: num(periods.closed),
        },
        draft_entries: num(drafts),
        statement,
        balance,
        trial_balance_balanced: trial.balanced,
        retained_earnings: money(retained),
        closing: closing ? {
          id: closing.id, journal_entry_id: closing.journal_entry_id,
          revenue_total: money(closing.revenue_total), expense_total: money(closing.expense_total),
          net_profit: money(closing.net_profit), closed_by_name: closing.closed_by_name,
          closed_at: closing.closed_at,
        } : null,
      });
    } catch (error) { fail(res, error, 'CLOSING_SUMMARY_FAILED'); }
  });
}
