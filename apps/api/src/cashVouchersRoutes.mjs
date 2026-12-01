import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { postJournal, reverseJournal } from './db/financialAdapter.js';
import { buildJournal } from './services/financialPosting.mjs';

const num = value => Number(value || 0);
const money = value => Math.round((num(value) + Number.EPSILON) * 100) / 100;
const uuid = z.string().uuid();
const isoDate = z.string().date();
const accountCode = z.string().trim().min(1).max(20);
const KIND_NO = { receipt: 'RV', payment: 'PV' };
const SEQUENCE = {
  receipt: 'cash_voucher_receipt_seq',
  payment: 'cash_voucher_payment_seq',
};
const FREQUENCY_MONTHS = { monthly: 1, quarterly: 3, yearly: 12 };
// Upper bound for how many missed periods one run-due call will catch up per
// template, so a stale template cannot post years of journals in one request.
const MAX_CATCH_UP = 60;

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

const isoDay = value => {
  if (value instanceof Date) {
    const year = value.getFullYear();
    const month = String(value.getMonth() + 1).padStart(2, '0');
    const day = String(value.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }
  return String(value || '').slice(0, 10);
};

const addMonths = (iso, months) => {
  const [year, month, day] = String(iso).slice(0, 10).split('-').map(Number);
  const target = new Date(Date.UTC(year, month - 1 + months, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(day, lastDay));
  return target.toISOString().slice(0, 10);
};

const mapVoucher = row => ({
  ...row,
  voucher_date: isoDay(row.voucher_date),
  total: money(row.total),
  line_count: row.line_count === undefined ? undefined : num(row.line_count),
});

const mapLine = row => ({
  id: row.id,
  accountCode: row.account_code,
  account_code: row.account_code,
  description: row.description,
  amount: money(row.amount),
  sortOrder: num(row.sort_order),
});

const normalizeLines = lines => lines
  .map((line, index) => ({
    accountCode: line.accountCode,
    description: line.description || '',
    amount: money(line.amount),
    sortOrder: index,
  }))
  .filter(line => line.amount > 0);

const buildVoucherJournal = ({ voucher, lines }) => {
  const total = money(lines.reduce((sum, line) => sum + line.amount, 0));
  if (total <= 0) throw Object.assign(new Error('VOUCHER_EMPTY'), { status: 400 });
  if (lines.some(line => line.accountCode === voucher.payment_account)) {
    throw Object.assign(new Error('VOUCHER_SAME_ACCOUNT'), { status: 400 });
  }
  const opposite = lines.map(line => voucher.kind === 'receipt'
    ? { accountCode: line.accountCode, credit: line.amount, memo: line.description || voucher.party_name || 'سند قبض' }
    : { accountCode: line.accountCode, debit: line.amount, memo: line.description || voucher.party_name || 'سند صرف' });
  const cash = voucher.kind === 'receipt'
    ? { accountCode: voucher.payment_account, debit: total, memo: voucher.party_name || 'سند قبض' }
    : { accountCode: voucher.payment_account, credit: total, memo: voucher.party_name || 'سند صرف' };
  return buildJournal({
    sourceType: 'cash_voucher',
    sourceId: voucher.id,
    date: voucher.voucher_date,
    description: `${voucher.kind === 'receipt' ? 'سند قبض' : 'سند صرف'} ${voucher.voucher_no}`,
    voucherType: 'manual',
    reference: voucher.voucher_no,
    lines: voucher.kind === 'receipt' ? [cash, ...opposite] : [...opposite, cash],
  });
};

const loadVoucherLines = async (client, voucherId) =>
  (await client.query(
    `SELECT id,account_code,description,amount,sort_order
     FROM cash_voucher_lines WHERE voucher_id=$1 ORDER BY sort_order,id`,
    [voucherId]
  )).rows.map(mapLine);

const recurringJournal = row => {
  const lines = Array.isArray(row.lines) ? row.lines : [];
  const total = money(lines.reduce((sum, line) => sum + num(line.debit || line.credit), 0) / 2);
  return {
    ...row,
    start_date: isoDay(row.start_date),
    end_date: row.end_date ? isoDay(row.end_date) : null,
    next_run_date: isoDay(row.next_run_date),
    lines,
    total,
    run_count: num(row.run_count),
  };
};

const validateTemplate = template => {
  if (!Array.isArray(template) || template.length < 2) return null;
  const lines = template.map(line => ({
    accountCode: String(line.accountCode || ''),
    debit: money(line.debit || 0),
    credit: money(line.credit || 0),
    memo: line.memo || '',
  }));
  try {
    buildJournal({
      sourceType: 'recurring_template',
      sourceId: randomUUID(),
      date: new Date().toISOString(),
      description: 'قالب قيد متكرر',
      lines,
    });
  } catch {
    return null;
  }
  return lines;
};

const advanceRecurring = async (client, row, actorId, runDate) => {
  const date = isoDay(runDate);
  const journal = buildJournal({
    sourceType: 'recurring_journal',
    sourceId: randomUUID(),
    date,
    description: `${row.name} — ${date}`,
    voucherType: 'manual',
    reference: row.name,
    notes: row.description,
    lines: row.lines,
  });
  const posted = await postJournal(client, journal, actorId);
  const nextDate = addMonths(date, FREQUENCY_MONTHS[row.frequency]);
  const ended = row.end_date && nextDate > isoDay(row.end_date);
  await client.query(
    `UPDATE recurring_journals SET next_run_date=$2,last_run_at=now(),last_journal_id=$3,
       run_count=run_count+1,status=CASE WHEN $4 THEN 'ended' ELSE status END,updated_at=now()
     WHERE id=$1`,
    [row.id, nextDate, posted.id, Boolean(ended)]
  );
  await audit(client, actorId, 'recurring_journal_posted', 'recurring_journal', row.id, {
    journalEntryId: posted.id, runDate: date, nextDate,
  });
  return { id: row.id, name: row.name, date, journalEntryId: posted.id, next_run_date: nextDate, ended: Boolean(ended) };
};

export function registerCashVoucherRoutes({ app, auth, allow, query, withTransaction }) {
  const finance = [auth, allow('admin', 'accountant')];

  // -------------------------------------------------------------------------
  // Cash receipt / payment vouchers
  // -------------------------------------------------------------------------
  app.get('/api/db/finance/cash-vouchers', ...finance, async (req, res) => {
    try {
      const kind = ['receipt', 'payment'].includes(String(req.query.kind)) ? String(req.query.kind) : '';
      const status = ['draft', 'posted', 'cancelled'].includes(String(req.query.status)) ? String(req.query.status) : '';
      const search = String(req.query.search || '').trim();
      const items = (await query(
        `SELECT v.*,je.id AS journal_id,
           (SELECT COUNT(*)::int FROM cash_voucher_lines l WHERE l.voucher_id=v.id) AS line_count
         FROM cash_vouchers v
         LEFT JOIN journal_entries je ON je.id=v.journal_entry_id
         WHERE ($1='' OR v.kind=$1) AND ($2='' OR v.status=$2)
           AND ($3='' OR v.voucher_no ILIKE '%'||$3||'%' OR COALESCE(v.party_name,'') ILIKE '%'||$3||'%')
         ORDER BY v.voucher_date DESC,v.created_at DESC LIMIT 300`,
        [kind, status, search]
      )).rows.map(mapVoucher);
      res.json({ items });
    } catch (error) { fail(res, error, 'VOUCHERS_QUERY_FAILED'); }
  });

  app.get('/api/db/finance/cash-vouchers/:id', ...finance, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return res.status(400).json({ error: 'INVALID_VOUCHER_ID' });
    try {
      const voucher = (await query(
        `SELECT v.*,je.id AS journal_id FROM cash_vouchers v
         LEFT JOIN journal_entries je ON je.id=v.journal_entry_id WHERE v.id=$1`,
        [String(req.params.id)]
      )).rows[0];
      if (!voucher) return res.status(404).json({ error: 'VOUCHER_NOT_FOUND' });
      res.json({ item: mapVoucher(voucher), lines: await loadVoucherLines({ query }, voucher.id) });
    } catch (error) { fail(res, error, 'VOUCHER_QUERY_FAILED'); }
  });

  app.post('/api/db/finance/cash-vouchers', ...finance, async (req, res) => {
    const parsed = z.object({
      kind: z.enum(['receipt', 'payment']),
      date: isoDate,
      paymentAccount: accountCode,
      partyType: z.enum(['customer', 'supplier', 'employee', 'other']).optional(),
      partyName: z.string().trim().max(200).nullable().optional(),
      reference: z.string().trim().max(120).nullable().optional(),
      notes: z.string().trim().max(500).nullable().optional(),
      lines: z.array(z.object({
        accountCode,
        description: z.string().trim().max(200).nullable().optional(),
        amount: z.number().positive(),
      }).strict()).min(1).max(50),
    }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_VOUCHER' });
    const lines = normalizeLines(parsed.data.lines);
    if (!lines.length) return res.status(400).json({ error: 'VOUCHER_EMPTY' });
    const total = money(lines.reduce((sum, line) => sum + line.amount, 0));
    try {
      const item = await withTransaction(async client => {
        const account = (await client.query(
          'SELECT code FROM chart_accounts WHERE code=$1 AND active=true AND is_postable=true',
          [parsed.data.paymentAccount]
        )).rows[0];
        if (!account) throw Object.assign(new Error('VOUCHER_PAYMENT_ACCOUNT_INVALID'), { status: 400 });
        const seq = (await client.query(`SELECT nextval('${SEQUENCE[parsed.data.kind]}')::int AS n`)).rows[0].n;
        const voucherNo = `${KIND_NO[parsed.data.kind]}-${parsed.data.date.slice(0, 7).replace('-', '')}-${String(seq).padStart(4, '0')}`;
        const voucher = (await client.query(
          `INSERT INTO cash_vouchers(voucher_no,kind,voucher_date,payment_account,party_type,party_name,
             reference,notes,total,created_by)
           VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
          [voucherNo, parsed.data.kind, parsed.data.date, parsed.data.paymentAccount,
            parsed.data.partyType || 'other', parsed.data.partyName || null, parsed.data.reference || null,
            parsed.data.notes || null, total, String(req.user.sub)]
        )).rows[0];
        for (const line of lines) {
          await client.query(
            `INSERT INTO cash_voucher_lines(voucher_id,account_code,description,amount,sort_order)
             VALUES($1,$2,$3,$4,$5)`,
            [voucher.id, line.accountCode, line.description || null, line.amount, line.sortOrder]
          );
        }
        await audit(client, req.user.sub, 'cash_voucher_created', 'cash_voucher', voucher.id, {
          kind: voucher.kind, voucherNo, total,
        });
        return voucher;
      });
      res.status(201).json({ item: mapVoucher(item), lines: await loadVoucherLines({ query }, item.id) });
    } catch (error) { fail(res, error, 'VOUCHER_CREATE_FAILED'); }
  });

  app.patch('/api/db/finance/cash-vouchers/:id', ...finance, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return res.status(400).json({ error: 'INVALID_VOUCHER_ID' });
    const parsed = z.object({
      date: isoDate.optional(),
      paymentAccount: accountCode.optional(),
      partyType: z.enum(['customer', 'supplier', 'employee', 'other']).optional(),
      partyName: z.string().trim().max(200).nullable().optional(),
      reference: z.string().trim().max(120).nullable().optional(),
      notes: z.string().trim().max(500).nullable().optional(),
      lines: z.array(z.object({
        accountCode,
        description: z.string().trim().max(200).nullable().optional(),
        amount: z.number().positive(),
      }).strict()).min(1).max(50).optional(),
    }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_VOUCHER_UPDATE' });
    const lines = parsed.data.lines ? normalizeLines(parsed.data.lines) : null;
    if (parsed.data.lines && !lines.length) return res.status(400).json({ error: 'VOUCHER_EMPTY' });
    try {
      const item = await withTransaction(async client => {
        const voucher = (await client.query('SELECT * FROM cash_vouchers WHERE id=$1 FOR UPDATE', [String(req.params.id)])).rows[0];
        if (!voucher) throw Object.assign(new Error('VOUCHER_NOT_FOUND'), { status: 404 });
        if (voucher.status !== 'draft') throw Object.assign(new Error('VOUCHER_NOT_DRAFT'), { status: 409 });
        if (parsed.data.paymentAccount) {
          const account = (await client.query(
            'SELECT code FROM chart_accounts WHERE code=$1 AND active=true AND is_postable=true',
            [parsed.data.paymentAccount]
          )).rows[0];
          if (!account) throw Object.assign(new Error('VOUCHER_PAYMENT_ACCOUNT_INVALID'), { status: 400 });
        }
        const total = lines ? money(lines.reduce((sum, line) => sum + line.amount, 0)) : money(voucher.total);
        const updated = (await client.query(
          `UPDATE cash_vouchers SET
             voucher_date=COALESCE($2,voucher_date),
             payment_account=COALESCE($3,payment_account),
             party_type=COALESCE($4,party_type),
             party_name=COALESCE($5,party_name),
             reference=COALESCE($6,reference),
             notes=COALESCE($7,notes),
             total=$8,updated_at=now()
           WHERE id=$1 RETURNING *`,
          [voucher.id, parsed.data.date || null, parsed.data.paymentAccount || null,
            parsed.data.partyType || null, parsed.data.partyName === undefined ? null : parsed.data.partyName,
            parsed.data.reference === undefined ? null : parsed.data.reference,
            parsed.data.notes === undefined ? null : parsed.data.notes, total]
        )).rows[0];
        if (lines) {
          await client.query('DELETE FROM cash_voucher_lines WHERE voucher_id=$1', [voucher.id]);
          for (const line of lines) {
            await client.query(
              `INSERT INTO cash_voucher_lines(voucher_id,account_code,description,amount,sort_order)
               VALUES($1,$2,$3,$4,$5)`,
              [voucher.id, line.accountCode, line.description || null, line.amount, line.sortOrder]
            );
          }
        }
        await audit(client, req.user.sub, 'cash_voucher_updated', 'cash_voucher', voucher.id, { total });
        return updated;
      });
      res.json({ item: mapVoucher(item), lines: await loadVoucherLines({ query }, item.id) });
    } catch (error) { fail(res, error, 'VOUCHER_UPDATE_FAILED'); }
  });

  app.delete('/api/db/finance/cash-vouchers/:id', ...finance, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return res.status(400).json({ error: 'INVALID_VOUCHER_ID' });
    try {
      await withTransaction(async client => {
        const voucher = (await client.query('SELECT * FROM cash_vouchers WHERE id=$1 FOR UPDATE', [String(req.params.id)])).rows[0];
        if (!voucher) throw Object.assign(new Error('VOUCHER_NOT_FOUND'), { status: 404 });
        if (voucher.status === 'posted') throw Object.assign(new Error('VOUCHER_POSTED_DELETE'), { status: 409 });
        await client.query('DELETE FROM cash_vouchers WHERE id=$1', [voucher.id]);
        await audit(client, req.user.sub, 'cash_voucher_deleted', 'cash_voucher', voucher.id, {
          voucherNo: voucher.voucher_no, total: money(voucher.total),
        });
      });
      res.json({ deleted: true });
    } catch (error) { fail(res, error, 'VOUCHER_DELETE_FAILED'); }
  });

  app.post('/api/db/finance/cash-vouchers/:id/post', ...finance, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return res.status(400).json({ error: 'INVALID_VOUCHER_ID' });
    try {
      const result = await withTransaction(async client => {
        const voucher = (await client.query('SELECT * FROM cash_vouchers WHERE id=$1 FOR UPDATE', [String(req.params.id)])).rows[0];
        if (!voucher) throw Object.assign(new Error('VOUCHER_NOT_FOUND'), { status: 404 });
        if (voucher.status === 'posted') throw Object.assign(new Error('VOUCHER_ALREADY_POSTED'), { status: 409 });
        if (voucher.status !== 'draft') throw Object.assign(new Error('VOUCHER_CANCELLED'), { status: 409 });
        const lines = await loadVoucherLines(client, voucher.id);
        if (!lines.length) throw Object.assign(new Error('VOUCHER_EMPTY'), { status: 409 });
        const journal = buildVoucherJournal({ voucher, lines });
        const posted = await postJournal(client, journal, String(req.user.sub));
        const updated = (await client.query(
          `UPDATE cash_vouchers SET status='posted',total=$2,journal_entry_id=$3,posted_by=$4,posted_at=now(),
             updated_at=now() WHERE id=$1 RETURNING *`,
          [voucher.id, journal.totalDebit, posted.id, String(req.user.sub)]
        )).rows[0];
        await audit(client, req.user.sub, 'cash_voucher_posted', 'cash_voucher', voucher.id, {
          journalEntryId: posted.id, total: journal.totalDebit,
        });
        return { voucher: updated, journalEntryId: posted.id };
      });
      res.status(201).json({ item: mapVoucher(result.voucher), journalEntryId: result.journalEntryId });
    } catch (error) { fail(res, error, 'VOUCHER_POST_FAILED'); }
  });

  app.post('/api/db/finance/cash-vouchers/:id/cancel', ...finance, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return res.status(400).json({ error: 'INVALID_VOUCHER_ID' });
    const parsed = z.object({ reason: z.string().trim().min(3).max(300) }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'VOUCHER_CANCEL_REASON_REQUIRED' });
    try {
      const result = await withTransaction(async client => {
        const voucher = (await client.query('SELECT * FROM cash_vouchers WHERE id=$1 FOR UPDATE', [String(req.params.id)])).rows[0];
        if (!voucher) throw Object.assign(new Error('VOUCHER_NOT_FOUND'), { status: 404 });
        if (voucher.status === 'cancelled') throw Object.assign(new Error('VOUCHER_ALREADY_CANCELLED'), { status: 409 });
        let reversalId = null;
        if (voucher.status === 'posted') {
          const reversed = await reverseJournal(client, {
            entryId: voucher.journal_entry_id,
            actorId: String(req.user.sub),
            reason: parsed.data.reason,
          });
          reversalId = reversed.id;
        }
        const updated = (await client.query(
          `UPDATE cash_vouchers SET status='cancelled',reversal_entry_id=$2,cancelled_by=$3,cancelled_at=now(),
             cancel_reason=$4,updated_at=now() WHERE id=$1 RETURNING *`,
          [voucher.id, reversalId, String(req.user.sub), parsed.data.reason]
        )).rows[0];
        await audit(client, req.user.sub, 'cash_voucher_cancelled', 'cash_voucher', voucher.id, {
          reversalEntryId: reversalId, reason: parsed.data.reason,
        });
        return { voucher: updated, reversalEntryId: reversalId };
      });
      res.json({ item: mapVoucher(result.voucher), reversalEntryId: result.reversalEntryId });
    } catch (error) { fail(res, error, 'VOUCHER_CANCEL_FAILED'); }
  });

  // -------------------------------------------------------------------------
  // Recurring journals
  // -------------------------------------------------------------------------
  app.get('/api/db/finance/recurring-journals', ...finance, async (_req, res) => {
    try {
      const items = (await query(
        `SELECT r.*,je.id AS last_journal_id,u.full_name AS created_by_name
         FROM recurring_journals r
         LEFT JOIN journal_entries je ON je.id=r.last_journal_id
         LEFT JOIN app_users u ON u.id=r.created_by
         ORDER BY r.status,r.next_run_date,r.name`
      )).rows.map(recurringJournal);
      res.json({ items });
    } catch (error) { fail(res, error, 'RECURRING_QUERY_FAILED'); }
  });

  app.post('/api/db/finance/recurring-journals', ...finance, async (req, res) => {
    const parsed = z.object({
      name: z.string().trim().min(2).max(120),
      description: z.string().trim().min(2).max(300),
      frequency: z.enum(['monthly', 'quarterly', 'yearly']),
      startDate: isoDate,
      endDate: isoDate.nullable().optional(),
      lines: z.array(z.object({
        accountCode,
        debit: z.number().min(0).optional(),
        credit: z.number().min(0).optional(),
        memo: z.string().trim().max(200).nullable().optional(),
      }).strict()).min(2).max(60),
    }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_RECURRING_JOURNAL' });
    const lines = validateTemplate(parsed.data.lines);
    if (!lines) return res.status(400).json({ error: 'INVALID_RECURRING_LINES' });
    if (parsed.data.endDate && parsed.data.endDate < parsed.data.startDate) {
      return res.status(400).json({ error: 'INVALID_RECURRING_DATES' });
    }
    try {
      const item = await withTransaction(async client => {
        const row = (await client.query(
          `INSERT INTO recurring_journals(name,description,frequency,start_date,end_date,next_run_date,lines,created_by)
           VALUES($1,$2,$3,$4,$5,$4,$6::jsonb,$7) RETURNING *`,
          [parsed.data.name, parsed.data.description, parsed.data.frequency, parsed.data.startDate,
            parsed.data.endDate || null, JSON.stringify(lines), String(req.user.sub)]
        )).rows[0];
        await audit(client, req.user.sub, 'recurring_journal_created', 'recurring_journal', row.id, {
          name: row.name, frequency: row.frequency, startDate: row.start_date,
        });
        return row;
      });
      res.status(201).json({ item: recurringJournal(item) });
    } catch (error) { fail(res, error, 'RECURRING_CREATE_FAILED'); }
  });

  app.patch('/api/db/finance/recurring-journals/:id', ...finance, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return res.status(400).json({ error: 'INVALID_RECURRING_ID' });
    const parsed = z.object({
      name: z.string().trim().min(2).max(120).optional(),
      description: z.string().trim().min(2).max(300).optional(),
      frequency: z.enum(['monthly', 'quarterly', 'yearly']).optional(),
      nextRunDate: isoDate.optional(),
      endDate: isoDate.nullable().optional(),
      status: z.enum(['active', 'paused']).optional(),
      lines: z.array(z.object({
        accountCode,
        debit: z.number().min(0).optional(),
        credit: z.number().min(0).optional(),
        memo: z.string().trim().max(200).nullable().optional(),
      }).strict()).min(2).max(60).optional(),
    }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_RECURRING_UPDATE' });
    const lines = parsed.data.lines ? validateTemplate(parsed.data.lines) : null;
    if (parsed.data.lines && !lines) return res.status(400).json({ error: 'INVALID_RECURRING_LINES' });
    try {
      const item = await withTransaction(async client => {
        const row = (await client.query('SELECT * FROM recurring_journals WHERE id=$1 FOR UPDATE', [String(req.params.id)])).rows[0];
        if (!row) throw Object.assign(new Error('RECURRING_NOT_FOUND'), { status: 404 });
        if (row.status === 'ended' && parsed.data.status === 'active') {
          throw Object.assign(new Error('RECURRING_ENDED'), { status: 409 });
        }
        const updated = (await client.query(
          `UPDATE recurring_journals SET
             name=COALESCE($2,name),
             description=COALESCE($3,description),
             frequency=COALESCE($4,frequency),
             next_run_date=COALESCE($5,next_run_date),
             end_date=CASE WHEN $6::boolean THEN $7 ELSE end_date END,
             status=COALESCE($8,status),
             lines=COALESCE($9::jsonb,lines),
             updated_at=now()
           WHERE id=$1 RETURNING *`,
          [row.id, parsed.data.name || null, parsed.data.description || null, parsed.data.frequency || null,
            parsed.data.nextRunDate || null,
            parsed.data.endDate !== undefined, parsed.data.endDate || null,
            parsed.data.status || null, lines ? JSON.stringify(lines) : null]
        )).rows[0];
        await audit(client, req.user.sub, 'recurring_journal_updated', 'recurring_journal', row.id, {
          status: updated.status, nextRunDate: updated.next_run_date,
        });
        return updated;
      });
      res.json({ item: recurringJournal(item) });
    } catch (error) { fail(res, error, 'RECURRING_UPDATE_FAILED'); }
  });

  app.delete('/api/db/finance/recurring-journals/:id', ...finance, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return res.status(400).json({ error: 'INVALID_RECURRING_ID' });
    try {
      await withTransaction(async client => {
        const row = (await client.query('SELECT * FROM recurring_journals WHERE id=$1 FOR UPDATE', [String(req.params.id)])).rows[0];
        if (!row) throw Object.assign(new Error('RECURRING_NOT_FOUND'), { status: 404 });
        if (num(row.run_count) > 0) throw Object.assign(new Error('RECURRING_HAS_RUNS'), { status: 409 });
        await client.query('DELETE FROM recurring_journals WHERE id=$1', [row.id]);
        await audit(client, req.user.sub, 'recurring_journal_deleted', 'recurring_journal', row.id, { name: row.name });
      });
      res.json({ deleted: true });
    } catch (error) { fail(res, error, 'RECURRING_DELETE_FAILED'); }
  });

  app.post('/api/db/finance/recurring-journals/run-due', ...finance, async (req, res) => {
    const asOf = String(req.body?.asOf || new Date().toISOString().slice(0, 10));
    if (!isoDate.safeParse(asOf).success) return res.status(400).json({ error: 'INVALID_RUN_DATE' });
    try {
      const due = (await query(
        `SELECT * FROM recurring_journals
         WHERE status='active' AND next_run_date <= $1::date
           AND (end_date IS NULL OR next_run_date <= end_date)
         ORDER BY next_run_date,name`, [asOf]
      )).rows;
      const runs = [];
      const failures = [];
      const actorId = String(req.user.sub);
      for (const row of due) {
        // One run per due date, repeated until the template is caught up with
        // asOf. Each period is posted in its own transaction so a single bad
        // period cannot roll back the whole catch-up.
        let guard = 0;
        try {
          while (guard++ < MAX_CATCH_UP) {
            const run = await withTransaction(async client => {
              const fresh = (await client.query(
                'SELECT * FROM recurring_journals WHERE id=$1 FOR UPDATE', [row.id]
              )).rows[0];
              if (!fresh || fresh.status !== 'active') return null;
              const runDate = isoDay(fresh.next_run_date);
              if (runDate > asOf) return null;
              if (fresh.end_date && runDate > isoDay(fresh.end_date)) {
                await client.query(
                  "UPDATE recurring_journals SET status='ended',updated_at=now() WHERE id=$1", [fresh.id]
                );
                return null;
              }
              return advanceRecurring(client, recurringRow(fresh), actorId, runDate);
            });
            if (!run) break;
            runs.push(run);
          }
          if (guard >= MAX_CATCH_UP) {
            failures.push({ id: row.id, name: row.name, error: 'RECURRING_CATCHUP_LIMIT' });
          }
        } catch (error) {
          failures.push({ id: row.id, name: row.name, error: error?.message || 'RECURRING_RUN_FAILED' });
        }
      }
      res.status(201).json({ runs, failures, due: due.length });
    } catch (error) { fail(res, error, 'RECURRING_RUN_FAILED'); }
  });

  app.post('/api/db/finance/recurring-journals/:id/run', ...finance, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return res.status(400).json({ error: 'INVALID_RECURRING_ID' });
    try {
      const result = await withTransaction(async client => {
        const row = (await client.query('SELECT * FROM recurring_journals WHERE id=$1 FOR UPDATE', [String(req.params.id)])).rows[0];
        if (!row) throw Object.assign(new Error('RECURRING_NOT_FOUND'), { status: 404 });
        if (row.status !== 'active') throw Object.assign(new Error('RECURRING_NOT_ACTIVE'), { status: 409 });
        const runDate = isoDay(row.next_run_date);
        if (row.end_date && runDate > isoDay(row.end_date)) {
          throw Object.assign(new Error('RECURRING_ENDED'), { status: 409 });
        }
        return advanceRecurring(client, recurringRow(row), String(req.user.sub), runDate);
      });
      res.status(201).json({ item: result });
    } catch (error) { fail(res, error, 'RECURRING_RUN_FAILED'); }
  });
}

// jsonb values arrive already parsed from pg, but guard against string payloads.
const recurringRow = row => ({
  ...row,
  lines: typeof row.lines === 'string' ? JSON.parse(row.lines) : row.lines,
});
