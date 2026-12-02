import { z } from 'zod';
import { postJournal, reverseJournal, resolvePeriod } from './db/financialAdapter.js';
import { buildJournal } from './services/financialPosting.mjs';

const num = value => Number(value || 0);
const money = value => Math.round((num(value) + Number.EPSILON) * 100) / 100;
const uuid = z.string().uuid();
const isoDate = z.string().date();
const DIVIDENDS_DECLARED = '3200';
const DIVIDENDS_PAYABLE = '2260';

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

const mapDeclaration = row => ({
  ...row,
  total_amount: money(row.total_amount),
  line_count: num(row.line_count),
});

export function registerApprovalDividendRoutes({ app, auth, allow, query, withTransaction }) {
  const finance = [auth, allow('admin', 'accountant')];

  // -------------------------------------------------------------------------
  // Journal approval workflow
  // -------------------------------------------------------------------------
  app.get('/api/db/finance/approvals', ...finance, async (req, res) => {
    const status = ['pending', 'approved', 'rejected', 'cancelled'].includes(String(req.query.status))
      ? String(req.query.status) : '';
    try {
      const items = (await query(
        `SELECT ar.*,je.description AS journal_description,je.entry_date,je.status AS journal_status,
           je.total_debit::float8 AS total_debit,je.total_credit::float8 AS total_credit,
           ru.full_name AS requested_by_name,du.full_name AS decided_by_name
         FROM approval_requests ar
         JOIN journal_entries je ON je.id=ar.entity_id
         LEFT JOIN app_users ru ON ru.id=ar.requested_by
         LEFT JOIN app_users du ON du.id=ar.decided_by
         WHERE ($1='' OR ar.status=$1)
         ORDER BY ar.requested_at DESC LIMIT 200`,
        [status]
      )).rows;
      res.json({ items });
    } catch (error) { fail(res, error, 'APPROVALS_QUERY_FAILED'); }
  });

  app.post('/api/db/finance/approvals', ...finance, async (req, res) => {
    const parsed = z.object({
      journalEntryId: uuid,
      notes: z.string().trim().max(300).optional(),
    }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_APPROVAL_REQUEST' });
    try {
      const item = await withTransaction(async client => {
        const journal = (await client.query('SELECT * FROM journal_entries WHERE id=$1 FOR UPDATE', [parsed.data.journalEntryId])).rows[0];
        if (!journal) throw Object.assign(new Error('JOURNAL_NOT_FOUND'), { status: 404 });
        if (journal.status !== 'draft') throw Object.assign(new Error('JOURNAL_NOT_DRAFT'), { status: 409 });
        const existing = (await client.query(
          "SELECT id FROM approval_requests WHERE entity_type='journal_entry' AND entity_id=$1 AND status='pending'",
          [journal.id]
        )).rows[0];
        if (existing) throw Object.assign(new Error('APPROVAL_ALREADY_PENDING'), { status: 409 });
        const created = (await client.query(
          `INSERT INTO approval_requests(entity_type,entity_id,requested_by,notes)
           VALUES('journal_entry',$1,$2,$3) RETURNING *`,
          [journal.id, String(req.user.sub), parsed.data.notes || null]
        )).rows[0];
        await audit(client, req.user.sub, 'approval_requested', 'approval_request', created.id, { journalEntryId: journal.id });
        return created;
      });
      res.status(201).json({ item });
    } catch (error) { fail(res, error, 'APPROVAL_REQUEST_FAILED'); }
  });

  app.post('/api/db/finance/approvals/:id/approve', ...finance, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return res.status(400).json({ error: 'INVALID_APPROVAL_ID' });
    try {
      const result = await withTransaction(async client => {
        const request = (await client.query('SELECT * FROM approval_requests WHERE id=$1 FOR UPDATE', [String(req.params.id)])).rows[0];
        if (!request) throw Object.assign(new Error('APPROVAL_NOT_FOUND'), { status: 404 });
        if (request.status !== 'pending') throw Object.assign(new Error('APPROVAL_NOT_PENDING'), { status: 409 });
        const entry = (await client.query('SELECT * FROM journal_entries WHERE id=$1 FOR UPDATE', [request.entity_id])).rows[0];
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
        await client.query(
          "UPDATE journal_entries SET status='posted',posted_at=now(),approved_by=$2,period_id=COALESCE($3,period_id) WHERE id=$1",
          [entry.id, String(req.user.sub), period?.id || null]
        );
        const updated = (await client.query(
          `UPDATE approval_requests SET status='approved',decided_by=$2,decided_at=now()
           WHERE id=$1 RETURNING *`, [request.id, String(req.user.sub)]
        )).rows[0];
        await audit(client, req.user.sub, 'approval_approved', 'approval_request', request.id, {
          journalEntryId: entry.id,
        });
        return { request: updated, journalEntryId: entry.id };
      });
      res.json({ item: result });
    } catch (error) { fail(res, error, 'APPROVAL_APPROVE_FAILED'); }
  });

  app.post('/api/db/finance/approvals/:id/reject', ...finance, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return res.status(400).json({ error: 'INVALID_APPROVAL_ID' });
    const parsed = z.object({ reason: z.string().trim().min(2).max(300) }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'APPROVAL_REASON_REQUIRED' });
    try {
      const item = await withTransaction(async client => {
        const request = (await client.query('SELECT * FROM approval_requests WHERE id=$1 FOR UPDATE', [String(req.params.id)])).rows[0];
        if (!request) throw Object.assign(new Error('APPROVAL_NOT_FOUND'), { status: 404 });
        if (request.status !== 'pending') throw Object.assign(new Error('APPROVAL_NOT_PENDING'), { status: 409 });
        const updated = (await client.query(
          `UPDATE approval_requests SET status='rejected',decided_by=$2,decided_at=now(),reason=$3
           WHERE id=$1 RETURNING *`, [request.id, String(req.user.sub), parsed.data.reason]
        )).rows[0];
        await audit(client, req.user.sub, 'approval_rejected', 'approval_request', request.id, {
          reason: parsed.data.reason,
        });
        return updated;
      });
      res.json({ item });
    } catch (error) { fail(res, error, 'APPROVAL_REJECT_FAILED'); }
  });

  app.post('/api/db/finance/approvals/:id/cancel', ...finance, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return res.status(400).json({ error: 'INVALID_APPROVAL_ID' });
    try {
      const item = await withTransaction(async client => {
        const request = (await client.query('SELECT * FROM approval_requests WHERE id=$1 FOR UPDATE', [String(req.params.id)])).rows[0];
        if (!request) throw Object.assign(new Error('APPROVAL_NOT_FOUND'), { status: 404 });
        if (request.status !== 'pending') throw Object.assign(new Error('APPROVAL_NOT_PENDING'), { status: 409 });
        const updated = (await client.query(
          `UPDATE approval_requests SET status='cancelled',decided_by=$2,decided_at=now()
           WHERE id=$1 RETURNING *`, [request.id, String(req.user.sub)]
        )).rows[0];
        await audit(client, req.user.sub, 'approval_cancelled', 'approval_request', request.id, {});
        return updated;
      });
      res.json({ item });
    } catch (error) { fail(res, error, 'APPROVAL_CANCEL_FAILED'); }
  });

  // -------------------------------------------------------------------------
  // Partners
  // -------------------------------------------------------------------------
  app.get('/api/db/finance/partners', ...finance, async (_req, res) => {
    try {
      const items = (await query(
        `SELECT p.*,
           COALESCE((SELECT SUM(dl.amount) FROM dividend_lines dl
             JOIN dividend_declarations d ON d.id=dl.declaration_id
             WHERE dl.partner_id=p.id AND d.status IN ('posted','paid')),0)::float8 AS distributed_total
         FROM partners p ORDER BY p.code`
      )).rows;
      res.json({ items });
    } catch (error) { fail(res, error, 'PARTNERS_QUERY_FAILED'); }
  });

  app.post('/api/db/finance/partners', ...finance, async (req, res) => {
    const parsed = z.object({
      code: z.string().trim().min(1).max(20),
      name: z.string().trim().min(2).max(120),
      sharePercent: z.number().min(0).max(100).optional(),
      notes: z.string().trim().max(300).optional(),
    }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_PARTNER' });
    try {
      const item = await withTransaction(async client => {
        const created = (await client.query(
          'INSERT INTO partners(code,name,share_percent,notes) VALUES($1,$2,$3,$4) RETURNING *',
          [parsed.data.code, parsed.data.name, parsed.data.sharePercent ?? 0, parsed.data.notes || null]
        )).rows[0];
        await audit(client, req.user.sub, 'partner_created', 'partner', created.id, { code: created.code });
        return created;
      });
      res.status(201).json({ item });
    } catch (error) { fail(res, error, 'PARTNER_CREATE_FAILED'); }
  });

  app.put('/api/db/finance/partners/:id', ...finance, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return res.status(400).json({ error: 'INVALID_PARTNER_ID' });
    const parsed = z.object({
      name: z.string().trim().min(2).max(120).optional(),
      sharePercent: z.number().min(0).max(100).optional(),
      notes: z.string().trim().max(300).nullable().optional(),
      active: z.boolean().optional(),
    }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_PARTNER_UPDATE' });
    try {
      const item = await withTransaction(async client => {
        const current = (await client.query('SELECT * FROM partners WHERE id=$1 FOR UPDATE', [String(req.params.id)])).rows[0];
        if (!current) throw Object.assign(new Error('PARTNER_NOT_FOUND'), { status: 404 });
        const updated = (await client.query(
          `UPDATE partners SET name=COALESCE($2,name),share_percent=COALESCE($3,share_percent),
             notes=$4,active=COALESCE($5,active) WHERE id=$1 RETURNING *`,
          [current.id, parsed.data.name ?? null, parsed.data.sharePercent ?? null,
            parsed.data.notes === undefined ? current.notes : parsed.data.notes, parsed.data.active ?? null]
        )).rows[0];
        await audit(client, req.user.sub, 'partner_updated', 'partner', updated.id, {});
        return updated;
      });
      res.json({ item });
    } catch (error) { fail(res, error, 'PARTNER_UPDATE_FAILED'); }
  });

  // -------------------------------------------------------------------------
  // Dividend declarations
  // -------------------------------------------------------------------------
  app.get('/api/db/finance/dividends/report', ...finance, async (req, res) => {
    const fiscalYearId = String(req.query.fiscalYearId || '');
    if (fiscalYearId && !uuid.safeParse(fiscalYearId).success) return res.status(400).json({ error: 'INVALID_FISCAL_YEAR_ID' });
    try {
      const rows = (await query(
        `SELECT p.id AS partner_id,p.code,p.name,
           COUNT(DISTINCT d.id)::int AS declaration_count,
           COALESCE(SUM(dl.amount),0)::float8 AS declared_amount,
           COALESCE(SUM(CASE WHEN d.status='paid' THEN dl.amount ELSE 0 END),0)::float8 AS paid_amount
         FROM dividend_lines dl
         JOIN partners p ON p.id=dl.partner_id
         JOIN dividend_declarations d ON d.id=dl.declaration_id
         WHERE d.status IN ('posted','paid')
           AND (NULLIF($1,'') IS NULL OR d.fiscal_year_id=NULLIF($1,'')::uuid)
         GROUP BY p.id,p.code,p.name
         ORDER BY p.name`,
        [fiscalYearId]
      )).rows.map(row => ({
        ...row,
        declared_amount: money(row.declared_amount),
        paid_amount: money(row.paid_amount),
        outstanding: money(row.declared_amount) - money(row.paid_amount),
      }));
      res.json({
        rows,
        totals: {
          declared: money(rows.reduce((s, r) => s + r.declared_amount, 0)),
          paid: money(rows.reduce((s, r) => s + r.paid_amount, 0)),
          outstanding: money(rows.reduce((s, r) => s + r.outstanding, 0)),
        },
      });
    } catch (error) { fail(res, error, 'DIVIDEND_REPORT_FAILED'); }
  });

  app.get('/api/db/finance/dividends', ...finance, async (req, res) => {
    const status = ['draft', 'posted', 'paid', 'cancelled'].includes(String(req.query.status))
      ? String(req.query.status) : '';
    try {
      const items = (await query(
        `SELECT d.*,fy.name AS fiscal_year_name,
           (SELECT COUNT(*)::int FROM dividend_lines dl WHERE dl.declaration_id=d.id) AS line_count
         FROM dividend_declarations d LEFT JOIN fiscal_years fy ON fy.id=d.fiscal_year_id
         WHERE ($1='' OR d.status=$1)
         ORDER BY d.declaration_date DESC,d.created_at DESC LIMIT 200`,
        [status]
      )).rows.map(mapDeclaration);
      res.json({ items });
    } catch (error) { fail(res, error, 'DIVIDENDS_QUERY_FAILED'); }
  });

  app.get('/api/db/finance/dividends/:id', ...finance, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return res.status(400).json({ error: 'INVALID_DIVIDEND_ID' });
    try {
      const item = (await query(
        `SELECT d.*,fy.name AS fiscal_year_name FROM dividend_declarations d
         LEFT JOIN fiscal_years fy ON fy.id=d.fiscal_year_id WHERE d.id=$1`, [String(req.params.id)]
      )).rows[0];
      if (!item) return res.status(404).json({ error: 'DIVIDEND_NOT_FOUND' });
      const lines = (await query(
        `SELECT dl.*,p.code AS partner_code,p.name AS partner_name
         FROM dividend_lines dl JOIN partners p ON p.id=dl.partner_id
         WHERE dl.declaration_id=$1 ORDER BY p.name`, [item.id]
      )).rows.map(row => ({ ...row, amount: money(row.amount) }));
      res.json({ item: mapDeclaration(item), lines });
    } catch (error) { fail(res, error, 'DIVIDEND_QUERY_FAILED'); }
  });

  app.post('/api/db/finance/dividends', ...finance, async (req, res) => {
    const parsed = z.object({
      declarationDate: isoDate,
      fiscalYearId: uuid.nullable().optional(),
      paymentAccountCode: z.string().regex(/^\d{2,10}$/).optional(),
      notes: z.string().trim().max(300).optional(),
      lines: z.array(z.object({
        partnerId: uuid,
        amount: z.number().positive(),
      }).strict()).min(1).max(200),
    }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_DIVIDEND' });
    const partnerIds = parsed.data.lines.map(line => line.partnerId);
    if (new Set(partnerIds).size !== partnerIds.length) return res.status(400).json({ error: 'DUPLICATE_PARTNER' });
    const total = money(parsed.data.lines.reduce((sum, line) => sum + line.amount, 0));
    if (total <= 0) return res.status(400).json({ error: 'DIVIDEND_AMOUNT_INVALID' });
    try {
      const item = await withTransaction(async client => {
        const partners = (await client.query(
          'SELECT id FROM partners WHERE id=ANY($1::uuid[]) AND active=true', [partnerIds]
        )).rows;
        if (partners.length !== partnerIds.length) throw Object.assign(new Error('PARTNER_UNKNOWN'), { status: 400 });
        const seq = (await client.query("SELECT nextval('dividend_declaration_seq') AS n")).rows[0].n;
        const declarationNo = `DIV-${new Date().getFullYear()}-${String(seq).padStart(5, '0')}`;
        const created = (await client.query(
          `INSERT INTO dividend_declarations(declaration_no,declaration_date,fiscal_year_id,total_amount,
             payment_account_code,notes,created_by)
           VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
          [declarationNo, parsed.data.declarationDate, parsed.data.fiscalYearId || null, total,
            parsed.data.paymentAccountCode || '1010', parsed.data.notes || null, String(req.user.sub)]
        )).rows[0];
        for (const line of parsed.data.lines) {
          await client.query(
            'INSERT INTO dividend_lines(declaration_id,partner_id,amount) VALUES($1,$2,$3)',
            [created.id, line.partnerId, money(line.amount)]
          );
        }
        await audit(client, req.user.sub, 'dividend_declared', 'dividend_declaration', created.id, {
          declarationNo, total,
        });
        return created;
      });
      res.status(201).json({ item: mapDeclaration({ ...item, line_count: parsed.data.lines.length }) });
    } catch (error) { fail(res, error, 'DIVIDEND_CREATE_FAILED'); }
  });

  app.post('/api/db/finance/dividends/:id/post', ...finance, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return res.status(400).json({ error: 'INVALID_DIVIDEND_ID' });
    try {
      const item = await withTransaction(async client => {
        const declaration = (await client.query(
          'SELECT * FROM dividend_declarations WHERE id=$1 FOR UPDATE', [String(req.params.id)]
        )).rows[0];
        if (!declaration) throw Object.assign(new Error('DIVIDEND_NOT_FOUND'), { status: 404 });
        if (declaration.status !== 'draft') throw Object.assign(new Error('DIVIDEND_NOT_DRAFT'), { status: 409 });
        const journal = buildJournal({
          sourceType: 'dividend_declaration', sourceId: declaration.id,
          date: declaration.declaration_date,
          description: `توزيع أرباح ${declaration.declaration_no}`,
          voucherType: 'auto',
          lines: [
            { accountCode: DIVIDENDS_DECLARED, debit: money(declaration.total_amount), memo: 'أرباح موزعة' },
            { accountCode: DIVIDENDS_PAYABLE, credit: money(declaration.total_amount), memo: 'أرباح مستحقة للشركاء' },
          ],
        });
        const posted = await postJournal(client, journal, String(req.user.sub));
        const updated = (await client.query(
          `UPDATE dividend_declarations SET status='posted',journal_entry_id=$2 WHERE id=$1 RETURNING *`,
          [declaration.id, posted.id]
        )).rows[0];
        await audit(client, req.user.sub, 'dividend_posted', 'dividend_declaration', declaration.id, {
          journalEntryId: posted.id,
        });
        return updated;
      });
      res.status(201).json({ item: mapDeclaration(item) });
    } catch (error) { fail(res, error, 'DIVIDEND_POST_FAILED'); }
  });

  app.post('/api/db/finance/dividends/:id/pay', ...finance, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return res.status(400).json({ error: 'INVALID_DIVIDEND_ID' });
    const parsed = z.object({
      date: isoDate.optional(),
      method: z.enum(['bank', 'cash']).optional(),
    }).strict().safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_DIVIDEND_PAYMENT' });
    try {
      const item = await withTransaction(async client => {
        const declaration = (await client.query(
          'SELECT * FROM dividend_declarations WHERE id=$1 FOR UPDATE', [String(req.params.id)]
        )).rows[0];
        if (!declaration) throw Object.assign(new Error('DIVIDEND_NOT_FOUND'), { status: 404 });
        if (declaration.status !== 'posted') throw Object.assign(new Error('DIVIDEND_NOT_POSTED'), { status: 409 });
        const account = parsed.data.method === 'cash' ? '1000'
          : parsed.data.method === 'bank' ? '1010' : declaration.payment_account_code;
        const journal = buildJournal({
          sourceType: 'dividend_payment', sourceId: declaration.id,
          date: parsed.data.date || new Date().toISOString().slice(0, 10),
          description: `سداد أرباح ${declaration.declaration_no}`,
          voucherType: 'auto',
          lines: [
            { accountCode: DIVIDENDS_PAYABLE, debit: money(declaration.total_amount), memo: 'سداد أرباح مستحقة' },
            { accountCode: account, credit: money(declaration.total_amount), memo: 'صرف أرباح' },
          ],
        });
        const posted = await postJournal(client, journal, String(req.user.sub));
        const updated = (await client.query(
          `UPDATE dividend_declarations SET status='paid',payment_journal_id=$2,paid_by=$3,paid_at=now()
           WHERE id=$1 RETURNING *`, [declaration.id, posted.id, String(req.user.sub)]
        )).rows[0];
        await audit(client, req.user.sub, 'dividend_paid', 'dividend_declaration', declaration.id, {
          journalEntryId: posted.id,
        });
        return updated;
      });
      res.status(201).json({ item: mapDeclaration(item) });
    } catch (error) { fail(res, error, 'DIVIDEND_PAY_FAILED'); }
  });

  app.post('/api/db/finance/dividends/:id/cancel', ...finance, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return res.status(400).json({ error: 'INVALID_DIVIDEND_ID' });
    const parsed = z.object({ reason: z.string().trim().min(2).max(300) }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'DIVIDEND_REASON_REQUIRED' });
    try {
      const item = await withTransaction(async client => {
        const declaration = (await client.query(
          'SELECT * FROM dividend_declarations WHERE id=$1 FOR UPDATE', [String(req.params.id)]
        )).rows[0];
        if (!declaration) throw Object.assign(new Error('DIVIDEND_NOT_FOUND'), { status: 404 });
        if (declaration.status === 'cancelled') throw Object.assign(new Error('DIVIDEND_ALREADY_CANCELLED'), { status: 409 });
        let reversalId = null;
        if (declaration.status === 'paid' && declaration.payment_journal_id) {
          await reverseJournal(client, {
            entryId: declaration.payment_journal_id, actorId: String(req.user.sub),
            reason: `إلغاء سداد أرباح: ${parsed.data.reason}`,
          });
        }
        if ((declaration.status === 'posted' || declaration.status === 'paid') && declaration.journal_entry_id) {
          const reversal = await reverseJournal(client, {
            entryId: declaration.journal_entry_id, actorId: String(req.user.sub),
            reason: `إلغاء توزيع أرباح: ${parsed.data.reason}`,
          });
          reversalId = reversal.id;
        }
        const updated = (await client.query(
          `UPDATE dividend_declarations SET status='cancelled',reversal_entry_id=$2
           WHERE id=$1 RETURNING *`, [declaration.id, reversalId]
        )).rows[0];
        await audit(client, req.user.sub, 'dividend_cancelled', 'dividend_declaration', declaration.id, {
          reason: parsed.data.reason,
        });
        return updated;
      });
      res.json({ item: mapDeclaration(item) });
    } catch (error) { fail(res, error, 'DIVIDEND_CANCEL_FAILED'); }
  });
}
