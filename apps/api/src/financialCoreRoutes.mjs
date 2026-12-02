import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import { postJournal, reverseJournal, resolvePeriod } from './db/financialAdapter.js';
import { buildJournal } from './services/financialPosting.mjs';

const num = value => Number(value || 0);
const money = value => Math.round((num(value) + Number.EPSILON) * 100) / 100;
const accountCode = z.string().regex(/^\d{2,10}$/, 'INVALID_ACCOUNT_CODE');
const uuid = z.string().uuid();
const journalDate = z.union([z.string().date(), z.string().datetime()]);

const httpStatus = error => {
  if (error?.status) return error.status;
  if (error?.code === '23505') return 409;
  if (error?.code === '23503') return 400;
  return 500;
};

const fail = (res, error, fallback = 'FINANCIAL_OPERATION_FAILED') => {
  const message = typeof error === 'string' ? error : error?.message || fallback;
  res.status(typeof error === 'string' ? 400 : httpStatus(error)).json({ error: message });
};

const audit = (client, actorId, action, entityType, entityId, metadata = {}) =>
  client.query(
    'INSERT INTO audit_events(actor_id,action,entity_type,entity_id,metadata) VALUES($1,$2,$3,$4,$5::jsonb)',
    [actorId, action, entityType, entityId, JSON.stringify(metadata)]
  );

const safeBuild = input => {
  try { return buildJournal(input); }
  catch (error) { throw Object.assign(new Error(error.message), { status: 400 }); }
};

