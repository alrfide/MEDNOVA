import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import { postJournal } from './db/financialAdapter.js';
import { chequeJournal } from './services/financialPosting.mjs';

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
const fail = (res, error, fallback = 'BANKING_OPERATION_FAILED') => {
  const message = typeof error === 'string' ? error : error?.message || fallback;
  res.status(typeof error === 'string' ? 400 : httpStatus(error)).json({ error: message });
};
const audit = (client, actorId, action, entityType, entityId, metadata = {}) =>
  client.query(
    'INSERT INTO audit_events(actor_id,action,entity_type,entity_id,metadata) VALUES($1,$2,$3,$4,$5::jsonb)',
    [actorId, action, entityType, entityId, JSON.stringify(metadata)]
  );

const mapReconciliation = row => ({
  ...row,
  statement_opening: money(row.statement_opening),
  statement_closing: money(row.statement_closing),
  book_balance: money(row.book_balance),
  difference: money(row.difference),
});

const mapCheque = row => ({ ...row, amount: money(row.amount) });

const CHEQUE_TRANSITIONS = {
  received: {
    in_hand: ['deposited', 'cleared', 'bounced', 'cancelled'],
    deposited: ['cleared', 'bounced', 'cancelled'],
  },
  issued: {
    issued: ['paid', 'bounced', 'cancelled'],
  },
};

// A cheque stage maps to one journal entry; "deposited" is a memo move only.
const STAGE_JOURNAL = {
  in_hand: 'created',
  issued: 'created',
  cleared: 'cleared',
  bounced: 'bounced',
  cancelled: 'cancelled',
  paid: 'paid',
};

