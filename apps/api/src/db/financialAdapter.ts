import { withTransaction } from './pool.js';

const asDate = (value: any) => {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) throw Object.assign(new Error('INVALID_JOURNAL_DATE'), { status: 400 });
  return date;
};

/** Resolve the monthly accounting period that contains the given date. */
export const resolvePeriod = async (client: any, value: any) => {
  const iso = asDate(value).toISOString().slice(0, 10);
  const result = await client.query(
    `SELECT id,status,starts_on,ends_on FROM accounting_periods
     WHERE starts_on <= $1::date AND ends_on >= $1::date
     ORDER BY starts_on DESC LIMIT 1`,
    [iso]
  );
  return result.rows[0] || null;
};

/**
 * Post a balanced journal entry. The function is idempotent per
 * (source_type, source_id), refuses closed periods, unknown/non-postable
 * accounts and unknown cost centers, and writes line numbers for audit.
 */
export const postJournal = async (client: any, journal: any, actorId: string) => {
  const prior = await client.query(
    'SELECT id FROM journal_entries WHERE source_type=$1 AND source_id=$2 FOR UPDATE',
    [journal.sourceType, journal.sourceId]
  );
  if (prior.rowCount) return { id: prior.rows[0].id, duplicate: true };

  const period = await resolvePeriod(client, journal.date);
  if (period && period.status !== 'open') {
    throw Object.assign(new Error('ACCOUNTING_PERIOD_CLOSED'), { status: 409 });
  }

  const codes = [...new Set(journal.lines.map((line: any) => String(line.accountCode)))];
  const accounts = await client.query(
    'SELECT code,is_postable FROM chart_accounts WHERE active=true AND code=ANY($1::text[])',
    [codes]
  );
  if (accounts.rowCount !== codes.length) throw Object.assign(new Error('JOURNAL_ACCOUNT_UNKNOWN'), { status: 400 });
  if (accounts.rows.some((account: any) => account.is_postable === false)) {
    throw Object.assign(new Error('JOURNAL_ACCOUNT_NOT_POSTABLE'), { status: 400 });
  }

  const costCenterIds = [...new Set(journal.lines.map((line: any) => line.costCenterId).filter(Boolean))];
  if (costCenterIds.length) {
    const centers = await client.query(
      'SELECT id FROM cost_centers WHERE id=ANY($1::uuid[]) AND active=true',
      [costCenterIds]
    );
    if (centers.rowCount !== costCenterIds.length) {
      throw Object.assign(new Error('COST_CENTER_UNKNOWN'), { status: 400 });
    }
  }

  const branchIds = [...new Set([journal.branchId, ...journal.lines.map((line: any) => line.branchId)].filter(Boolean))];
  if (branchIds.length) {
    const branches = await client.query(
      'SELECT id FROM branches WHERE id=ANY($1::uuid[]) AND active=true',
      [branchIds]
    );
    if (branches.rowCount !== branchIds.length) {
      throw Object.assign(new Error('BRANCH_UNKNOWN'), { status: 400 });
    }
  }

  const profitCenterIds = [...new Set(journal.lines.map((line: any) => line.profitCenterId).filter(Boolean))];
  if (profitCenterIds.length) {
    const centers = await client.query(
      'SELECT id FROM profit_centers WHERE id=ANY($1::uuid[]) AND active=true',
      [profitCenterIds]
    );
    if (centers.rowCount !== profitCenterIds.length) {
      throw Object.assign(new Error('PROFIT_CENTER_UNKNOWN'), { status: 400 });
    }
  }

  const entry = await client.query(
    `INSERT INTO journal_entries(
       source_type,source_id,entry_date,description,total_debit,total_credit,status,
       voucher_type,reference,currency,exchange_rate,period_id,created_by,posted_at,notes,branch_id
     ) VALUES($1,$2,$3,$4,$5,$6,'posted',$7,$8,$9,$10,$11,$12,now(),$13,$14) RETURNING id`,
    [
      journal.sourceType,
      journal.sourceId,
      journal.date,
      journal.description,
      journal.totalDebit,
      journal.totalCredit,
      journal.voucherType || 'auto',
      journal.reference || null,
      journal.currency || 'YER',
      journal.exchangeRate || 1,
      period?.id || null,
      actorId,
      journal.notes || null,
      journal.branchId || null,
    ]
  );

  let lineNo = 1;
  for (const line of journal.lines) {
    await client.query(
      `INSERT INTO journal_lines(entry_id,account_code,debit,credit,memo,cost_center_id,line_no,currency,foreign_debit,foreign_credit,exchange_rate,branch_id,profit_center_id)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
      [entry.rows[0].id, line.accountCode, line.debit, line.credit, line.memo || '', line.costCenterId || null, lineNo++,
        line.currency || null, line.foreignDebit ?? null, line.foreignCredit ?? null, line.exchangeRate ?? null,
        line.branchId || null, line.profitCenterId || null]
    );
  }
  return { id: entry.rows[0].id, duplicate: false };
};

/** Reverse a posted journal by creating a mirrored entry in an open period. */
export const reverseJournal = async (client: any, { entryId, actorId, reason, date }: any) => {
  const original = (await client.query('SELECT * FROM journal_entries WHERE id=$1 FOR UPDATE', [entryId])).rows[0];
  if (!original) throw Object.assign(new Error('JOURNAL_NOT_FOUND'), { status: 404 });
  if (original.status !== 'posted') throw Object.assign(new Error('JOURNAL_NOT_POSTED'), { status: 409 });
  if (original.reversed_by) throw Object.assign(new Error('JOURNAL_ALREADY_REVERSED'), { status: 409 });
  if (!reason || !String(reason).trim()) throw Object.assign(new Error('REVERSAL_REASON_REQUIRED'), { status: 400 });

  // Default to the original entry's date: a reversal belongs to the same
  // accounting day as the entry it cancels, and using "now" made the reversal
  // drift a day after local midnight (UTC+3) and fall outside same-day reports.
  const reversalDate = date || original.entry_date || new Date().toISOString();
  const period = await resolvePeriod(client, reversalDate);
  if (period && period.status !== 'open') {
    throw Object.assign(new Error('ACCOUNTING_PERIOD_CLOSED'), { status: 409 });
  }

  const lines = (await client.query(
    'SELECT account_code,debit,credit,memo,cost_center_id,currency,foreign_debit,foreign_credit,exchange_rate,branch_id,profit_center_id FROM journal_lines WHERE entry_id=$1 ORDER BY line_no NULLS LAST,id',
    [entryId]
  )).rows;

  const total = Number(original.total_debit);
  const reversal = (await client.query(
    `INSERT INTO journal_entries(
       source_type,source_id,entry_date,description,total_debit,total_credit,status,
       voucher_type,reference,currency,exchange_rate,period_id,created_by,posted_at,reversal_of,reversal_reason,branch_id
     ) VALUES('reversal',$1,$2,$3,$4,$4,'posted',$5,$6,$7,$8,$9,$10,now(),$1,$11,$12) RETURNING id`,
    [
      original.id,
      reversalDate,
      `عكس القيد: ${original.description}`,
      total,
      original.voucher_type,
      original.reference,
      original.currency,
      original.exchange_rate,
      period?.id || null,
      actorId,
      String(reason).trim(),
      original.branch_id || null,
    ]
  )).rows[0];

  let lineNo = 1;
  for (const line of lines) {
    await client.query(
      `INSERT INTO journal_lines(entry_id,account_code,debit,credit,memo,cost_center_id,line_no,currency,foreign_debit,foreign_credit,exchange_rate,branch_id,profit_center_id)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
      [reversal.id, line.account_code, line.credit, line.debit, line.memo, line.cost_center_id, lineNo++,
        line.currency || null, line.foreign_credit ?? null, line.foreign_debit ?? null, line.exchange_rate ?? null,
        line.branch_id || null, line.profit_center_id || null]
    );
  }

  await client.query(
    "UPDATE journal_entries SET status='reversed',reversed_by=$2,reversal_reason=$3 WHERE id=$1",
    [original.id, reversal.id, String(reason).trim()]
  );
  return { id: reversal.id, reversedEntryId: original.id };
};

export const postJournalTransaction = async (journal: any, actorId: string) =>
  withTransaction(async (client) => postJournal(client, journal, actorId));
