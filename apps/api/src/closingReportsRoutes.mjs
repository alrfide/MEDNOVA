import { z } from 'zod';
import { sendCsv } from './services/csvExport.mjs';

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
       COALESCE(SUM(CASE WHEN je.entry_date >= $1::date AND je.entry_date < ($2::date + interval '1 day') THEN jl.debit ELSE 0 END),0)::numeric AS debit,
       COALESCE(SUM(CASE WHEN je.entry_date >= $1::date AND je.entry_date < ($2::date + interval '1 day') THEN jl.credit ELSE 0 END),0)::numeric AS credit
     FROM chart_accounts ca
     LEFT JOIN journal_lines jl ON jl.account_code=ca.code
     LEFT JOIN journal_entries je ON je.id=jl.entry_id AND je.status IN ('posted','reversed') ${closingFilter}
     WHERE ca.active=true
     GROUP BY ca.code,ca.name,ca.account_type,ca.normal_balance
     ORDER BY ca.code`,
    [from, to]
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
  // Revenue and expense signs come from the account type, not normal_balance:
  // a contra-revenue account (debit normal) must reduce revenue, and a
  // contra-expense account (credit normal) must reduce expenses. Using
  // normal_balance here would drop the contra balance from the balance sheet
  // and leave assets != liabilities + equity.
  const netByType = type => money(rows
    .filter(row => row.account_type === type)
    .reduce((sum, row) => sum + Number(row.net_debit || 0), 0));
  const revenue = money(-netByType('revenue'));
  const expenses = netByType('expense');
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

// Classified cash-flow statement. Cash accounts are 1000 cash, 1010 bank and
// 1050 cheques in hand. For every entry that touches cash, the non-cash lines
// mirror the cash movement (credit - debit), so each line can be classified
// without inventing a split. Closing vouchers are excluded because they only
// transfer revenue/expense to retained earnings and never represent a cash
// flow; opening vouchers are classified by their counterpart like any other
// entry.
const CASH_ACCOUNTS = ['1000', '1010', '1050'];
const CASH_FLOW_SECTIONS = [
  ['operating', 'الأنشطة التشغيلية'],
  ['investing', 'الأنشطة الاستثمارية'],
  ['financing', 'الأنشطة التمويلية'],
];
const CASH_FLOW_SECTION_LABELS = Object.fromEntries(CASH_FLOW_SECTIONS);
const OPERATING_ACCOUNTS = new Set([
  '1100', '1150', '1200', '1205', '2000', '2050', '2100', '2150', '2160',
  '2170', '2180', '2200', '2210', '2250',
]);
const INVESTING_ACCOUNTS = new Set(['1250', '1300']);
const FINANCING_ACCOUNTS = new Set(['2260', '3000', '3100', '3200']);
const INVESTING_SOURCES = new Set(['fixed_asset', 'asset_disposal']);
const FINANCING_SOURCES = new Set(['dividend_declaration', 'dividend_payment']);

const classifyCashFlow = (line, sourceType) => {
  if (INVESTING_SOURCES.has(sourceType)) return 'investing';
  if (FINANCING_SOURCES.has(sourceType)) return 'financing';
  const code = String(line.account_code);
  if (OPERATING_ACCOUNTS.has(code)) return 'operating';
  if (INVESTING_ACCOUNTS.has(code)) return 'investing';
  if (FINANCING_ACCOUNTS.has(code)) return 'financing';
  if (line.account_type === 'revenue' || line.account_type === 'expense') return 'operating';
  if (line.account_type === 'equity' || line.account_type === 'liability') return 'financing';
  return 'investing';
};

const cashFlowStatement = async (client, { from, to }) => {
  const entries = (await client.query(
    `SELECT je.id AS entry_id,je.source_type,
       jl.account_code,ca.name AS account_name,ca.account_type,jl.debit,jl.credit
     FROM journal_entries je
     JOIN journal_lines jl ON jl.entry_id=je.id
     JOIN chart_accounts ca ON ca.code=jl.account_code
     WHERE je.status IN ('posted','reversed')
       AND je.voucher_type <> 'closing'
       AND je.entry_date >= $1::date AND je.entry_date < ($2::date + interval '1 day')
       AND EXISTS (
         SELECT 1 FROM journal_lines c
         WHERE c.entry_id=je.id AND c.account_code=ANY($3::text[])
       )
     ORDER BY je.id,ca.code,jl.line_no NULLS LAST,jl.id`,
    [from, to, CASH_ACCOUNTS]
  )).rows;

  const groupedEntries = new Map();
  for (const row of entries) {
    const current = groupedEntries.get(row.entry_id) || { sourceType: row.source_type, lines: [] };
    current.lines.push(row);
    groupedEntries.set(row.entry_id, current);
  }

  const groupedItems = new Map();
  for (const entry of groupedEntries.values()) {
    for (const line of entry.lines) {
      if (CASH_ACCOUNTS.includes(String(line.account_code))) continue;
      const amount = money(num(line.credit) - num(line.debit));
      if (amount === 0) continue;
      const section = classifyCashFlow(line, entry.sourceType);
      const code = String(line.account_code);
      const key = `${section}|${code}|${entry.sourceType}`;
      const item = groupedItems.get(key) || {
        section, section_label: CASH_FLOW_SECTION_LABELS[section],
        account_code: code, account_name: line.account_name, source_type: entry.sourceType,
        inflow: 0, outflow: 0, amount: 0,
      };
      item.amount = money(item.amount + amount);
      item.inflow = money(item.inflow + Math.max(0, amount));
      item.outflow = money(item.outflow + Math.max(0, -amount));
      groupedItems.set(key, item);
    }
  }

  const sectionIndex = key => CASH_FLOW_SECTIONS.findIndex(([name]) => name === key);
  const items = [...groupedItems.values()].sort((a, b) =>
    sectionIndex(a.section) - sectionIndex(b.section) || a.account_code.localeCompare(b.account_code));

  const sections = Object.fromEntries(CASH_FLOW_SECTIONS.map(([key, label]) => {
    const rows = items.filter(item => item.section === key);
    return [key, {
      label,
      inflow: money(rows.reduce((sum, row) => sum + row.inflow, 0)),
      outflow: money(rows.reduce((sum, row) => sum + row.outflow, 0)),
      net: money(rows.reduce((sum, row) => sum + row.amount, 0)),
      items: rows,
    }];
  }));

  const balances = (await client.query(
    `SELECT
       COALESCE(SUM(CASE WHEN je.entry_date < $1::date THEN jl.debit-jl.credit ELSE 0 END),0)::numeric AS opening,
       COALESCE(SUM(jl.debit-jl.credit),0)::numeric AS closing
     FROM journal_lines jl
     JOIN journal_entries je ON je.id=jl.entry_id
     WHERE jl.account_code=ANY($3::text[])
       AND je.status IN ('posted','reversed')
       AND je.voucher_type <> 'closing'
       AND je.entry_date < ($2::date + interval '1 day')`,
    [from, to, CASH_ACCOUNTS]
  )).rows[0];
  const opening = money(balances.opening);
  const closing = money(balances.closing);
  const netChange = money(closing - opening);
  const classified = money(CASH_FLOW_SECTIONS.reduce((sum, [key]) => sum + sections[key].net, 0));
  return {
    from, to,
    opening_cash: opening, closing_cash: closing, net_change: netChange,
    operating: sections.operating, investing: sections.investing, financing: sections.financing,
    sections, items,
    balanced: money(classified - netChange) === 0,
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
      if (String(req.query.format) === 'csv') {
        return sendCsv(res, `trial-balance-${resolved.from}-${resolved.to}.csv`, [
          { key: 'account_code', label: 'رمز الحساب' },
          { key: 'account_name', label: 'اسم الحساب' },
          { key: 'account_type', label: 'النوع' },
          { key: 'opening', label: 'رصيد افتتاحي' },
          { key: 'debit', label: 'مدين' },
          { key: 'credit', label: 'دائن' },
          { key: 'closing_debit', label: 'رصيد مدين' },
          { key: 'closing_credit', label: 'رصيد دائن' },
        ], report.items);
      }
      res.json({ ...report, from: resolved.from, to: resolved.to, year: resolved.year, exclude_closing: req.query.excludeClosing === 'true' });
    } catch (error) { fail(res, error, 'TRIAL_BALANCE_FAILED'); }
  });

  app.get('/api/db/finance/reports/income-statement', ...finance, async (req, res) => {
    try {
      const range = parseRange(req.query);
      const resolved = await resolveRange({ query }, range);
      const report = await incomeStatement({ query }, { from: resolved.from, to: resolved.to });
      if (String(req.query.format) === 'csv') {
        return sendCsv(res, `income-statement-${resolved.from}-${resolved.to}.csv`, [
          { key: 'account_code', label: 'رمز الحساب' },
          { key: 'account_name', label: 'اسم الحساب' },
          { key: 'account_type', label: 'النوع' },
          { key: 'amount', label: 'المبلغ' },
        ], [
          ...report.items,
          { account_code: '', account_name: 'إجمالي الإيرادات', account_type: 'revenue', amount: report.revenue },
          { account_code: '', account_name: 'إجمالي المصروفات', account_type: 'expense', amount: report.expenses },
          { account_code: '', account_name: 'صافي الربح', account_type: 'net', amount: report.net_profit },
        ]);
      }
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
      if (String(req.query.format) === 'csv') {
        return sendCsv(res, `balance-sheet-${asOf}.csv`, [
          { key: 'account_code', label: 'رمز الحساب' },
          { key: 'account_name', label: 'اسم الحساب' },
          { key: 'account_type', label: 'النوع' },
          { key: 'balance', label: 'الرصيد' },
        ], [
          ...report.items,
          { account_code: '', account_name: 'إجمالي الأصول', account_type: 'asset', balance: report.assets },
          { account_code: '', account_name: 'إجمالي الالتزامات', account_type: 'liability', balance: report.liabilities },
          { account_code: '', account_name: 'إجمالي حقوق الملكية', account_type: 'equity', balance: report.equity },
        ]);
      }
      res.json({ ...report, year: resolved.year });
    } catch (error) { fail(res, error, 'BALANCE_SHEET_FAILED'); }
  });

  app.get('/api/db/finance/reports/equity-statement', ...finance, async (req, res) => {
    try {
      const range = parseRange(req.query);
      const resolved = await resolveRange({ query }, range);
      const trial = await trialBalance({ query }, { from: resolved.from, to: resolved.to, excludeClosing: false });
      const statement = await incomeStatement({ query }, { from: resolved.from, to: resolved.to });
      const items = trial.items.filter(row => row.account_type === 'equity');
      const equityAccounts = money(items.reduce((sum, row) => sum + row.closing_credit - row.closing_debit, 0));
      const report = {
        from: resolved.from, to: resolved.to, year: resolved.year,
        items,
        equity_accounts: equityAccounts,
        current_period_profit: statement.net_profit,
        total_equity: money(equityAccounts + statement.net_profit),
      };
      if (String(req.query.format) === 'csv') {
        return sendCsv(res, `equity-statement-${resolved.from}-${resolved.to}.csv`, [
          { key: 'account_code', label: 'رمز الحساب' },
          { key: 'account_name', label: 'اسم الحساب' },
          { key: 'opening', label: 'رصيد افتتاحي' },
          { key: 'debit', label: 'مدين' },
          { key: 'credit', label: 'دائن' },
          { key: 'closing_credit', label: 'رصيد دائن' },
        ], [
          ...items,
          { account_code: '', account_name: 'أرباح الفترة الحالية', opening: 0, debit: 0, credit: 0, closing_credit: statement.net_profit },
          { account_code: '', account_name: 'إجمالي حقوق الملكية', opening: 0, debit: 0, credit: 0, closing_credit: report.total_equity },
        ]);
      }
      res.json(report);
    } catch (error) { fail(res, error, 'EQUITY_STATEMENT_FAILED'); }
  });

  app.get('/api/db/finance/reports/cash-flow', ...finance, async (req, res) => {
    try {
      const range = parseRange(req.query);
      const resolved = await resolveRange({ query }, range);
      const report = await cashFlowStatement({ query }, { from: resolved.from, to: resolved.to });
      if (String(req.query.format) === 'csv') {
        const rows = [
          { section: 'الرصيد الافتتاحي', account_code: '', account_name: 'النقدية أول الفترة', inflow: '', outflow: '', amount: report.opening_cash },
          ...report.items.map(item => ({
            section: item.section_label, account_code: item.account_code,
            account_name: item.account_name, inflow: item.inflow, outflow: item.outflow, amount: item.amount,
          })),
          ...CASH_FLOW_SECTIONS.map(([key, label]) => ({
            section: label, account_code: '', account_name: 'صافي التدفق',
            inflow: report.sections[key].inflow, outflow: report.sections[key].outflow, amount: report.sections[key].net,
          })),
          { section: 'الرصيد الختامي', account_code: '', account_name: 'النقدية آخر الفترة', inflow: '', outflow: '', amount: report.closing_cash },
        ];
        return sendCsv(res, `cash-flow-${resolved.from}-${resolved.to}.csv`, [
          { key: 'section', label: 'القسم' },
          { key: 'account_code', label: 'رمز الحساب' },
          { key: 'account_name', label: 'البند' },
          { key: 'inflow', label: 'تدفق داخل' },
          { key: 'outflow', label: 'تدفق خارج' },
          { key: 'amount', label: 'الصافي' },
        ], rows);
      }
      res.json({ ...report, year: resolved.year });
    } catch (error) { fail(res, error, 'CASH_FLOW_FAILED'); }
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
