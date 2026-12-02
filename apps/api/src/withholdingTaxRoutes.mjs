import { z } from 'zod';
import { postJournal, reverseJournal } from './db/financialAdapter.js';
import { buildJournal } from './services/financialPosting.mjs';
import { sendCsv } from './services/csvExport.mjs';

const num = value => Number(value || 0);
const money = value => Math.round((num(value) + Number.EPSILON) * 100) / 100;
const uuid = z.string().uuid();
const isoDate = z.string().date();
const WHT_PAYABLE = '2250';
const PAYABLES = '2000';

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

const mapCode = row => ({ ...row, rate: num(row.rate) });
const mapCertificate = row => ({
  ...row,
  base_amount: money(row.base_amount),
  wht_amount: money(row.wht_amount),
  rate: num(row.rate),
});
const mapRemittance = row => ({ ...row, amount: money(row.amount) });

const dateRange = (from, to) => {
  const start = from || `${new Date().getFullYear()}-01-01`;
  const end = to || new Date().toISOString().slice(0, 10);
  return { from: start, to: end };
};

const certificateList = async (query, { from, to, status, organizationId }) => (await query(
  `SELECT w.*,o.name AS supplier_name,i.invoice_no
   FROM wht_certificates w
   JOIN organizations o ON o.id=w.organization_id
   LEFT JOIN invoices i ON i.id=w.invoice_id
   WHERE w.certificate_date >= $1::date AND w.certificate_date <= $2::date
     AND ($3='' OR w.status=$3)
     AND ($4='' OR w.organization_id=$4::uuid)
   ORDER BY w.certificate_date DESC,w.created_at DESC LIMIT 1000`,
  [from, to, status, organizationId]
)).rows.map(mapCertificate);

const whtReport = async (query, { from, to }) => {
  const rows = (await query(
    `SELECT w.organization_id,o.name AS supplier_name,
       COUNT(*)::int AS certificate_count,
       COALESCE(SUM(w.base_amount),0)::float8 AS base_amount,
       COALESCE(SUM(w.wht_amount),0)::float8 AS wht_amount,
       COALESCE(SUM(CASE WHEN w.status='posted' THEN w.wht_amount ELSE 0 END),0)::float8 AS posted_amount,
       COALESCE(SUM(CASE WHEN w.remittance_id IS NOT NULL THEN w.wht_amount ELSE 0 END),0)::float8 AS remitted_amount
     FROM wht_certificates w JOIN organizations o ON o.id=w.organization_id
     WHERE w.certificate_date >= $1::date AND w.certificate_date <= $2::date
       AND w.status<>'cancelled'
     GROUP BY w.organization_id,o.name
     ORDER BY wht_amount DESC,o.name`,
    [from, to]
  )).rows.map(row => ({
    ...row,
    base_amount: money(row.base_amount),
    wht_amount: money(row.wht_amount),
    posted_amount: money(row.posted_amount),
    remitted_amount: money(row.remitted_amount),
    outstanding: money(num(row.posted_amount) - num(row.remitted_amount)),
  }));
  const totals = rows.reduce((acc, row) => ({
    certificate_count: acc.certificate_count + row.certificate_count,
    base_amount: money(acc.base_amount + row.base_amount),
    wht_amount: money(acc.wht_amount + row.wht_amount),
    posted_amount: money(acc.posted_amount + row.posted_amount),
    remitted_amount: money(acc.remitted_amount + row.remitted_amount),
    outstanding: money(acc.outstanding + row.outstanding),
  }), { certificate_count: 0, base_amount: 0, wht_amount: 0, posted_amount: 0, remitted_amount: 0, outstanding: 0 });
  return { from, to, rows, totals };
};