export function registerFinancialCoreRoutes({ app, auth, allow, query, withTransaction }) {
  const finance = [auth, allow('admin', 'accountant')];
  const adminOnly = [auth, allow('admin')];

  // -------------------------------------------------------------------------
  // Overview / dashboard
  // -------------------------------------------------------------------------
  app.get('/api/db/finance/overview', ...finance, async (_req, res) => {
    try {
      const row = (await query(`SELECT
        COALESCE((SELECT SUM(jl.debit-jl.credit) FROM journal_lines jl JOIN journal_entries je ON je.id=jl.entry_id WHERE je.status IN ('posted','reversed') AND jl.account_code IN ('1000','1010')),0) AS cash,
        COALESCE((SELECT SUM(jl.debit-jl.credit) FROM journal_lines jl JOIN journal_entries je ON je.id=jl.entry_id WHERE je.status IN ('posted','reversed') AND jl.account_code='1100'),0) AS receivables,
        COALESCE((SELECT SUM(jl.credit-jl.debit) FROM journal_lines jl JOIN journal_entries je ON je.id=jl.entry_id WHERE je.status IN ('posted','reversed') AND jl.account_code='2000'),0) AS payables,
        COALESCE((SELECT SUM(jl.debit-jl.credit) FROM journal_lines jl JOIN journal_entries je ON je.id=jl.entry_id WHERE je.status IN ('posted','reversed') AND jl.account_code='1200'),0) AS inventory,
        COALESCE((SELECT SUM(jl.credit-jl.debit) FROM journal_lines jl JOIN journal_entries je ON je.id=jl.entry_id WHERE je.status IN ('posted','reversed') AND jl.account_code='4000'),0) AS revenue,
        COALESCE((SELECT SUM(jl.debit-jl.credit) FROM journal_lines jl JOIN journal_entries je ON je.id=jl.entry_id WHERE je.status IN ('posted','reversed') AND jl.account_code IN ('5000','5100','5500')),0) AS expenses,
        (SELECT COUNT(*) FROM journal_entries WHERE status='draft') AS draft_entries,
        (SELECT COUNT(*) FROM accounting_periods WHERE status<>'open') AS closed_periods,
        (SELECT COUNT(*) FROM pending_journal_queue WHERE status='pending') AS pending_journals`)).rows[0];
      res.json({
        cash: money(row.cash), receivables: money(row.receivables), payables: money(row.payables),
        inventory: money(row.inventory), revenue: money(row.revenue), expenses: money(row.expenses),
        net_profit: money(num(row.revenue) - num(row.expenses)),
        draft_entries: num(row.draft_entries), closed_periods: num(row.closed_periods),
        pending_journals: num(row.pending_journals),
      });
    } catch (error) { fail(res, error, 'FINANCE_OVERVIEW_FAILED'); }
  });

  // -------------------------------------------------------------------------
  // Chart of accounts
  // -------------------------------------------------------------------------
  app.get('/api/db/finance/accounts', ...finance, async (_req, res) => {
    try {
      const items = (await query(`SELECT ca.code,ca.name,ca.account_type,ca.normal_balance,ca.parent_code,ca.level,
        ca.is_postable,ca.active,ca.description,
        COALESCE(SUM(CASE WHEN je.id IS NOT NULL THEN jl.debit ELSE 0 END),0)::numeric AS debit,
        COALESCE(SUM(CASE WHEN je.id IS NOT NULL THEN jl.credit ELSE 0 END),0)::numeric AS credit
        FROM chart_accounts ca
        LEFT JOIN journal_lines jl ON jl.account_code=ca.code
        LEFT JOIN journal_entries je ON je.id=jl.entry_id AND je.status IN ('posted','reversed')
        GROUP BY ca.code ORDER BY ca.code`)).rows.map(row => ({
          ...row,
          debit: money(row.debit), credit: money(row.credit),
          balance: money(num(row.debit) - num(row.credit)),
        }));
      res.json({ items });
    } catch (error) { fail(res, error, 'ACCOUNTS_QUERY_FAILED'); }
  });

  app.post('/api/db/finance/accounts', ...finance, async (req, res) => {
    const parsed = z.object({
      code: accountCode, name: z.string().trim().min(2).max(160),
      accountType: z.enum(['asset', 'liability', 'equity', 'revenue', 'expense']),
      normalBalance: z.enum(['debit', 'credit']),
      parentCode: accountCode.nullable().optional(),
      isPostable: z.boolean().optional(),
      description: z.string().trim().max(300).nullable().optional(),
    }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_ACCOUNT' });
    try {
      const result = await withTransaction(async client => {
        let level = 1;
        if (parsed.data.parentCode) {
          const parent = (await client.query('SELECT level FROM chart_accounts WHERE code=$1', [parsed.data.parentCode])).rows[0];
          if (!parent) throw Object.assign(new Error('PARENT_ACCOUNT_NOT_FOUND'), { status: 400 });
          level = Number(parent.level) + 1;
        }
        const item = (await client.query(
          `INSERT INTO chart_accounts(code,name,account_type,normal_balance,parent_code,level,is_postable,description)
           VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
          [parsed.data.code, parsed.data.name, parsed.data.accountType, parsed.data.normalBalance,
            parsed.data.parentCode || null, level, parsed.data.isPostable !== false, parsed.data.description || null]
        )).rows[0];
        await audit(client, req.user.sub, 'account_created', 'chart_account', parsed.data.code, { name: parsed.data.name });
        return item;
      });
      res.status(201).json({ item: result });
    } catch (error) { fail(res, error, 'ACCOUNT_CREATE_FAILED'); }
  });

  app.patch('/api/db/finance/accounts/:code', ...finance, async (req, res) => {
    const parsed = z.object({
      name: z.string().trim().min(2).max(160).optional(),
      active: z.boolean().optional(),
      isPostable: z.boolean().optional(),
      description: z.string().trim().max(300).nullable().optional(),
    }).strict().safeParse(req.body);
    if (!parsed.success || Object.keys(parsed.data).length === 0) return res.status(400).json({ error: 'INVALID_ACCOUNT_UPDATE' });
    try {
      const sets = [];
      const values = [];
      for (const [key, value] of Object.entries(parsed.data)) {
        values.push(value);
        sets.push(`${key === 'isPostable' ? 'is_postable' : key}=$${values.length}`);
      }
      values.push(String(req.params.code));
      const item = (await query(`UPDATE chart_accounts SET ${sets.join(',')} WHERE code=$${values.length} RETURNING *`, values)).rows[0];
      if (!item) return res.status(404).json({ error: 'ACCOUNT_NOT_FOUND' });
      await query('INSERT INTO audit_events(actor_id,action,entity_type,entity_id,metadata) VALUES($1,$2,$3,$4,$5)',
        [req.user.sub, 'account_updated', 'chart_account', String(req.params.code), { fields: Object.keys(parsed.data) }]);
      res.json({ item });
    } catch (error) { fail(res, error, 'ACCOUNT_UPDATE_FAILED'); }
  });

  // -------------------------------------------------------------------------
  // Cost centers
  // -------------------------------------------------------------------------
  app.get('/api/db/finance/cost-centers', ...finance, async (_req, res) => {
    try {
      const items = (await query(`SELECT cc.id,cc.code,cc.name,cc.parent_id,cc.active,
        (SELECT COUNT(*) FROM journal_lines jl WHERE jl.cost_center_id=cc.id) AS usage_count
        FROM cost_centers cc ORDER BY cc.code`)).rows;
      res.json({ items });
    } catch (error) { fail(res, error, 'COST_CENTERS_QUERY_FAILED'); }
  });

  app.post('/api/db/finance/cost-centers', ...finance, async (req, res) => {
    const parsed = z.object({
      code: z.string().trim().min(1).max(20), name: z.string().trim().min(2).max(120),
      parentId: uuid.nullable().optional(),
    }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_COST_CENTER' });
    try {
      const item = (await query(
        'INSERT INTO cost_centers(code,name,parent_id) VALUES($1,$2,$3) RETURNING *',
        [parsed.data.code, parsed.data.name, parsed.data.parentId || null]
      )).rows[0];
      await query('INSERT INTO audit_events(actor_id,action,entity_type,entity_id,metadata) VALUES($1,$2,$3,$4,$5)',
        [req.user.sub, 'cost_center_created', 'cost_center', item.id, { code: item.code }]);
      res.status(201).json({ item });
    } catch (error) { fail(res, error, 'COST_CENTER_CREATE_FAILED'); }
  });

  // -------------------------------------------------------------------------
  // Fiscal years and accounting periods
  // -------------------------------------------------------------------------
  app.get('/api/db/finance/fiscal-years', ...finance, async (_req, res) => {
    try {
      const items = (await query(`SELECT fy.*,
        COALESCE(json_agg(json_build_object(
          'id',p.id,'period_no',p.period_no,'name',p.name,'starts_on',p.starts_on,
          'ends_on',p.ends_on,'status',p.status,'closed_at',p.closed_at
        ) ORDER BY p.period_no) FILTER (WHERE p.id IS NOT NULL),'[]'::json) AS periods
        FROM fiscal_years fy LEFT JOIN accounting_periods p ON p.fiscal_year_id=fy.id
        GROUP BY fy.id ORDER BY fy.starts_on DESC`)).rows;
      res.json({ items });
    } catch (error) { fail(res, error, 'FISCAL_YEARS_QUERY_FAILED'); }
  });

  app.post('/api/db/finance/fiscal-years', ...finance, async (req, res) => {
    const parsed = z.object({
      year: z.number().int().min(2000).max(2100),
      name: z.string().trim().min(2).max(120).optional(),
    }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_FISCAL_YEAR' });
    const year = parsed.data.year;
    try {
      const result = await withTransaction(async client => {
        const exists = (await client.query('SELECT 1 FROM fiscal_years WHERE code=$1', [`FY${year}`])).rows[0];
        if (exists) throw Object.assign(new Error('FISCAL_YEAR_EXISTS'), { status: 409 });
        const fy = (await client.query(
          `INSERT INTO fiscal_years(code,name,starts_on,ends_on)
           VALUES($1,$2,make_date($3,1,1),make_date($3,12,31)) RETURNING *`,
          [`FY${year}`, parsed.data.name || `السنة المالية ${year}`, year]
        )).rows[0];
        for (let month = 1; month <= 12; month += 1) {
          await client.query(
            `INSERT INTO accounting_periods(fiscal_year_id,period_no,name,starts_on,ends_on)
             VALUES($1,$2,$3,make_date($4,$2,1),(make_date($4,$2,1)+interval '1 month - 1 day')::date)`,
            [fy.id, month, `${month}/${year}`, year]
          );
        }
        await audit(client, req.user.sub, 'fiscal_year_created', 'fiscal_year', fy.id, { year });
        return fy;
      });
      res.status(201).json({ item: result });
    } catch (error) { fail(res, error, 'FISCAL_YEAR_CREATE_FAILED'); }
  });

  app.post('/api/db/finance/periods/:id/close', ...adminOnly, async (req, res) => {
    const parsed = z.object({ mode: z.enum(['locked', 'closed']).default('closed') }).strict().safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_PERIOD_CLOSE' });
    try {
      const result = await withTransaction(async client => {
        const period = (await client.query('SELECT * FROM accounting_periods WHERE id=$1 FOR UPDATE', [String(req.params.id)])).rows[0];
        if (!period) throw Object.assign(new Error('PERIOD_NOT_FOUND'), { status: 404 });
        if (period.status !== 'open') throw Object.assign(new Error('PERIOD_ALREADY_CLOSED'), { status: 409 });
        const drafts = (await client.query(
          "SELECT COUNT(*)::int AS total FROM journal_entries WHERE period_id=$1 AND status='draft'", [period.id]
        )).rows[0].total;
        if (Number(drafts) > 0) throw Object.assign(new Error('PERIOD_HAS_DRAFT_ENTRIES'), { status: 409 });
        const updated = (await client.query(
          'UPDATE accounting_periods SET status=$2,closed_by=$3,closed_at=now() WHERE id=$1 RETURNING *',
          [period.id, parsed.data.mode, req.user.sub]
        )).rows[0];
        await audit(client, req.user.sub, 'period_closed', 'accounting_period', period.id, { mode: parsed.data.mode });
        return updated;
      });
      res.json({ item: result });
    } catch (error) { fail(res, error, 'PERIOD_CLOSE_FAILED'); }
  });

  app.post('/api/db/finance/periods/:id/reopen', ...adminOnly, async (req, res) => {
    const parsed = z.object({ reason: z.string().trim().min(3).max(300) }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'REOPEN_REASON_REQUIRED' });
    try {
      const result = await withTransaction(async client => {
        const period = (await client.query('SELECT * FROM accounting_periods WHERE id=$1 FOR UPDATE', [String(req.params.id)])).rows[0];
        if (!period) throw Object.assign(new Error('PERIOD_NOT_FOUND'), { status: 404 });
        if (period.status === 'open') throw Object.assign(new Error('PERIOD_ALREADY_OPEN'), { status: 409 });
        const year = (await client.query('SELECT status FROM fiscal_years WHERE id=$1', [period.fiscal_year_id])).rows[0];
        if (year?.status === 'closed') throw Object.assign(new Error('FISCAL_YEAR_CLOSED'), { status: 409 });
        const updated = (await client.query(
          "UPDATE accounting_periods SET status='open',closed_by=NULL,closed_at=NULL WHERE id=$1 RETURNING *", [period.id]
        )).rows[0];
        await audit(client, req.user.sub, 'period_reopened', 'accounting_period', period.id, { reason: parsed.data.reason });
        return updated;
      });
      res.json({ item: result });
    } catch (error) { fail(res, error, 'PERIOD_REOPEN_FAILED'); }
  });

  // -------------------------------------------------------------------------
  // Journal vouchers
  // -------------------------------------------------------------------------
  app.get('/api/db/finance/journal-entries', ...finance, async (req, res) => {
    try {
      const limit = Math.max(1, Math.min(Number(req.query.limit) || 50, 200));
      const offset = Math.max(0, Number(req.query.offset) || 0);
      const where = [];
      const values = [];
      const add = (sql, value) => { values.push(value); where.push(sql.replace('?', `$${values.length}`)); };
      if (req.query.from) add('je.entry_date >= ?::date', String(req.query.from));
      if (req.query.to) add("je.entry_date < (?::date + interval '1 day')", String(req.query.to));
      if (req.query.status && ['draft', 'posted', 'reversed'].includes(String(req.query.status))) add('je.status = ?', String(req.query.status));
      if (req.query.voucherType && ['auto', 'manual', 'opening', 'closing', 'adjustment'].includes(String(req.query.voucherType))) add('je.voucher_type = ?', String(req.query.voucherType));
      if (req.query.accountCode && /^\d{2,10}$/.test(String(req.query.accountCode))) {
        add('EXISTS (SELECT 1 FROM journal_lines x WHERE x.entry_id=je.id AND x.account_code=?)', String(req.query.accountCode));
      }
      if (req.query.search) {
        const term = `%${String(req.query.search).slice(0, 80)}%`;
        values.push(term); const first = values.length;
        values.push(term); const second = values.length;
        where.push(`(je.description ILIKE $${first} OR COALESCE(je.reference,'') ILIKE $${second})`);
      }
      const clause = where.length ? ` WHERE ${where.join(' AND ')}` : '';
      const total = (await query(`SELECT COUNT(*)::int AS total FROM journal_entries je${clause}`, values)).rows[0].total;
      const entries = (await query(
        `SELECT je.*,u.full_name AS created_by_name,b.name AS branch_name,
          (SELECT COUNT(*)::int FROM journal_lines jl WHERE jl.entry_id=je.id) AS line_count
         FROM journal_entries je LEFT JOIN app_users u ON u.id=je.created_by
         LEFT JOIN branches b ON b.id=je.branch_id
         ${clause} ORDER BY je.entry_date DESC,je.created_at DESC LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
        [...values, limit, offset]
      )).rows;
      const ids = entries.map(entry => entry.id);
      const lines = ids.length ? (await query(
        `SELECT jl.entry_id,jl.account_code,ca.name AS account_name,jl.debit,jl.credit,jl.memo,jl.line_no,
          jl.cost_center_id,cc.name AS cost_center_name,
          jl.branch_id,b.name AS branch_name,jl.profit_center_id,pc.name AS profit_center_name
         FROM journal_lines jl LEFT JOIN chart_accounts ca ON ca.code=jl.account_code
         LEFT JOIN cost_centers cc ON cc.id=jl.cost_center_id
         LEFT JOIN branches b ON b.id=jl.branch_id
         LEFT JOIN profit_centers pc ON pc.id=jl.profit_center_id
         WHERE jl.entry_id=ANY($1::uuid[]) ORDER BY jl.entry_id,jl.line_no NULLS LAST,jl.id`, [ids]
      )).rows : [];
      const byEntry = new Map();
      for (const line of lines) {
        if (!byEntry.has(line.entry_id)) byEntry.set(line.entry_id, []);
        byEntry.get(line.entry_id).push(line);
      }
      res.json({ items: entries.map(entry => ({ ...entry, lines: byEntry.get(entry.id) || [] })), total, limit, offset });
    } catch (error) { fail(res, error, 'JOURNALS_QUERY_FAILED'); }
  });

  app.get('/api/db/finance/journal-entries/:id', ...finance, async (req, res) => {
    try {
      const entry = (await query('SELECT * FROM journal_entries WHERE id=$1', [String(req.params.id)])).rows[0];
      if (!entry) return res.status(404).json({ error: 'JOURNAL_NOT_FOUND' });
      const lines = (await query(
        `SELECT jl.*,ca.name AS account_name,cc.name AS cost_center_name,
          b.name AS branch_name,pc.name AS profit_center_name
         FROM journal_lines jl LEFT JOIN chart_accounts ca ON ca.code=jl.account_code
         LEFT JOIN cost_centers cc ON cc.id=jl.cost_center_id
         LEFT JOIN branches b ON b.id=jl.branch_id
         LEFT JOIN profit_centers pc ON pc.id=jl.profit_center_id
         WHERE jl.entry_id=$1 ORDER BY jl.line_no NULLS LAST,jl.id`, [entry.id]
      )).rows;
      res.json({ item: { ...entry, lines } });
    } catch (error) { fail(res, error, 'JOURNAL_QUERY_FAILED'); }
  });

  app.post('/api/db/finance/journal-entries', ...finance, async (req, res) => {
    const lineSchema = z.object({
      accountCode, debit: z.number().nonnegative().default(0), credit: z.number().nonnegative().default(0),
      memo: z.string().trim().max(300).optional(), costCenterId: uuid.nullable().optional(),
      branchId: uuid.nullable().optional(), profitCenterId: uuid.nullable().optional(),
      currency: z.string().length(3).optional(), exchangeRate: z.number().positive().optional(),
      foreignDebit: z.number().nonnegative().optional(), foreignCredit: z.number().nonnegative().optional(),
    }).strict();
    const parsed = z.object({
      date: journalDate,
      description: z.string().trim().min(3).max(300),
      reference: z.string().trim().max(80).optional(),
      currency: z.string().length(3).optional(),
      exchangeRate: z.number().positive().optional(),
      voucherType: z.enum(['manual', 'opening', 'closing', 'adjustment']).optional(),
      status: z.enum(['draft', 'posted']).optional(),
      branchId: uuid.nullable().optional(),
      lines: z.array(lineSchema).min(2).max(200),
    }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_JOURNAL' });
    try {
      const journal = safeBuild({
        sourceType: 'manual', sourceId: randomUUID(), date: parsed.data.date,
        description: parsed.data.description, reference: parsed.data.reference,
        currency: parsed.data.currency, exchangeRate: parsed.data.exchangeRate,
        voucherType: parsed.data.voucherType || 'manual', branchId: parsed.data.branchId || null,
        lines: parsed.data.lines,
      });
      const status = parsed.data.status || 'posted';
      const result = await withTransaction(async client => {
        if (status === 'posted') {
          const posted = await postJournal(client, journal, String(req.user.sub));
          await audit(client, req.user.sub, 'journal_posted', 'journal_entry', posted.id, { source: 'manual' });
          return { id: posted.id, status: 'posted', duplicate: posted.duplicate };
        }
        const period = await resolvePeriod(client, journal.date);
        if (period && period.status !== 'open') throw Object.assign(new Error('ACCOUNTING_PERIOD_CLOSED'), { status: 409 });
        const entry = (await client.query(
          `INSERT INTO journal_entries(id,source_type,source_id,entry_date,description,total_debit,total_credit,status,
             voucher_type,reference,currency,exchange_rate,period_id,created_by,notes,branch_id)
           VALUES($1,'manual',$2,$3,$4,$5,$6,'draft',$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`,
          [journal.sourceId, journal.sourceId, journal.date, journal.description, journal.totalDebit, journal.totalCredit,
            journal.voucherType, journal.reference, journal.currency, journal.exchangeRate, period?.id || null,
            String(req.user.sub), journal.notes, journal.branchId || null]
        )).rows[0];
        let lineNo = 1;
        for (const line of journal.lines) {
          await client.query(
            `INSERT INTO journal_lines(entry_id,account_code,debit,credit,memo,cost_center_id,line_no,currency,foreign_debit,foreign_credit,exchange_rate,branch_id,profit_center_id)
             VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
            [entry.id, line.accountCode, line.debit, line.credit, line.memo, line.costCenterId, lineNo++,
              line.currency || null, line.foreignDebit ?? null, line.foreignCredit ?? null, line.exchangeRate ?? null,
              line.branchId || null, line.profitCenterId || null]
          );
        }
        await audit(client, req.user.sub, 'journal_drafted', 'journal_entry', entry.id, { source: 'manual' });
        return { id: entry.id, status: 'draft', duplicate: false };
      });
      res.status(201).json({ item: result });
    } catch (error) { fail(res, error, 'JOURNAL_CREATE_FAILED'); }
  });

  app.post('/api/db/finance/journal-entries/:id/post', ...finance, async (req, res) => {
    try {
      const result = await withTransaction(async client => {
        const entry = (await client.query('SELECT * FROM journal_entries WHERE id=$1 FOR UPDATE', [String(req.params.id)])).rows[0];
        if (!entry) throw Object.assign(new Error('JOURNAL_NOT_FOUND'), { status: 404 });
        if (entry.status !== 'draft') throw Object.assign(new Error('JOURNAL_NOT_DRAFT'), { status: 409 });
        const period = await resolvePeriod(client, entry.entry_date);
        if (period && period.status !== 'open') throw Object.assign(new Error('ACCOUNTING_PERIOD_CLOSED'), { status: 409 });
        const accounts = (await client.query(
          `SELECT ca.code,ca.is_postable FROM chart_accounts ca
           WHERE ca.code IN (SELECT DISTINCT account_code FROM journal_lines WHERE entry_id=$1)`, [entry.id]
        )).rows;
        if (accounts.some(account => account.is_postable === false)) {
          throw Object.assign(new Error('JOURNAL_ACCOUNT_NOT_POSTABLE'), { status: 400 });
        }
        await client.query("UPDATE journal_entries SET status='posted',posted_at=now(),period_id=COALESCE($2,period_id) WHERE id=$1",
          [entry.id, period?.id || null]);
        await audit(client, req.user.sub, 'journal_posted', 'journal_entry', entry.id, { from: 'draft' });
        return { id: entry.id, status: 'posted' };
      });
      res.json({ item: result });
    } catch (error) { fail(res, error, 'JOURNAL_POST_FAILED'); }
  });

  app.post('/api/db/finance/journal-entries/:id/reverse', ...finance, async (req, res) => {
    const parsed = z.object({ reason: z.string().trim().min(3).max(300), date: journalDate.optional() }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'REVERSAL_REASON_REQUIRED' });
    try {
      const result = await withTransaction(async client => {
        const reversal = await reverseJournal(client, {
          entryId: String(req.params.id), actorId: String(req.user.sub),
          reason: parsed.data.reason, date: parsed.data.date,
        });
        await audit(client, req.user.sub, 'journal_reversed', 'journal_entry', String(req.params.id), {
          reversalId: reversal.id, reason: parsed.data.reason,
        });
        return reversal;
      });
      res.status(201).json({ item: result });
    } catch (error) { fail(res, error, 'JOURNAL_REVERSE_FAILED'); }
  });

  // -------------------------------------------------------------------------
  // Opening balances
  // -------------------------------------------------------------------------
  app.get('/api/db/finance/opening-balances', ...finance, async (req, res) => {
    const yearId = String(req.query.fiscalYearId || '');
    if (!uuid.safeParse(yearId).success) return res.status(400).json({ error: 'FISCAL_YEAR_REQUIRED' });
    try {
      const year = (await query('SELECT * FROM fiscal_years WHERE id=$1', [yearId])).rows[0];
      if (!year) return res.status(404).json({ error: 'FISCAL_YEAR_NOT_FOUND' });
      const items = (await query(
        `SELECT ob.id,ob.account_code,ca.name AS account_name,ob.cost_center_id,cc.name AS cost_center_name,ob.debit,ob.credit
         FROM opening_balances ob JOIN chart_accounts ca ON ca.code=ob.account_code
         LEFT JOIN cost_centers cc ON cc.id=ob.cost_center_id
         WHERE ob.fiscal_year_id=$1 ORDER BY ob.account_code`, [yearId]
      )).rows;
      const journal = (await query(
        "SELECT id,status FROM journal_entries WHERE source_type='opening' AND source_id=$1", [yearId]
      )).rows[0] || null;
      res.json({ year, items, journal });
    } catch (error) { fail(res, error, 'OPENING_BALANCES_QUERY_FAILED'); }
  });

  app.post('/api/db/finance/opening-balances', ...finance, async (req, res) => {
    const parsed = z.object({
      fiscalYearId: uuid,
      post: z.boolean().optional(),
      lines: z.array(z.object({
        accountCode, debit: z.number().nonnegative().default(0), credit: z.number().nonnegative().default(0),
        costCenterId: uuid.nullable().optional(),
      }).strict()).max(500),
    }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_OPENING_BALANCES' });
    try {
      const result = await withTransaction(async client => {
        const year = (await client.query('SELECT * FROM fiscal_years WHERE id=$1 FOR UPDATE', [parsed.data.fiscalYearId])).rows[0];
        if (!year) throw Object.assign(new Error('FISCAL_YEAR_NOT_FOUND'), { status: 404 });
        const existing = (await client.query(
          "SELECT id FROM journal_entries WHERE source_type='opening' AND source_id=$1", [year.id]
        )).rows[0];
        if (existing) throw Object.assign(new Error('OPENING_ALREADY_POSTED'), { status: 409 });
        await client.query('DELETE FROM opening_balances WHERE fiscal_year_id=$1', [year.id]);
        for (const line of parsed.data.lines) {
          if (!num(line.debit) && !num(line.credit)) continue;
          await client.query(
            `INSERT INTO opening_balances(fiscal_year_id,account_code,cost_center_id,debit,credit,created_by)
             VALUES($1,$2,$3,$4,$5,$6)`,
            [year.id, line.accountCode, line.costCenterId || null, money(line.debit), money(line.credit), String(req.user.sub)]
          );
        }
        let journalId = null;
        if (parsed.data.post) {
          const lines = parsed.data.lines.filter(line => num(line.debit) || num(line.credit)).map(line => ({
            accountCode: line.accountCode, debit: money(line.debit), credit: money(line.credit),
            memo: 'رصيد افتتاحي', costCenterId: line.costCenterId || null,
          }));
          const journal = safeBuild({
            sourceType: 'opening', sourceId: year.id, date: year.starts_on,
            description: `الأرصدة الافتتاحية ${year.name}`, voucherType: 'opening', lines,
          });
          const posted = await postJournal(client, journal, String(req.user.sub));
          journalId = posted.id;
        }
        await audit(client, req.user.sub, 'opening_balances_saved', 'fiscal_year', year.id, {
          lines: parsed.data.lines.length, posted: Boolean(parsed.data.post),
        });
        return { fiscalYearId: year.id, journalId, posted: Boolean(parsed.data.post) };
      });
      res.status(201).json({ item: result });
    } catch (error) { fail(res, error, 'OPENING_BALANCES_SAVE_FAILED'); }
  });

  // -------------------------------------------------------------------------
  // Account statement (running balance)
  // -------------------------------------------------------------------------
  app.get('/api/db/finance/account-statement/:code', ...finance, async (req, res) => {
    const code = String(req.params.code);
    if (!/^\d{2,10}$/.test(code)) return res.status(400).json({ error: 'INVALID_ACCOUNT_CODE' });
    const from = String(req.query.from || `${new Date().getFullYear()}-01-01`);
    const to = String(req.query.to || new Date().toISOString().slice(0, 10));
    try {
      const account = (await query('SELECT * FROM chart_accounts WHERE code=$1', [code])).rows[0];
      if (!account) return res.status(404).json({ error: 'ACCOUNT_NOT_FOUND' });
      const opening = (await query(
        `SELECT COALESCE(SUM(jl.debit-jl.credit),0) AS balance FROM journal_lines jl
         JOIN journal_entries je ON je.id=jl.entry_id
         WHERE je.status IN ('posted','reversed') AND jl.account_code=$1 AND je.entry_date < $2::date`, [code, from]
      )).rows[0].balance;
      const rows = (await query(
        `SELECT je.id AS entry_id,je.entry_date,je.description,je.source_type,je.reference,jl.debit,jl.credit,jl.memo
         FROM journal_lines jl JOIN journal_entries je ON je.id=jl.entry_id
         WHERE je.status IN ('posted','reversed') AND jl.account_code=$1 AND je.entry_date >= $2::date AND je.entry_date < ($3::date + interval '1 day')
         ORDER BY je.entry_date,je.created_at,jl.line_no`, [code, from, to]
      )).rows;
      let running = num(opening);
      const items = rows.map(row => {
        running = money(running + num(row.debit) - num(row.credit));
        return { ...row, debit: money(row.debit), credit: money(row.credit), balance: running };
      });
      res.json({ account, from, to, opening: money(opening), items, closing: running });
    } catch (error) { fail(res, error, 'ACCOUNT_STATEMENT_FAILED'); }
  });

  // -------------------------------------------------------------------------
  // Pending journal queue (visibility for operational failures)
  // -------------------------------------------------------------------------
  app.get('/api/db/finance/pending-journals', ...finance, async (_req, res) => {
    try {
      const items = (await query(
        'SELECT * FROM pending_journal_queue ORDER BY created_at DESC LIMIT 100'
      )).rows;
      res.json({ items });
    } catch (error) { fail(res, error, 'PENDING_JOURNALS_QUERY_FAILED'); }
  });
}
