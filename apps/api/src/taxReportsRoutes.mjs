import { z } from 'zod';
import { postJournal } from './db/financialAdapter.js';
import { buildJournal } from './services/financialPosting.mjs';

const num = value => Number(value || 0);
const money = value => Math.round((num(value) + Number.EPSILON) * 100) / 100;
const uuid = z.string().uuid();
const isoDate = z.string().date();
const OUTPUT_ACCOUNT = '2200';
const INPUT_ACCOUNT = '1205';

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

const mapReturn = row => ({
  ...row,
  output_tax: money(row.output_tax),
  input_tax: money(row.input_tax),
  net_tax: money(row.net_tax),
});

const dateRange = (from, to) => {
  const start = from || `${new Date().getFullYear()}-01-01`;
  const end = to || new Date().toISOString().slice(0, 10);
  return { from: start, to: end };
};

// VAT output is the credit movement on the sales-tax payable account and input
// is the debit movement on the recoverable purchase-tax account, both limited
// to posted (and reversed) journals. The closing voucher is excluded so a
// closed year still reports its real tax movement.
const taxMovement = async (client, { from, to }) => {
  const row = (await client.query(
    `SELECT
       COALESCE(SUM(CASE WHEN jl.account_code=$3 THEN jl.credit-jl.debit ELSE 0 END),0)::numeric AS output_tax,
       COALESCE(SUM(CASE WHEN jl.account_code=$4 THEN jl.debit-jl.credit ELSE 0 END),0)::numeric AS input_tax,
       COUNT(DISTINCT je.id)::int AS journal_count
     FROM journal_lines jl JOIN journal_entries je ON je.id=jl.entry_id
     WHERE je.status IN ('posted','reversed')
       AND je.voucher_type <> 'closing'
       AND jl.account_code IN ($3,$4)
       AND je.entry_date >= $1::date AND je.entry_date < ($2::date + interval '1 day')`,
    [from, to, OUTPUT_ACCOUNT, INPUT_ACCOUNT]
  )).rows[0];
  const monthly = (await client.query(
    `SELECT to_char(date_trunc('month',je.entry_date),'YYYY-MM') AS month,
       COALESCE(SUM(CASE WHEN jl.account_code=$3 THEN jl.credit-jl.debit ELSE 0 END),0)::numeric AS output_tax,
       COALESCE(SUM(CASE WHEN jl.account_code=$4 THEN jl.debit-jl.credit ELSE 0 END),0)::numeric AS input_tax
     FROM journal_lines jl JOIN journal_entries je ON je.id=jl.entry_id
     WHERE je.status IN ('posted','reversed')
       AND je.voucher_type <> 'closing'
       AND jl.account_code IN ($3,$4)
       AND je.entry_date >= $1::date AND je.entry_date < ($2::date + interval '1 day')
     GROUP BY 1 ORDER BY 1`,
    [from, to, OUTPUT_ACCOUNT, INPUT_ACCOUNT]
  )).rows.map(item => {
    const output = money(item.output_tax);
    const input = money(item.input_tax);
    return { month: item.month, output_tax: output, input_tax: input, net_tax: money(output - input) };
  });
  const output = money(row.output_tax);
  const input = money(row.input_tax);
  return {
    output_tax: output, input_tax: input, net_tax: money(output - input),
    journal_count: num(row.journal_count), monthly,
  };
};