export function registerBankingRoutes({ app, auth, allow, query, withTransaction }) {
  const finance = [auth, allow('admin', 'accountant')];

  // -------------------------------------------------------------------------
  // Bank accounts
  // -------------------------------------------------------------------------
  app.get('/api/db/finance/bank-accounts', ...finance, async (_req, res) => {
    try {
      const items = (await query(
        `SELECT ba.*,ca.name AS account_name,
          COALESCE((SELECT SUM(jl.debit-jl.credit) FROM journal_lines jl
            JOIN journal_entries je ON je.id=jl.entry_id
            WHERE je.status IN ('posted','reversed') AND jl.account_code=ba.account_code),0)::numeric AS book_balance
         FROM bank_accounts ba JOIN chart_accounts ca ON ca.code=ba.account_code
         ORDER BY ba.code`
      )).rows.map(row => ({ ...row, book_balance: money(row.book_balance) }));
      res.json({ items });
    } catch (error) { fail(res, error, 'BANK_ACCOUNTS_QUERY_FAILED'); }
  });

  app.post('/api/db/finance/bank-accounts', ...finance, async (req, res) => {
    const parsed = z.object({
      code: z.string().trim().min(1).max(30),
      name: z.string().trim().min(2).max(120),
      accountCode: z.string().regex(/^\d{2,10}$/),
      currency: z.string().length(3).optional(),
      iban: z.string().trim().max(60).nullable().optional(),
    }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_BANK_ACCOUNT' });
    try {
      const item = (await query(
        `INSERT INTO bank_accounts(code,name,account_code,currency,iban)
         VALUES($1,$2,$3,$4,$5) RETURNING *`,
        [parsed.data.code, parsed.data.name, parsed.data.accountCode, parsed.data.currency || 'YER', parsed.data.iban || null]
      )).rows[0];
      await query('INSERT INTO audit_events(actor_id,action,entity_type,entity_id,metadata) VALUES($1,$2,$3,$4,$5)',
        [req.user.sub, 'bank_account_created', 'bank_account', item.id, { code: item.code }]);
      res.status(201).json({ item });
    } catch (error) { fail(res, error, 'BANK_ACCOUNT_CREATE_FAILED'); }
  });

  app.patch('/api/db/finance/bank-accounts/:id', ...finance, async (req, res) => {
    const parsed = z.object({
      name: z.string().trim().min(2).max(120).optional(),
      iban: z.string().trim().max(60).nullable().optional(),
      active: z.boolean().optional(),
    }).strict().safeParse(req.body);
    if (!parsed.success || Object.keys(parsed.data).length === 0) return res.status(400).json({ error: 'INVALID_BANK_ACCOUNT_UPDATE' });
    try {
      const sets = [];
      const values = [];
      for (const [key, value] of Object.entries(parsed.data)) {
        values.push(value);
        sets.push(`${key}=$${values.length}`);
      }
      values.push(String(req.params.id));
      const item = (await query(`UPDATE bank_accounts SET ${sets.join(',')} WHERE id=$${values.length} RETURNING *`, values)).rows[0];
      if (!item) return res.status(404).json({ error: 'BANK_ACCOUNT_NOT_FOUND' });
      await query('INSERT INTO audit_events(actor_id,action,entity_type,entity_id,metadata) VALUES($1,$2,$3,$4,$5)',
        [req.user.sub, 'bank_account_updated', 'bank_account', item.id, { fields: Object.keys(parsed.data) }]);
      res.json({ item });
    } catch (error) { fail(res, error, 'BANK_ACCOUNT_UPDATE_FAILED'); }
  });

  // -------------------------------------------------------------------------
  // Bank ledger + statement lines + matching
  // -------------------------------------------------------------------------
  app.get('/api/db/finance/bank-accounts/:id/ledger', ...finance, async (req, res) => {
    const from = String(req.query.from || `${new Date().getFullYear()}-01-01`);
    const to = String(req.query.to || new Date().toISOString().slice(0, 10));
    try {
      const bank = (await query('SELECT * FROM bank_accounts WHERE id=$1', [String(req.params.id)])).rows[0];
      if (!bank) return res.status(404).json({ error: 'BANK_ACCOUNT_NOT_FOUND' });
      const account = (await query('SELECT * FROM chart_accounts WHERE code=$1', [bank.account_code])).rows[0];

      const opening = (await query(
        `SELECT COALESCE(SUM(jl.debit-jl.credit),0)::numeric AS balance FROM journal_lines jl
         JOIN journal_entries je ON je.id=jl.entry_id
         WHERE je.status IN ('posted','reversed') AND jl.account_code=$1 AND je.entry_date < $2::date`,
        [bank.account_code, from]
      )).rows[0].balance;
      const bookRows = (await query(
        `SELECT je.id AS entry_id,je.entry_date,je.description,je.reference,je.source_type,jl.debit,jl.credit
         FROM journal_lines jl JOIN journal_entries je ON je.id=jl.entry_id
         WHERE je.status IN ('posted','reversed') AND jl.account_code=$1
           AND je.entry_date >= $2::date AND je.entry_date < ($3::date + interval '1 day')
         ORDER BY je.entry_date,je.created_at,jl.line_no`,
        [bank.account_code, from, to]
      )).rows;
      let running = num(opening);
      const bookLines = bookRows.map(row => {
        running = money(running + num(row.debit) - num(row.credit));
        return { ...row, debit: money(row.debit), credit: money(row.credit), balance: running };
      });
      const statementLines = (await query(
        `SELECT * FROM bank_statement_lines WHERE bank_account_id=$1
           AND value_date >= $2::date AND value_date <= $3::date
         ORDER BY value_date,created_at`,
        [bank.id, from, to]
      )).rows.map(row => ({ ...row, debit: money(row.debit), credit: money(row.credit) }));
      const bookMovement = money(bookLines.reduce((sum, line) => sum + num(line.debit) - num(line.credit), 0));
      const countable = statementLines.filter(line => line.status !== 'ignored');
      const unmatched = statementLines.filter(line => line.status === 'unmatched');
      const statementMovement = money(countable.reduce((sum, line) => sum + num(line.debit) - num(line.credit), 0));
      res.json({
        bank, account, from, to,
        opening: money(opening), book_lines: bookLines, closing: money(running),
        statement_lines: statementLines,
        summary: {
          book_opening: money(opening),
          book_movement: bookMovement,
          book_balance: money(running),
          statement_movement: statementMovement,
          matched_count: statementLines.filter(line => line.status === 'matched').length,
          unmatched_count: unmatched.length,
          unmatched_amount: money(unmatched.reduce((sum, line) => sum + num(line.debit) - num(line.credit), 0)),
          difference: money(statementMovement - bookMovement),
        },
      });
    } catch (error) { fail(res, error, 'BANK_LEDGER_QUERY_FAILED'); }
  });

  app.post('/api/db/finance/bank-accounts/:id/statement-lines', ...finance, async (req, res) => {
    const parsed = z.object({
      batch: z.string().trim().max(60).optional(),
      lines: z.array(z.object({
        valueDate: isoDate,
        description: z.string().trim().max(300).optional(),
        reference: z.string().trim().max(80).optional(),
        debit: z.number().nonnegative().default(0),
        credit: z.number().nonnegative().default(0),
      }).strict()).min(1).max(500),
    }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_STATEMENT_LINES' });
    if (parsed.data.lines.some(line => (num(line.debit) > 0) === (num(line.credit) > 0))) {
      return res.status(400).json({ error: 'STATEMENT_LINE_SIDE_INVALID' });
    }
    try {
      const result = await withTransaction(async client => {
        const bank = (await client.query('SELECT * FROM bank_accounts WHERE id=$1', [String(req.params.id)])).rows[0];
        if (!bank) throw Object.assign(new Error('BANK_ACCOUNT_NOT_FOUND'), { status: 404 });
        let inserted = 0;
        for (const line of parsed.data.lines) {
          const row = await client.query(
            `INSERT INTO bank_statement_lines(bank_account_id,value_date,description,reference,debit,credit,import_batch)
             VALUES($1,$2,$3,$4,$5,$6,$7)
             ON CONFLICT (bank_account_id,value_date,COALESCE(reference,''),debit,credit) DO NOTHING
             RETURNING id`,
            [bank.id, line.valueDate, line.description || null, line.reference || null,
              money(line.debit), money(line.credit), parsed.data.batch || null]
          );
          inserted += row.rowCount || 0;
        }
        await audit(client, req.user.sub, 'bank_statement_imported', 'bank_account', bank.id, {
          requested: parsed.data.lines.length, inserted, batch: parsed.data.batch || null,
        });
        return { requested: parsed.data.lines.length, inserted };
      });
      res.status(201).json({ item: result });
    } catch (error) { fail(res, error, 'STATEMENT_IMPORT_FAILED'); }
  });

  app.post('/api/db/finance/bank-statement-lines/:id/match', ...finance, async (req, res) => {
    const parsed = z.object({ journalEntryId: uuid }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'JOURNAL_ENTRY_REQUIRED' });
    try {
      const result = await withTransaction(async client => {
        const line = (await client.query('SELECT * FROM bank_statement_lines WHERE id=$1 FOR UPDATE', [String(req.params.id)])).rows[0];
        if (!line) throw Object.assign(new Error('STATEMENT_LINE_NOT_FOUND'), { status: 404 });
        if (line.status !== 'unmatched') throw Object.assign(new Error('STATEMENT_LINE_ALREADY_HANDLED'), { status: 409 });
        const bank = (await client.query('SELECT * FROM bank_accounts WHERE id=$1', [line.bank_account_id])).rows[0];
        const entry = (await client.query(
          "SELECT * FROM journal_entries WHERE id=$1 AND status IN ('posted','reversed')",
          [parsed.data.journalEntryId]
        )).rows[0];
        if (!entry) throw Object.assign(new Error('JOURNAL_ENTRY_NOT_POSTED'), { status: 409 });
        const movement = (await client.query(
          `SELECT COALESCE(SUM(debit),0)::numeric AS debit, COALESCE(SUM(credit),0)::numeric AS credit
           FROM journal_lines WHERE entry_id=$1 AND account_code=$2`,
          [entry.id, bank.account_code]
        )).rows[0];
        const sameSide = num(line.debit) > 0
          ? money(movement.debit) === money(line.debit)
          : money(movement.credit) === money(line.credit);
        if (!sameSide) throw Object.assign(new Error('STATEMENT_LINE_AMOUNT_MISMATCH'), { status: 409 });
        const updated = (await client.query(
          `UPDATE bank_statement_lines SET status='matched',journal_entry_id=$2,matched_by=$3,matched_at=now()
           WHERE id=$1 RETURNING *`, [line.id, entry.id, req.user.sub]
        )).rows[0];
        await audit(client, req.user.sub, 'bank_statement_line_matched', 'bank_statement_line', line.id, {
          journalEntryId: entry.id,
        });
        return updated;
      });
      res.json({ item: result });
    } catch (error) { fail(res, error, 'STATEMENT_MATCH_FAILED'); }
  });

  app.post('/api/db/finance/bank-statement-lines/:id/unmatch', ...finance, async (req, res) => {
    try {
      const item = (await query(
        `UPDATE bank_statement_lines SET status='unmatched',journal_entry_id=NULL,matched_by=NULL,matched_at=NULL
         WHERE id=$1 AND status='matched' RETURNING *`, [String(req.params.id)]
      )).rows[0];
      if (!item) return res.status(409).json({ error: 'STATEMENT_LINE_NOT_MATCHED' });
      await query('INSERT INTO audit_events(actor_id,action,entity_type,entity_id,metadata) VALUES($1,$2,$3,$4,$5)',
        [req.user.sub, 'bank_statement_line_unmatched', 'bank_statement_line', item.id, {}]);
      res.json({ item });
    } catch (error) { fail(res, error, 'STATEMENT_UNMATCH_FAILED'); }
  });

  app.post('/api/db/finance/bank-statement-lines/:id/ignore', ...finance, async (req, res) => {
    try {
      const item = (await query(
        "UPDATE bank_statement_lines SET status='ignored' WHERE id=$1 AND status='unmatched' RETURNING *",
        [String(req.params.id)]
      )).rows[0];
      if (!item) return res.status(409).json({ error: 'STATEMENT_LINE_NOT_UNMATCHED' });
      await query('INSERT INTO audit_events(actor_id,action,entity_type,entity_id,metadata) VALUES($1,$2,$3,$4,$5)',
        [req.user.sub, 'bank_statement_line_ignored', 'bank_statement_line', item.id, {}]);
      res.json({ item });
    } catch (error) { fail(res, error, 'STATEMENT_IGNORE_FAILED'); }
  });

  // -------------------------------------------------------------------------
  // Reconciliation snapshots
  // -------------------------------------------------------------------------
  app.get('/api/db/finance/bank-reconciliations', ...finance, async (req, res) => {
    try {
      const values = [];
      let where = '';
      if (req.query.bankAccountId) {
        values.push(String(req.query.bankAccountId));
        where = 'WHERE r.bank_account_id=$1';
      }
      const items = (await query(
        `SELECT r.*,ba.code AS bank_code,ba.name AS bank_name
         FROM bank_reconciliations r JOIN bank_accounts ba ON ba.id=r.bank_account_id
         ${where} ORDER BY r.period_end DESC LIMIT 100`, values
      )).rows.map(mapReconciliation);
      res.json({ items });
    } catch (error) { fail(res, error, 'RECONCILIATIONS_QUERY_FAILED'); }
  });

  app.post('/api/db/finance/bank-reconciliations', ...finance, async (req, res) => {
    const parsed = z.object({
      bankAccountId: uuid,
      periodStart: isoDate,
      periodEnd: isoDate,
      statementOpening: z.number().default(0),
      statementClosing: z.number(),
      notes: z.string().trim().max(500).optional(),
    }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_RECONCILIATION' });
    if (parsed.data.periodEnd < parsed.data.periodStart) return res.status(400).json({ error: 'RECONCILIATION_PERIOD_INVALID' });
    try {
      const result = await withTransaction(async client => {
        const bank = (await client.query('SELECT * FROM bank_accounts WHERE id=$1', [parsed.data.bankAccountId])).rows[0];
        if (!bank) throw Object.assign(new Error('BANK_ACCOUNT_NOT_FOUND'), { status: 404 });
        const book = (await client.query(
          `SELECT COALESCE(SUM(jl.debit-jl.credit),0)::numeric AS balance FROM journal_lines jl
           JOIN journal_entries je ON je.id=jl.entry_id
           WHERE je.status IN ('posted','reversed') AND jl.account_code=$1 AND je.entry_date < ($2::date + interval '1 day')`,
          [bank.account_code, parsed.data.periodEnd]
        )).rows[0].balance;
        const item = (await client.query(
          `INSERT INTO bank_reconciliations(
             bank_account_id,period_start,period_end,statement_opening,statement_closing,book_balance,difference,notes,created_by
           ) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
          [bank.id, parsed.data.periodStart, parsed.data.periodEnd, money(parsed.data.statementOpening),
            money(parsed.data.statementClosing), money(book), money(num(parsed.data.statementClosing) - num(book)),
            parsed.data.notes || null, req.user.sub]
        )).rows[0];
        await audit(client, req.user.sub, 'bank_reconciliation_created', 'bank_reconciliation', item.id, {
          bankAccountId: bank.id, difference: money(item.difference),
        });
        return item;
      });
      res.status(201).json({ item: mapReconciliation(result) });
    } catch (error) { fail(res, error, 'RECONCILIATION_CREATE_FAILED'); }
  });

  app.post('/api/db/finance/bank-reconciliations/:id/complete', ...finance, async (req, res) => {
    try {
      const result = await withTransaction(async client => {
        const item = (await client.query('SELECT * FROM bank_reconciliations WHERE id=$1 FOR UPDATE', [String(req.params.id)])).rows[0];
        if (!item) throw Object.assign(new Error('RECONCILIATION_NOT_FOUND'), { status: 404 });
        if (item.status === 'completed') throw Object.assign(new Error('RECONCILIATION_ALREADY_COMPLETED'), { status: 409 });
        const updated = (await client.query(
          "UPDATE bank_reconciliations SET status='completed',completed_by=$2,completed_at=now() WHERE id=$1 RETURNING *",
          [item.id, req.user.sub]
        )).rows[0];
        await audit(client, req.user.sub, 'bank_reconciliation_completed', 'bank_reconciliation', item.id, {
          difference: money(item.difference),
        });
        return updated;
      });
      res.json({ item: mapReconciliation(result) });
    } catch (error) { fail(res, error, 'RECONCILIATION_COMPLETE_FAILED'); }
  });

  // -------------------------------------------------------------------------
  // Cheques
  // -------------------------------------------------------------------------
  app.get('/api/db/finance/cheques', ...finance, async (req, res) => {
    try {
      const values = [];
      const where = [];
      if (req.query.direction && ['received', 'issued'].includes(String(req.query.direction))) {
        values.push(String(req.query.direction));
        where.push(`c.direction=$${values.length}`);
      }
      if (req.query.status) {
        values.push(String(req.query.status));
        where.push(`c.status=$${values.length}`);
      }
      const items = (await query(
        `SELECT c.*,o.name AS organization_name,ba.code AS bank_code,ba.name AS bank_name
         FROM cheques c LEFT JOIN organizations o ON o.id=c.organization_id
         LEFT JOIN bank_accounts ba ON ba.id=c.bank_account_id
         ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
         ORDER BY c.due_date,c.created_at DESC LIMIT 200`, values
      )).rows.map(mapCheque);
      res.json({ items });
    } catch (error) { fail(res, error, 'CHEQUES_QUERY_FAILED'); }
  });

  app.post('/api/db/finance/cheques', ...finance, async (req, res) => {
    const parsed = z.object({
      direction: z.enum(['received', 'issued']),
      chequeNo: z.string().trim().min(1).max(40),
      bankName: z.string().trim().max(120).optional(),
      bankAccountId: uuid.nullable().optional(),
      organizationId: uuid.nullable().optional(),
      amount: z.number().positive(),
      dueDate: isoDate,
      notes: z.string().trim().max(500).optional(),
    }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_CHEQUE' });
    try {
      const result = await withTransaction(async client => {
        const bank = parsed.data.bankAccountId
          ? (await client.query('SELECT * FROM bank_accounts WHERE id=$1 AND active=true', [parsed.data.bankAccountId])).rows[0]
          : (await client.query("SELECT * FROM bank_accounts WHERE account_code='1010' AND active=true ORDER BY created_at LIMIT 1")).rows[0];
        if (!bank) throw Object.assign(new Error('BANK_ACCOUNT_NOT_FOUND'), { status: 400 });
        const id = randomUUID();
        const status = parsed.data.direction === 'received' ? 'in_hand' : 'issued';
        const journal = chequeJournal({
          chequeId: id, direction: parsed.data.direction, stage: 'created',
          chequeNo: parsed.data.chequeNo, amount: parsed.data.amount,
          bankAccountCode: bank.account_code,
        });
        const posted = await postJournal(client, journal, String(req.user.sub));
        const item = (await client.query(
          `INSERT INTO cheques(id,direction,cheque_no,bank_name,bank_account_id,organization_id,amount,due_date,status,journal_entry_id,notes,created_by)
           VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
          [id, parsed.data.direction, parsed.data.chequeNo, parsed.data.bankName || null, bank.id,
            parsed.data.organizationId || null, money(parsed.data.amount), parsed.data.dueDate, status,
            posted.id, parsed.data.notes || null, req.user.sub]
        )).rows[0];
        await audit(client, req.user.sub, 'cheque_created', 'cheque', id, {
          direction: parsed.data.direction, amount: money(parsed.data.amount), journalEntryId: posted.id,
        });
        return item;
      });
      res.status(201).json({ item: mapCheque(result) });
    } catch (error) { fail(res, error, 'CHEQUE_CREATE_FAILED'); }
  });

  app.post('/api/db/finance/cheques/:id/transition', ...finance, async (req, res) => {
    const parsed = z.object({ status: z.string().min(2).max(20), notes: z.string().trim().max(300).optional() }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_CHEQUE_TRANSITION' });
    try {
      const result = await withTransaction(async client => {
        const cheque = (await client.query('SELECT * FROM cheques WHERE id=$1 FOR UPDATE', [String(req.params.id)])).rows[0];
        if (!cheque) throw Object.assign(new Error('CHEQUE_NOT_FOUND'), { status: 404 });
        const allowed = CHEQUE_TRANSITIONS[cheque.direction]?.[cheque.status] || [];
        if (!allowed.includes(parsed.data.status)) {
          throw Object.assign(new Error('CHEQUE_TRANSITION_NOT_ALLOWED'), { status: 409 });
        }
        const bank = cheque.bank_account_id
          ? (await client.query('SELECT * FROM bank_accounts WHERE id=$1', [cheque.bank_account_id])).rows[0]
          : null;
        let journalEntryId = cheque.journal_entry_id;
        const stage = STAGE_JOURNAL[parsed.data.status];
        if (stage && stage !== 'created') {
          const journal = chequeJournal({
            chequeId: cheque.id, direction: cheque.direction, stage,
            chequeNo: cheque.cheque_no, amount: num(cheque.amount),
            bankAccountCode: bank?.account_code || '1010',
          });
          const posted = await postJournal(client, journal, String(req.user.sub));
          journalEntryId = posted.id;
        }
        const item = (await client.query(
          `UPDATE cheques SET status=$2,journal_entry_id=$3,
             notes=COALESCE($4,notes) WHERE id=$1 RETURNING *`,
          [cheque.id, parsed.data.status, journalEntryId, parsed.data.notes || null]
        )).rows[0];
        await audit(client, req.user.sub, 'cheque_status_changed', 'cheque', cheque.id, {
          from: cheque.status, to: parsed.data.status, journalEntryId,
        });
        return item;
      });
      res.json({ item: mapCheque(result) });
    } catch (error) { fail(res, error, 'CHEQUE_TRANSITION_FAILED'); }
  });
}