export function registerWithholdingTaxRoutes({ app, auth, allow, query, withTransaction }) {
  const finance = [auth, allow('admin', 'accountant')];

  // -------------------------------------------------------------------------
  // Withholding tax codes
  // -------------------------------------------------------------------------
  app.get('/api/db/finance/wht/codes', ...finance, async (_req, res) => {
    try {
      const items = (await query(
        `SELECT c.*,ca.name AS account_name FROM withholding_tax_codes c
         LEFT JOIN chart_accounts ca ON ca.code=c.account_code
         ORDER BY c.active DESC,c.code`
      )).rows.map(mapCode);
      res.json({ items });
    } catch (error) { fail(res, error, 'WHT_CODES_QUERY_FAILED'); }
  });

  app.post('/api/db/finance/wht/codes', ...finance, async (req, res) => {
    const parsed = z.object({
      code: z.string().trim().min(1).max(20),
      name: z.string().trim().min(2).max(120),
      rate: z.number().min(0).max(1),
      accountCode: z.string().regex(/^\d{2,10}$/).default(WHT_PAYABLE),
    }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_WHT_CODE' });
    try {
      const item = (await query(
        `INSERT INTO withholding_tax_codes(code,name,rate,account_code,created_by)
         VALUES($1,$2,$3,$4,$5) RETURNING *`,
        [parsed.data.code, parsed.data.name, parsed.data.rate, parsed.data.accountCode, String(req.user.sub)]
      )).rows[0];
      await query('INSERT INTO audit_events(actor_id,action,entity_type,entity_id,metadata) VALUES($1,$2,$3,$4,$5)',
        [req.user.sub, 'wht_code_created', 'wht_code', null, JSON.stringify({ code: item.code, rate: num(item.rate) })]);
      res.status(201).json({ item: mapCode(item) });
    } catch (error) { fail(res, error, 'WHT_CODE_CREATE_FAILED'); }
  });

  app.patch('/api/db/finance/wht/codes/:code', ...finance, async (req, res) => {
    const parsed = z.object({
      name: z.string().trim().min(2).max(120).optional(),
      rate: z.number().min(0).max(1).optional(),
      active: z.boolean().optional(),
      accountCode: z.string().regex(/^\d{2,10}$/).optional(),
    }).strict().safeParse(req.body);
    if (!parsed.success || Object.keys(parsed.data).length === 0) return res.status(400).json({ error: 'INVALID_WHT_CODE_UPDATE' });
    try {
      const item = (await query(
        `UPDATE withholding_tax_codes SET name=COALESCE($2,name),rate=COALESCE($3,rate),
           active=COALESCE($4,active),account_code=COALESCE($5,account_code)
         WHERE code=$1 RETURNING *`,
        [String(req.params.code), parsed.data.name ?? null, parsed.data.rate ?? null,
          parsed.data.active ?? null, parsed.data.accountCode ?? null]
      )).rows[0];
      if (!item) return res.status(404).json({ error: 'WHT_CODE_NOT_FOUND' });
      res.json({ item: mapCode(item) });
    } catch (error) { fail(res, error, 'WHT_CODE_UPDATE_FAILED'); }
  });

  // -------------------------------------------------------------------------
  // Supplier tax profiles
  // -------------------------------------------------------------------------
  app.get('/api/db/finance/wht/suppliers', ...finance, async (req, res) => {
    const search = String(req.query.search || '').trim();
    try {
      const items = (await query(
        `SELECT o.id,o.name,o.phone,p.tax_number,p.wht_code,p.exempt,
           COUNT(i.id)::int AS invoice_count,
           COALESCE(SUM(i.total-i.paid),0)::float8 AS outstanding
         FROM organizations o
         JOIN invoices i ON i.organization_id=o.id AND i.type='purchase' AND i.status<>'void'
         LEFT JOIN supplier_tax_profiles p ON p.organization_id=o.id
         WHERE ($1='' OR o.name ILIKE '%'||$1||'%' OR COALESCE(p.tax_number,'') ILIKE '%'||$1||'%')
         GROUP BY o.id,o.name,o.phone,p.tax_number,p.wht_code,p.exempt
         ORDER BY o.name LIMIT 500`,
        [search]
      )).rows.map(row => ({ ...row, outstanding: money(row.outstanding), exempt: Boolean(row.exempt) }));
      res.json({ items });
    } catch (error) { fail(res, error, 'WHT_SUPPLIERS_QUERY_FAILED'); }
  });

  app.get('/api/db/finance/wht/suppliers/:organizationId/invoices', ...finance, async (req, res) => {
    if (!uuid.safeParse(req.params.organizationId).success) return res.status(400).json({ error: 'INVALID_SUPPLIER_ID' });
    try {
      const items = (await query(
        `SELECT i.id,i.invoice_no,i.issued_at,i.total::float8 AS total,i.paid::float8 AS paid,i.status,
           COALESCE(w.total,0)::float8 AS existing_wht,
           (i.total-i.paid-COALESCE(w.total,0))::float8 AS outstanding
         FROM invoices i
         LEFT JOIN (
           SELECT invoice_id,SUM(wht_amount) AS total FROM wht_certificates
           WHERE invoice_id IS NOT NULL AND status<>'cancelled' GROUP BY invoice_id
         ) w ON w.invoice_id=i.id
         WHERE i.organization_id=$1 AND i.type='purchase' AND i.status<>'void'
         ORDER BY i.issued_at DESC LIMIT 200`,
        [String(req.params.organizationId)]
      )).rows.map(row => ({
        ...row,
        issued_at: row.issued_at instanceof Date ? row.issued_at.toISOString().slice(0, 10) : String(row.issued_at).slice(0, 10),
        total: money(row.total), paid: money(row.paid),
        existing_wht: money(row.existing_wht), outstanding: money(row.outstanding),
      }));
      res.json({ items });
    } catch (error) { fail(res, error, 'WHT_SUPPLIER_INVOICES_QUERY_FAILED'); }
  });

  app.put('/api/db/finance/wht/suppliers/:organizationId', ...finance, async (req, res) => {
    if (!uuid.safeParse(req.params.organizationId).success) return res.status(400).json({ error: 'INVALID_SUPPLIER_ID' });
    const parsed = z.object({
      taxNumber: z.string().trim().max(60).nullable().optional(),
      whtCode: z.string().trim().max(20).nullable().optional(),
      exempt: z.boolean().optional(),
    }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_SUPPLIER_PROFILE' });
    try {
      const org = (await query('SELECT id FROM organizations WHERE id=$1', [String(req.params.organizationId)])).rows[0];
      if (!org) return res.status(404).json({ error: 'SUPPLIER_NOT_FOUND' });
      if (parsed.data.whtCode) {
        const code = (await query('SELECT code FROM withholding_tax_codes WHERE code=$1 AND active=true', [parsed.data.whtCode])).rows[0];
        if (!code) return res.status(400).json({ error: 'WHT_CODE_NOT_FOUND' });
      }
      const item = (await query(
        `INSERT INTO supplier_tax_profiles(organization_id,tax_number,wht_code,exempt,updated_by)
         VALUES($1,$2,$3,COALESCE($4,false),$5)
         ON CONFLICT(organization_id) DO UPDATE SET
           tax_number=EXCLUDED.tax_number,wht_code=EXCLUDED.wht_code,
           exempt=COALESCE($4,supplier_tax_profiles.exempt),updated_by=EXCLUDED.updated_by,updated_at=now()
         RETURNING *`,
        [String(req.params.organizationId), parsed.data.taxNumber || null, parsed.data.whtCode || null,
          parsed.data.exempt ?? null, String(req.user.sub)]
      )).rows[0];
      res.json({ item: { ...item, exempt: Boolean(item.exempt) } });
    } catch (error) { fail(res, error, 'WHT_SUPPLIER_PROFILE_UPDATE_FAILED'); }
  });

  // -------------------------------------------------------------------------
  // Certificates
  // -------------------------------------------------------------------------
  app.get('/api/db/finance/wht/certificates', ...finance, async (req, res) => {
    const { from, to } = dateRange(req.query.from, req.query.to);
    if (!isoDate.safeParse(from).success || !isoDate.safeParse(to).success || from > to) {
      return res.status(400).json({ error: 'INVALID_DATE_RANGE' });
    }
    const status = ['draft', 'posted', 'cancelled'].includes(String(req.query.status)) ? String(req.query.status) : '';
    const organizationId = req.query.organizationId ? String(req.query.organizationId) : '';
    if (organizationId && !uuid.safeParse(organizationId).success) return res.status(400).json({ error: 'INVALID_SUPPLIER_ID' });
    try {
      const items = await certificateList(query, { from, to, status, organizationId });
      res.json({ items, from, to });
    } catch (error) { fail(res, error, 'WHT_CERTIFICATES_QUERY_FAILED'); }
  });

  app.post('/api/db/finance/wht/certificates', ...finance, async (req, res) => {
    const parsed = z.object({
      organizationId: uuid,
      invoiceId: uuid.nullable().optional(),
      certificateDate: isoDate,
      baseAmount: z.number().positive(),
      whtCode: z.string().trim().max(20),
      notes: z.string().trim().max(500).nullable().optional(),
    }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_WHT_CERTIFICATE' });
    try {
      const result = await withTransaction(async client => {
        const supplier = (await client.query('SELECT id,name FROM organizations WHERE id=$1', [parsed.data.organizationId])).rows[0];
        if (!supplier) throw Object.assign(new Error('SUPPLIER_NOT_FOUND'), { status: 404 });
        const code = (await client.query(
          'SELECT * FROM withholding_tax_codes WHERE code=$1 AND active=true', [parsed.data.whtCode]
        )).rows[0];
        if (!code) throw Object.assign(new Error('WHT_CODE_NOT_FOUND'), { status: 404 });
        const rate = num(code.rate);
        if (rate <= 0) throw Object.assign(new Error('WHT_RATE_INVALID'), { status: 400 });
        const baseAmount = money(parsed.data.baseAmount);
        const whtAmount = money(baseAmount * rate);
        if (whtAmount <= 0) throw Object.assign(new Error('WHT_AMOUNT_INVALID'), { status: 400 });

        if (parsed.data.invoiceId) {
          const invoice = (await client.query(
            `SELECT * FROM invoices WHERE id=$1 AND organization_id=$2 AND type='purchase' AND status<>'void'`,
            [parsed.data.invoiceId, parsed.data.organizationId]
          )).rows[0];
          if (!invoice) throw Object.assign(new Error('WHT_INVOICE_NOT_FOUND'), { status: 404 });
          const prior = (await client.query(
            `SELECT COALESCE(SUM(wht_amount),0)::numeric AS total FROM wht_certificates
             WHERE invoice_id=$1 AND status<>'cancelled'`, [invoice.id]
          )).rows[0];
          const outstanding = money(num(invoice.total) - num(invoice.paid) - num(prior.total));
          if (whtAmount > outstanding) throw Object.assign(new Error('WHT_EXCEEDS_INVOICE_OUTSTANDING'), { status: 409 });
        }

        const seq = (await client.query("SELECT nextval('wht_certificate_seq')::int AS n")).rows[0].n;
        const certificateNo = `WHT-${parsed.data.certificateDate.slice(0, 4)}-${String(seq).padStart(5, '0')}`;
        const item = (await client.query(
          `INSERT INTO wht_certificates(certificate_no,organization_id,invoice_id,certificate_date,
             base_amount,rate,wht_amount,account_code,notes,created_by)
           VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
          [certificateNo, supplier.id, parsed.data.invoiceId || null, parsed.data.certificateDate,
            baseAmount, rate, whtAmount, code.account_code, parsed.data.notes || null, String(req.user.sub)]
        )).rows[0];
        await audit(client, req.user.sub, 'wht_certificate_created', 'wht_certificate', item.id, {
          certificateNo, supplierId: supplier.id, baseAmount, whtAmount,
        });
        return { ...item, supplier_name: supplier.name };
      });
      res.status(201).json({ item: mapCertificate(result) });
    } catch (error) { fail(res, error, 'WHT_CERTIFICATE_CREATE_FAILED'); }
  });

  app.post('/api/db/finance/wht/certificates/:id/post', ...finance, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return res.status(400).json({ error: 'INVALID_WHT_CERTIFICATE_ID' });
    try {
      const result = await withTransaction(async client => {
        const item = (await client.query(
          `SELECT w.*,o.name AS supplier_name FROM wht_certificates w
           JOIN organizations o ON o.id=w.organization_id WHERE w.id=$1 FOR UPDATE`, [String(req.params.id)]
        )).rows[0];
        if (!item) throw Object.assign(new Error('WHT_CERTIFICATE_NOT_FOUND'), { status: 404 });
        if (item.status !== 'draft') throw Object.assign(new Error('WHT_CERTIFICATE_NOT_DRAFT'), { status: 409 });
        const journal = buildJournal({
          sourceType: 'wht_certificate', sourceId: item.id, date: item.certificate_date,
          description: `حجز ضريبة مستقطعة ${item.certificate_no} — ${item.supplier_name}`,
          voucherType: 'auto',
          lines: [
            { accountCode: PAYABLES, debit: money(item.wht_amount), memo: 'حجز ضريبة من مستحقات المورد' },
            { accountCode: item.account_code || WHT_PAYABLE, credit: money(item.wht_amount), memo: 'ضريبة مستقطعة مستحقة' },
          ],
        });
        const posted = await postJournal(client, journal, String(req.user.sub));
        const updated = (await client.query(
          `UPDATE wht_certificates SET status='posted',journal_entry_id=$2 WHERE id=$1 RETURNING *`,
          [item.id, posted.id]
        )).rows[0];
        await audit(client, req.user.sub, 'wht_certificate_posted', 'wht_certificate', item.id, {
          journalEntryId: posted.id, whtAmount: money(item.wht_amount),
        });
        return { ...updated, supplier_name: item.supplier_name };
      });
      res.status(201).json({ item: mapCertificate(result) });
    } catch (error) { fail(res, error, 'WHT_CERTIFICATE_POST_FAILED'); }
  });

  app.post('/api/db/finance/wht/certificates/:id/cancel', ...finance, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return res.status(400).json({ error: 'INVALID_WHT_CERTIFICATE_ID' });
    const parsed = z.object({ reason: z.string().trim().min(2).max(300) }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_WHT_CANCELLATION' });
    try {
      const result = await withTransaction(async client => {
        const item = (await client.query('SELECT * FROM wht_certificates WHERE id=$1 FOR UPDATE', [String(req.params.id)])).rows[0];
        if (!item) throw Object.assign(new Error('WHT_CERTIFICATE_NOT_FOUND'), { status: 404 });
        if (item.status === 'cancelled') throw Object.assign(new Error('WHT_CERTIFICATE_ALREADY_CANCELLED'), { status: 409 });
        if (item.remittance_id) throw Object.assign(new Error('WHT_CERTIFICATE_ALREADY_REMITTED'), { status: 409 });
        let reversalId = null;
        if (item.status === 'posted') {
          const reversal = await reverseJournal(client, {
            entryId: item.journal_entry_id, actorId: String(req.user.sub),
            reason: `إلغاء شهادة استقطاع: ${parsed.data.reason}`,
          });
          reversalId = reversal.id;
        }
        const updated = (await client.query(
          `UPDATE wht_certificates SET status='cancelled',reversal_entry_id=$2 WHERE id=$1 RETURNING *`,
          [item.id, reversalId]
        )).rows[0];
        await audit(client, req.user.sub, 'wht_certificate_cancelled', 'wht_certificate', item.id, {
          reason: parsed.data.reason, reversalEntryId: reversalId,
        });
        return updated;
      });
      res.json({ item: mapCertificate(result) });
    } catch (error) { fail(res, error, 'WHT_CERTIFICATE_CANCEL_FAILED'); }
  });

  // -------------------------------------------------------------------------
  // Monthly report and remittances
  // -------------------------------------------------------------------------
  app.get('/api/db/finance/wht/report', ...finance, async (req, res) => {
    const { from, to } = dateRange(req.query.from, req.query.to);
    if (!isoDate.safeParse(from).success || !isoDate.safeParse(to).success || from > to) {
      return res.status(400).json({ error: 'INVALID_DATE_RANGE' });
    }
    try {
      const report = await whtReport(query, { from, to });
      if (String(req.query.format) === 'csv') {
        return sendCsv(res, `wht-${from}-${to}.csv`, [
          { key: 'supplier_name', label: 'المورد' },
          { key: 'certificate_count', label: 'عدد الشهادات' },
          { key: 'base_amount', label: 'الوعاء' },
          { key: 'wht_amount', label: 'الضريبة' },
          { key: 'posted_amount', label: 'المرحّل' },
          { key: 'remitted_amount', label: 'المورّد' },
          { key: 'outstanding', label: 'المتبقي' },
        ], report.rows);
      }
      res.json(report);
    } catch (error) { fail(res, error, 'WHT_REPORT_FAILED'); }
  });

  app.get('/api/db/finance/wht/remittances', ...finance, async (_req, res) => {
    try {
      const items = (await query(
        `SELECT r.*,(SELECT COUNT(*)::int FROM wht_certificates w WHERE w.remittance_id=r.id) AS certificate_count,
           u.full_name AS paid_by_name
         FROM wht_remittances r LEFT JOIN app_users u ON u.id=r.paid_by
         ORDER BY r.period_end DESC,r.created_at DESC LIMIT 200`
      )).rows.map(mapRemittance);
      res.json({ items });
    } catch (error) { fail(res, error, 'WHT_REMITTANCES_QUERY_FAILED'); }
  });

  app.post('/api/db/finance/wht/remittances', ...finance, async (req, res) => {
    const parsed = z.object({
      periodStart: isoDate,
      periodEnd: isoDate,
      paymentAccountCode: z.string().regex(/^\d{2,10}$/).default('1010'),
    }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_WHT_REMITTANCE' });
    if (parsed.data.periodStart > parsed.data.periodEnd) return res.status(400).json({ error: 'INVALID_DATE_RANGE' });
    try {
      const result = await withTransaction(async client => {
        const existing = (await client.query(
          'SELECT id FROM wht_remittances WHERE period_start=$1 AND period_end=$2',
          [parsed.data.periodStart, parsed.data.periodEnd]
        )).rows[0];
        if (existing) throw Object.assign(new Error('WHT_REMITTANCE_EXISTS'), { status: 409 });
        const due = (await client.query(
          `SELECT COALESCE(SUM(wht_amount),0)::numeric AS amount,COUNT(*)::int AS count
           FROM wht_certificates
           WHERE status='posted' AND remittance_id IS NULL
             AND certificate_date >= $1::date AND certificate_date <= $2::date`,
          [parsed.data.periodStart, parsed.data.periodEnd]
        )).rows[0];
        if (money(due.amount) <= 0) throw Object.assign(new Error('WHT_NOTHING_TO_REMIT'), { status: 409 });
        const item = (await client.query(
          `INSERT INTO wht_remittances(period_start,period_end,amount,payment_account_code,created_by)
           VALUES($1,$2,$3,$4,$5) RETURNING *`,
          [parsed.data.periodStart, parsed.data.periodEnd, money(due.amount),
            parsed.data.paymentAccountCode, String(req.user.sub)]
        )).rows[0];
        await audit(client, req.user.sub, 'wht_remittance_created', 'wht_remittance', item.id, {
          periodStart: item.period_start, periodEnd: item.period_end, amount: money(item.amount),
        });
        return { ...item, certificate_count: num(due.count) };
      });
      res.status(201).json({ item: mapRemittance(result) });
    } catch (error) { fail(res, error, 'WHT_REMITTANCE_CREATE_FAILED'); }
  });

  app.post('/api/db/finance/wht/remittances/:id/pay', ...finance, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return res.status(400).json({ error: 'INVALID_WHT_REMITTANCE_ID' });
    const parsed = z.object({
      date: isoDate,
      method: z.enum(['bank', 'cash']).default('bank'),
    }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_WHT_PAYMENT' });
    try {
      const result = await withTransaction(async client => {
        const item = (await client.query('SELECT * FROM wht_remittances WHERE id=$1 FOR UPDATE', [String(req.params.id)])).rows[0];
        if (!item) throw Object.assign(new Error('WHT_REMITTANCE_NOT_FOUND'), { status: 404 });
        if (item.status === 'paid') throw Object.assign(new Error('WHT_REMITTANCE_ALREADY_PAID'), { status: 409 });
        const certificates = (await client.query(
          `SELECT id FROM wht_certificates
           WHERE status='posted' AND remittance_id IS NULL
             AND certificate_date >= $1::date AND certificate_date <= $2::date`,
          [item.period_start, item.period_end]
        )).rows;
        if (!certificates.length) throw Object.assign(new Error('WHT_NOTHING_TO_REMIT'), { status: 409 });
        const account = parsed.data.method === 'bank' ? '1010' : '1000';
        const journal = buildJournal({
          sourceType: 'wht_remittance', sourceId: item.id, date: parsed.data.date,
          description: `توريد ضريبة مستقطعة ${item.period_start} → ${item.period_end}`,
          voucherType: 'auto',
          lines: [
            { accountCode: WHT_PAYABLE, debit: money(item.amount), memo: 'سداد ضريبة مستقطعة' },
            { accountCode: account, credit: money(item.amount), memo: 'توريد ضريبة' },
          ],
        });
        const posted = await postJournal(client, journal, String(req.user.sub));
        await client.query(
          `UPDATE wht_certificates SET remittance_id=$1
           WHERE status='posted' AND remittance_id IS NULL
             AND certificate_date >= $2::date AND certificate_date <= $3::date`,
          [item.id, item.period_start, item.period_end]
        );
        const updated = (await client.query(
          `UPDATE wht_remittances SET status='paid',journal_entry_id=$2,paid_by=$3,paid_at=now()
           WHERE id=$1 RETURNING *`,
          [item.id, posted.id, String(req.user.sub)]
        )).rows[0];
        await audit(client, req.user.sub, 'wht_remittance_paid', 'wht_remittance', item.id, {
          journalEntryId: posted.id, amount: money(item.amount), method: parsed.data.method,
        });
        return { ...updated, certificate_count: certificates.length };
      });
      res.status(201).json({ item: mapRemittance(result) });
    } catch (error) { fail(res, error, 'WHT_REMITTANCE_PAYMENT_FAILED'); }
  });

  app.delete('/api/db/finance/wht/remittances/:id', ...finance, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return res.status(400).json({ error: 'INVALID_WHT_REMITTANCE_ID' });
    try {
      const removed = (await query(
        "DELETE FROM wht_remittances WHERE id=$1 AND status='draft' RETURNING id", [String(req.params.id)]
      )).rows[0];
      if (!removed) {
        const existing = (await query('SELECT status FROM wht_remittances WHERE id=$1', [String(req.params.id)])).rows[0];
        if (!existing) return res.status(404).json({ error: 'WHT_REMITTANCE_NOT_FOUND' });
        return res.status(409).json({ error: 'WHT_REMITTANCE_PAID_CANNOT_DELETE' });
      }
      await query('DELETE FROM audit_events WHERE entity_type=$1 AND entity_id=$2', ['wht_remittance', removed.id]);
      res.json({ removed: true });
    } catch (error) { fail(res, error, 'WHT_REMITTANCE_DELETE_FAILED'); }
  });
}