export function registerTaxReportRoutes({ app, auth, allow, query, withTransaction }) {
  const finance = [auth, allow('admin', 'accountant')];

  app.get('/api/db/finance/tax/codes', ...finance, async (_req, res) => {
    try {
      const items = (await query(
        `SELECT t.*,ca.name AS account_name FROM tax_codes t
         LEFT JOIN chart_accounts ca ON ca.code=t.account_code
         WHERE t.active=true ORDER BY t.rate,t.code`
      )).rows.map(row => ({ ...row, rate: Number(row.rate) }));
      res.json({ items });
    } catch (error) { fail(res, error, 'TAX_CODES_QUERY_FAILED'); }
  });

  app.get('/api/db/finance/tax/summary', ...finance, async (req, res) => {
    const parsed = z.object({
      from: isoDate.optional(), to: isoDate.optional(), taxCode: z.string().trim().max(20).optional(),
    }).safeParse({ from: req.query.from, to: req.query.to, taxCode: req.query.taxCode });
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_TAX_RANGE' });
    const { from, to } = dateRange(parsed.data.from, parsed.data.to);
    if (from > to) return res.status(400).json({ error: 'INVALID_TAX_RANGE' });
    try {
      const code = parsed.data.taxCode || 'VAT5';
      const tax = (await query('SELECT * FROM tax_codes WHERE code=$1', [code])).rows[0];
      if (!tax) return res.status(404).json({ error: 'TAX_CODE_NOT_FOUND' });
      const movement = await taxMovement({ query }, { from, to });
      res.json({
        tax_code: code, tax_name: tax.name, rate: Number(tax.rate),
        from, to,
        output_account: tax.account_code || OUTPUT_ACCOUNT, input_account: INPUT_ACCOUNT,
        ...movement,
      });
    } catch (error) { fail(res, error, 'TAX_SUMMARY_FAILED'); }
  });

  app.get('/api/db/finance/tax/returns', ...finance, async (req, res) => {
    try {
      const status = ['draft', 'filed', 'paid'].includes(String(req.query.status)) ? String(req.query.status) : '';
      const items = (await query(
        `SELECT r.*,fy.name AS fiscal_year_name,u.full_name AS filed_by_name
         FROM tax_returns r LEFT JOIN fiscal_years fy ON fy.id=r.fiscal_year_id
         LEFT JOIN app_users u ON u.id=r.filed_by
         WHERE ($1='' OR r.status=$1) ORDER BY r.period_end DESC,r.created_at DESC`, [status]
      )).rows.map(mapReturn);
      res.json({ items });
    } catch (error) { fail(res, error, 'TAX_RETURNS_QUERY_FAILED'); }
  });

  app.post('/api/db/finance/tax/returns', ...finance, async (req, res) => {
    const parsed = z.object({
      taxCode: z.string().trim().min(1).max(20).default('VAT5'),
      periodStart: isoDate, periodEnd: isoDate,
      fiscalYearId: uuid.nullable().optional(),
      notes: z.string().trim().max(500).nullable().optional(),
    }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_TAX_RETURN' });
    if (parsed.data.periodStart > parsed.data.periodEnd) return res.status(400).json({ error: 'INVALID_TAX_RANGE' });
    try {
      const result = await withTransaction(async client => {
        const tax = (await client.query('SELECT * FROM tax_codes WHERE code=$1', [parsed.data.taxCode])).rows[0];
        if (!tax) throw Object.assign(new Error('TAX_CODE_NOT_FOUND'), { status: 404 });
        if (parsed.data.fiscalYearId) {
          const year = (await client.query('SELECT id FROM fiscal_years WHERE id=$1', [parsed.data.fiscalYearId])).rows[0];
          if (!year) throw Object.assign(new Error('FISCAL_YEAR_NOT_FOUND'), { status: 404 });
        }
        const existing = (await client.query(
          'SELECT * FROM tax_returns WHERE tax_code=$1 AND period_start=$2 AND period_end=$3 FOR UPDATE',
          [parsed.data.taxCode, parsed.data.periodStart, parsed.data.periodEnd]
        )).rows[0];
        if (existing && existing.status !== 'draft') {
          throw Object.assign(new Error('TAX_RETURN_ALREADY_FILED'), { status: 409 });
        }
        const movement = await taxMovement(client, { from: parsed.data.periodStart, to: parsed.data.periodEnd });
        let item;
        if (existing) {
          item = (await client.query(
            `UPDATE tax_returns SET output_tax=$2,input_tax=$3,net_tax=$4,fiscal_year_id=$5,notes=$6
             WHERE id=$1 RETURNING *`,
            [existing.id, movement.output_tax, movement.input_tax, movement.net_tax,
              parsed.data.fiscalYearId || null, parsed.data.notes || null]
          )).rows[0];
        } else {
          item = (await client.query(
            `INSERT INTO tax_returns(tax_code,fiscal_year_id,period_start,period_end,output_tax,input_tax,net_tax,notes,created_by)
             VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
            [parsed.data.taxCode, parsed.data.fiscalYearId || null, parsed.data.periodStart, parsed.data.periodEnd,
              movement.output_tax, movement.input_tax, movement.net_tax, parsed.data.notes || null, String(req.user.sub)]
          )).rows[0];
        }
        await audit(client, req.user.sub, 'tax_return_saved', 'tax_return', item.id, {
          periodStart: item.period_start, periodEnd: item.period_end, netTax: movement.net_tax,
        });
        return mapReturn(item);
      });
      res.status(201).json({ item: result });
    } catch (error) { fail(res, error, 'TAX_RETURN_CREATE_FAILED'); }
  });

  app.post('/api/db/finance/tax/returns/:id/file', ...finance, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return res.status(400).json({ error: 'INVALID_TAX_RETURN_ID' });
    try {
      const item = (await query(
        `UPDATE tax_returns SET status='filed',filed_by=$2,filed_at=now()
         WHERE id=$1 AND status='draft' RETURNING *`,
        [String(req.params.id), String(req.user.sub)]
      )).rows[0];
      if (!item) {
        const existing = (await query('SELECT status FROM tax_returns WHERE id=$1', [String(req.params.id)])).rows[0];
        if (!existing) return res.status(404).json({ error: 'TAX_RETURN_NOT_FOUND' });
        return res.status(409).json({ error: 'TAX_RETURN_ALREADY_FILED' });
      }
      await query('INSERT INTO audit_events(actor_id,action,entity_type,entity_id,metadata) VALUES($1,$2,$3,$4,$5)',
        [req.user.sub, 'tax_return_filed', 'tax_return', item.id, { netTax: money(item.net_tax) }]);
      res.json({ item: mapReturn(item) });
    } catch (error) { fail(res, error, 'TAX_RETURN_FILE_FAILED'); }
  });

  app.post('/api/db/finance/tax/returns/:id/pay', ...finance, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return res.status(400).json({ error: 'INVALID_TAX_RETURN_ID' });
    const parsed = z.object({
      method: z.enum(['bank', 'cash']).default('bank'),
      date: isoDate.optional(),
    }).strict().safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_TAX_PAYMENT' });
    try {
      const result = await withTransaction(async client => {
        const item = (await client.query('SELECT * FROM tax_returns WHERE id=$1 FOR UPDATE', [String(req.params.id)])).rows[0];
        if (!item) throw Object.assign(new Error('TAX_RETURN_NOT_FOUND'), { status: 404 });
        if (item.status === 'paid') throw Object.assign(new Error('TAX_RETURN_ALREADY_PAID'), { status: 409 });
        if (item.status !== 'filed') throw Object.assign(new Error('TAX_RETURN_NOT_FILED'), { status: 409 });
        if (money(item.net_tax) <= 0) throw Object.assign(new Error('TAX_RETURN_NOTHING_TO_PAY'), { status: 409 });

        const journal = buildJournal({
          sourceType: 'tax_payment', sourceId: item.id,
          date: parsed.data.date || new Date().toISOString().slice(0, 10),
          description: `سداد ضريبة ${item.tax_code} للفترة ${item.period_start} → ${item.period_end}`,
          voucherType: 'auto',
          lines: [
            { accountCode: OUTPUT_ACCOUNT, debit: money(item.net_tax), memo: 'سداد ضريبة القيمة المضافة' },
            { accountCode: parsed.data.method === 'bank' ? '1010' : '1000', credit: money(item.net_tax), memo: 'صرف ضريبة' },
          ],
        });
        const posted = await postJournal(client, journal, String(req.user.sub));
        const updated = (await client.query(
          `UPDATE tax_returns SET status='paid',journal_entry_id=$2,paid_by=$3,paid_at=now()
           WHERE id=$1 RETURNING *`,
          [item.id, posted.id, String(req.user.sub)]
        )).rows[0];
        await audit(client, req.user.sub, 'tax_return_paid', 'tax_return', item.id, {
          journalEntryId: posted.id, netTax: money(item.net_tax),
        });
        return { return: mapReturn(updated), journalEntryId: posted.id };
      });
      res.status(201).json({ item: result });
    } catch (error) { fail(res, error, 'TAX_RETURN_PAYMENT_FAILED'); }
  });

  app.delete('/api/db/finance/tax/returns/:id', ...finance, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return res.status(400).json({ error: 'INVALID_TAX_RETURN_ID' });
    try {
      const item = (await query("DELETE FROM tax_returns WHERE id=$1 AND status='draft' RETURNING id", [String(req.params.id)])).rows[0];
      if (!item) {
        const existing = (await query('SELECT status FROM tax_returns WHERE id=$1', [String(req.params.id)])).rows[0];
        if (!existing) return res.status(404).json({ error: 'TAX_RETURN_NOT_FOUND' });
        return res.status(409).json({ error: 'TAX_RETURN_FILED_CANNOT_DELETE' });
      }
      await query('DELETE FROM audit_events WHERE entity_type=$1 AND entity_id=$2', ['tax_return', item.id]);
      res.json({ removed: true });
    } catch (error) { fail(res, error, 'TAX_RETURN_DELETE_FAILED'); }
  });
}
