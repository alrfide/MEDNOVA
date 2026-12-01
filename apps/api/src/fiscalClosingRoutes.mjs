import { z } from 'zod';
import { postJournal, reverseJournal } from './db/financialAdapter.js';
import { buildJournal } from './services/financialPosting.mjs';

const num = value => Number(value || 0);
const money = value => Math.round((num(value) + Number.EPSILON) * 100) / 100;
const uuid = z.string().uuid();
const RETAINED_EARNINGS = '3100';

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

// Revenue and expense movement for the year, excluding earlier closing entries
// so a reopened and re-closed year starts from the same operational balances.
const yearBalances = async (client, year) => {
  const rows = (await client.query(
    `SELECT ca.code AS account_code,ca.name AS account_name,ca.account_type,
       COALESCE(SUM(jl.debit),0)::numeric AS debit,
       COALESCE(SUM(jl.credit),0)::numeric AS credit
     FROM chart_accounts ca
     JOIN journal_lines jl ON jl.account_code=ca.code
     JOIN journal_entries je ON je.id=jl.entry_id
     WHERE ca.account_type IN ('revenue','expense')
       AND ca.is_postable=true
       AND je.status IN ('posted','reversed')
       AND je.voucher_type <> 'closing'
       AND je.entry_date BETWEEN $1::date AND $2::date
     GROUP BY ca.code,ca.name,ca.account_type
     ORDER BY ca.code`,
    [year.starts_on, year.ends_on]
  )).rows;
  return rows.map(row => {
    const balance = money(row.account_type === 'revenue'
      ? num(row.credit) - num(row.debit)
      : num(row.debit) - num(row.credit));
    return {
      account_code: row.account_code, account_name: row.account_name,
      account_type: row.account_type, balance,
    };
  }).filter(row => row.balance !== 0);
};

const summarize = rows => {
  const revenue = money(rows.filter(row => row.account_type === 'revenue').reduce((sum, row) => sum + row.balance, 0));
  const expense = money(rows.filter(row => row.account_type === 'expense').reduce((sum, row) => sum + row.balance, 0));
  return { revenue, expense, net_profit: money(revenue - expense) };
};

const closingLines = (rows, netProfit) => {
  const lines = [];
  for (const row of rows) {
    if (row.account_type === 'revenue') {
      lines.push(row.balance > 0
        ? { accountCode: row.account_code, debit: row.balance, memo: 'إقفال إيراد' }
        : { accountCode: row.account_code, credit: -row.balance, memo: 'إقفال إيراد' });
    } else {
      lines.push(row.balance > 0
        ? { accountCode: row.account_code, credit: row.balance, memo: 'إقفال مصروف' }
        : { accountCode: row.account_code, debit: -row.balance, memo: 'إقفال مصروف' });
    }
  }
  if (netProfit > 0) lines.push({ accountCode: RETAINED_EARNINGS, credit: netProfit, memo: 'صافي ربح السنة' });
  if (netProfit < 0) lines.push({ accountCode: RETAINED_EARNINGS, debit: -netProfit, memo: 'صافي خسارة السنة' });
  return lines;
};

export function registerFiscalClosingRoutes({ app, auth, allow, query, withTransaction }) {
  const finance = [auth, allow('admin', 'accountant')];
  const adminOnly = [auth, allow('admin')];

  // -------------------------------------------------------------------------
  // Closing preview and status
  // -------------------------------------------------------------------------
  app.get('/api/db/finance/fiscal-years/:id/closing', ...finance, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return res.status(400).json({ error: 'INVALID_FISCAL_YEAR_ID' });
    try {
      const year = (await query(
        `SELECT id,code,name,status,
           to_char(starts_on,'YYYY-MM-DD') AS starts_on,
           to_char(ends_on,'YYYY-MM-DD') AS ends_on
         FROM fiscal_years WHERE id=$1`, [String(req.params.id)]
      )).rows[0];
      if (!year) return res.status(404).json({ error: 'FISCAL_YEAR_NOT_FOUND' });
      const rows = await yearBalances({ query }, year);
      const totals = summarize(rows);
      const closing = (await query(
        `SELECT c.*,u.full_name AS closed_by_name
         FROM fiscal_year_closings c LEFT JOIN app_users u ON u.id=c.closed_by
         WHERE c.fiscal_year_id=$1 AND c.reversed_at IS NULL
         ORDER BY c.closed_at DESC LIMIT 1`, [year.id]
      )).rows[0] || null;
      const drafts = (await query(
        `SELECT COUNT(*)::int AS total FROM journal_entries je
         JOIN accounting_periods p ON p.id=je.period_id
         WHERE p.fiscal_year_id=$1 AND je.status='draft'`, [year.id]
      )).rows[0].total;
      res.json({
        year: { id: year.id, code: year.code, name: year.name, starts_on: year.starts_on, ends_on: year.ends_on, status: year.status },
        items: rows,
        totals,
        draft_entries: num(drafts),
        closing: closing ? {
          ...closing,
          revenue_total: money(closing.revenue_total),
          expense_total: money(closing.expense_total),
          net_profit: money(closing.net_profit),
        } : null,
      });
    } catch (error) { fail(res, error, 'YEAR_CLOSING_QUERY_FAILED'); }
  });

  // -------------------------------------------------------------------------
  // Close the year: post the closing entry, close periods and the year
  // -------------------------------------------------------------------------
  app.post('/api/db/finance/fiscal-years/:id/close-year', ...finance, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return res.status(400).json({ error: 'INVALID_FISCAL_YEAR_ID' });
    try {
      const result = await withTransaction(async client => {
        const year = (await client.query('SELECT * FROM fiscal_years WHERE id=$1 FOR UPDATE', [String(req.params.id)])).rows[0];
        if (!year) throw Object.assign(new Error('FISCAL_YEAR_NOT_FOUND'), { status: 404 });
        if (year.status === 'closed') throw Object.assign(new Error('FISCAL_YEAR_ALREADY_CLOSED'), { status: 409 });

        const drafts = (await client.query(
          `SELECT COUNT(*)::int AS total FROM journal_entries je
           JOIN accounting_periods p ON p.id=je.period_id
           WHERE p.fiscal_year_id=$1 AND je.status='draft'`, [year.id]
        )).rows[0].total;
        if (num(drafts) > 0) throw Object.assign(new Error('YEAR_HAS_DRAFT_ENTRIES'), { status: 409 });

        const rows = await yearBalances(client, year);
        const totals = summarize(rows);
        const closing = (await client.query(
          `INSERT INTO fiscal_year_closings(fiscal_year_id,revenue_total,expense_total,net_profit,closed_by)
           VALUES($1,$2,$3,$4,$5) RETURNING *`,
          [year.id, totals.revenue, totals.expense, totals.net_profit, req.user.sub]
        )).rows[0];

        let journalId = null;
        const lines = closingLines(rows, totals.net_profit);
        if (lines.length >= 2) {
          const journal = buildJournal({
            sourceType: 'year_close', sourceId: closing.id, date: year.ends_on,
            description: `إقفال السنة المالية ${year.name}`, voucherType: 'closing', lines,
          });
          const posted = await postJournal(client, journal, String(req.user.sub));
          journalId = posted.id;
          await client.query('UPDATE fiscal_year_closings SET journal_entry_id=$2 WHERE id=$1', [closing.id, journalId]);
        }

        await client.query(
          "UPDATE accounting_periods SET status='closed',closed_by=$2,closed_at=now() WHERE fiscal_year_id=$1 AND status<>'closed'",
          [year.id, req.user.sub]
        );
        await client.query(
          "UPDATE fiscal_years SET status='closed',closed_by=$2,closed_at=now() WHERE id=$1",
          [year.id, req.user.sub]
        );
        await audit(client, req.user.sub, 'fiscal_year_closed', 'fiscal_year', year.id, {
          closingId: closing.id, journalEntryId: journalId, ...totals,
        });
        return {
          closing: {
            id: closing.id, journal_entry_id: journalId,
            revenue_total: totals.revenue, expense_total: totals.expense, net_profit: totals.net_profit,
          },
          items: rows,
        };
      });
      res.status(201).json({ item: result });
    } catch (error) { fail(res, error, 'YEAR_CLOSE_FAILED'); }
  });

  // -------------------------------------------------------------------------
  // Reopen a closed year: reverse the closing entry and reopen its periods
  // -------------------------------------------------------------------------
  app.post('/api/db/finance/fiscal-years/:id/reopen-year', ...adminOnly, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return res.status(400).json({ error: 'INVALID_FISCAL_YEAR_ID' });
    const parsed = z.object({ reason: z.string().trim().min(3).max(300) }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'REOPEN_REASON_REQUIRED' });
    try {
      const result = await withTransaction(async client => {
        const year = (await client.query('SELECT * FROM fiscal_years WHERE id=$1 FOR UPDATE', [String(req.params.id)])).rows[0];
        if (!year) throw Object.assign(new Error('FISCAL_YEAR_NOT_FOUND'), { status: 404 });
        const closing = (await client.query(
          'SELECT * FROM fiscal_year_closings WHERE fiscal_year_id=$1 AND reversed_at IS NULL FOR UPDATE', [year.id]
        )).rows[0];
        if (!closing) throw Object.assign(new Error('FISCAL_YEAR_NOT_CLOSED'), { status: 409 });

        const later = (await client.query(
          "SELECT 1 FROM fiscal_years WHERE starts_on > $1::date AND status='closed' LIMIT 1", [year.ends_on]
        )).rows[0];
        if (later) throw Object.assign(new Error('LATER_FISCAL_YEAR_CLOSED'), { status: 409 });

        await client.query(
          "UPDATE accounting_periods SET status='open',closed_by=NULL,closed_at=NULL WHERE fiscal_year_id=$1",
          [year.id]
        );

        let reversalId = null;
        if (closing.journal_entry_id) {
          const reversal = await reverseJournal(client, {
            entryId: closing.journal_entry_id, actorId: String(req.user.sub),
            reason: parsed.data.reason, date: year.ends_on,
          });
          reversalId = reversal.id;
        }

        await client.query(
          `UPDATE fiscal_year_closings
           SET reversed_by=$2,reversed_at=now(),reversal_journal_id=$3,reopen_reason=$4
           WHERE id=$1`,
          [closing.id, req.user.sub, reversalId, parsed.data.reason]
        );
        await client.query(
          "UPDATE fiscal_years SET status='open',closed_by=NULL,closed_at=NULL WHERE id=$1", [year.id]
        );
        await audit(client, req.user.sub, 'fiscal_year_reopened', 'fiscal_year', year.id, {
          closingId: closing.id, reversalJournalId: reversalId, reason: parsed.data.reason,
        });
        return { fiscalYearId: year.id, reversalJournalId: reversalId, reason: parsed.data.reason };
      });
      res.json({ item: result });
    } catch (error) { fail(res, error, 'YEAR_REOPEN_FAILED'); }
  });
}
