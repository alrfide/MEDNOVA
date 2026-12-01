import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { postJournal, reverseJournal } from './db/financialAdapter.js';
import { buildJournal } from './services/financialPosting.mjs';

const num = value => Number(value || 0);
const money = value => Math.round((num(value) + Number.EPSILON) * 100) / 100;
const rate6 = value => Math.round((num(value) + Number.EPSILON) * 1e6) / 1e6;
const uuid = z.string().uuid();
const isoDate = z.string().date();
const GAIN_ACCOUNT = '4300';
const LOSS_ACCOUNT = '5400';
const BASE_CURRENCY = 'YER';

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

/**
 * Foreign-currency balances per account as of a date. Base debit/credit stay in
 * the reporting currency, so `base_balance` already contains every revaluation
 * posted to the account and a second run on the same date is a no-op.
 */
const loadPositions = async (query, asOf, accountCodes = []) => {
  const accounts = Array.isArray(accountCodes) && accountCodes.length ? accountCodes : null;
  const rows = (await query(
    `SELECT l.account_code, a.name AS account_name, l.currency,
       SUM(COALESCE(l.foreign_debit,0) - COALESCE(l.foreign_credit,0))::float8 AS foreign_balance,
       SUM(l.debit - l.credit)::float8 AS base_balance
     FROM journal_lines l
     JOIN journal_entries je ON je.id=l.entry_id
     JOIN chart_accounts a ON a.code=l.account_code
     WHERE l.currency IS NOT NULL AND l.currency <> $2
       AND je.status IN ('posted','reversed') AND je.voucher_type <> 'closing'
       AND je.entry_date <= $1::date
       AND ($3::text[] IS NULL OR l.account_code = ANY($3::text[]))
     GROUP BY l.account_code, a.name, l.currency
     HAVING SUM(COALESCE(l.foreign_debit,0) - COALESCE(l.foreign_credit,0)) <> 0
     ORDER BY l.account_code, l.currency`,
    [asOf, BASE_CURRENCY, accounts]
  )).rows;

  const rates = (await query(
    `SELECT DISTINCT ON (currency) currency, rate::float8 AS rate, effective_date
     FROM exchange_rates
     WHERE base_currency=$2 AND effective_date <= $1::date
     ORDER BY currency, effective_date DESC, created_at DESC`,
    [asOf, BASE_CURRENCY]
  )).rows;
  const rateByCurrency = new Map(rates.map(row => [row.currency, row]));

  const positions = rows.map(row => {
    const rateRow = rateByCurrency.get(row.currency);
    const foreignBalance = Math.round(row.foreign_balance * 1e4) / 1e4;
    const baseBalance = money(row.base_balance);
    if (!rateRow) {
      return {
        account_code: row.account_code, account_name: row.account_name, currency: row.currency,
        foreign_balance: foreignBalance, base_balance: baseBalance,
        rate: null, base_after: null, delta: 0, missing_rate: true,
      };
    }
    const rate = rate6(rateRow.rate);
    const baseAfter = money(foreignBalance * rate);
    return {
      account_code: row.account_code, account_name: row.account_name, currency: row.currency,
      foreign_balance: foreignBalance, base_balance: baseBalance,
      rate, base_after: baseAfter, delta: money(baseAfter - baseBalance), missing_rate: false,
    };
  }).filter(position => Math.abs(position.delta) >= 0.01 || position.missing_rate);

  const totals = positions.reduce((acc, position) => {
    if (position.missing_rate) return acc;
    if (position.delta > 0) acc.gain = money(acc.gain + position.delta);
    else acc.loss = money(acc.loss - position.delta);
    return acc;
  }, { gain: 0, loss: 0 });
  totals.net = money(totals.gain - totals.loss);
  return { positions, totals, rates: rates.map(row => ({ ...row, effective_date: isoDay(row.effective_date) })) };
};

const revaluationJournal = ({ asOf, positions, totals }) => {
  const lines = positions
    .filter(position => !position.missing_rate && Math.abs(position.delta) >= 0.01)
    .map(position => position.delta > 0
      ? { accountCode: position.account_code, debit: position.delta, currency: position.currency, memo: `إعادة تقييم ${position.currency}` }
      : { accountCode: position.account_code, credit: -position.delta, currency: position.currency, memo: `إعادة تقييم ${position.currency}` });
  if (!lines.length) throw Object.assign(new Error('FX_NO_REVALUATION'), { status: 409 });
  if (totals.gain > 0) lines.push({ accountCode: GAIN_ACCOUNT, credit: totals.gain, memo: 'أرباح فروق عملة غير محققة' });
  if (totals.loss > 0) lines.push({ accountCode: LOSS_ACCOUNT, debit: totals.loss, memo: 'خسائر فروق عملة غير محققة' });
  return buildJournal({
    sourceType: 'fx_revaluation',
    sourceId: randomUUID(),
    date: asOf,
    description: `إعادة تقييم العملات الأجنبية ${asOf}`,
    voucherType: 'adjustment',
    reference: `FX-${asOf}`,
    lines,
  });
};

export function registerFxRoutes({ app, auth, allow, query, withTransaction }) {
  const finance = [auth, allow('admin', 'accountant')];

  // -------------------------------------------------------------------------
  // Currencies and dated exchange rates
  // -------------------------------------------------------------------------
  app.get('/api/db/finance/currencies', ...finance, async (_req, res) => {
    try {
      const items = (await query(
        `SELECT c.*,
           (SELECT rate::float8 FROM exchange_rates r WHERE r.currency=c.code AND r.base_currency=$1
             ORDER BY r.effective_date DESC, r.created_at DESC LIMIT 1) AS latest_rate,
           (SELECT effective_date FROM exchange_rates r WHERE r.currency=c.code AND r.base_currency=$1
             ORDER BY r.effective_date DESC, r.created_at DESC LIMIT 1) AS latest_rate_date
         FROM currencies c ORDER BY c.is_base DESC,c.code`,
        [BASE_CURRENCY]
      )).rows.map(row => ({ ...row, latest_rate_date: row.latest_rate_date ? isoDay(row.latest_rate_date) : null }));
      res.json({ items, baseCurrency: BASE_CURRENCY });
    } catch (error) { fail(res, error, 'CURRENCIES_QUERY_FAILED'); }
  });

  app.post('/api/db/finance/currencies', ...finance, async (req, res) => {
    const parsed = z.object({
      code: z.string().trim().length(3).transform(value => value.toUpperCase()),
      nameAr: z.string().trim().min(2).max(80),
      nameEn: z.string().trim().max(80).nullable().optional(),
      symbol: z.string().trim().max(8).nullable().optional(),
      decimals: z.number().int().min(0).max(6).optional(),
    }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_CURRENCY' });
    try {
      const item = await withTransaction(async client => {
        const row = (await client.query(
          `INSERT INTO currencies(code,name_ar,name_en,symbol,decimals)
           VALUES($1,$2,$3,$4,$5)
           ON CONFLICT (code) DO UPDATE SET name_ar=EXCLUDED.name_ar,name_en=EXCLUDED.name_en,
             symbol=EXCLUDED.symbol,decimals=EXCLUDED.decimals
           RETURNING *`,
          [parsed.data.code, parsed.data.nameAr, parsed.data.nameEn || null, parsed.data.symbol || null,
            parsed.data.decimals ?? 2]
        )).rows[0];
        await audit(client, req.user.sub, 'currency_saved', 'currency', null, { code: row.code });
        return row;
      });
      res.status(201).json({ item });
    } catch (error) { fail(res, error, 'CURRENCY_SAVE_FAILED'); }
  });

  app.get('/api/db/finance/exchange-rates', ...finance, async (req, res) => {
    try {
      const currency = String(req.query.currency || '').trim().toUpperCase();
      const items = (await query(
        `SELECT r.*,c.name_ar AS currency_name,u.full_name AS created_by_name
         FROM exchange_rates r
         JOIN currencies c ON c.code=r.currency
         LEFT JOIN app_users u ON u.id=r.created_by
         WHERE ($1='' OR r.currency=$1)
         ORDER BY r.effective_date DESC,r.currency LIMIT 300`,
        [currency]
      )).rows.map(row => ({ ...row, rate: rate6(row.rate), effective_date: isoDay(row.effective_date) }));
      res.json({ items });
    } catch (error) { fail(res, error, 'RATES_QUERY_FAILED'); }
  });

  app.post('/api/db/finance/exchange-rates', ...finance, async (req, res) => {
    const parsed = z.object({
      currency: z.string().trim().length(3).transform(value => value.toUpperCase()),
      baseCurrency: z.string().trim().length(3).transform(value => value.toUpperCase()).optional(),
      rate: z.number().positive().max(1e9),
      effectiveDate: isoDate,
      source: z.enum(['manual', 'import', 'central_bank']).optional(),
    }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_EXCHANGE_RATE' });
    const baseCurrency = parsed.data.baseCurrency || BASE_CURRENCY;
    if (parsed.data.currency === baseCurrency) return res.status(400).json({ error: 'FX_RATE_BASE_INVALID' });
    try {
      const item = await withTransaction(async client => {
        const currency = (await client.query('SELECT code FROM currencies WHERE code=$1', [parsed.data.currency])).rows[0];
        if (!currency) throw Object.assign(new Error('CURRENCY_UNKNOWN'), { status: 400 });
        const row = (await client.query(
          `INSERT INTO exchange_rates(currency,base_currency,rate,effective_date,source,created_by)
           VALUES($1,$2,$3,$4,$5,$6)
           ON CONFLICT (currency,base_currency,effective_date) DO UPDATE SET
             rate=EXCLUDED.rate,source=EXCLUDED.source,created_by=EXCLUDED.created_by,created_at=now()
           RETURNING *`,
          [parsed.data.currency, baseCurrency, rate6(parsed.data.rate), parsed.data.effectiveDate,
            parsed.data.source || 'manual', String(req.user.sub)]
        )).rows[0];
        await audit(client, req.user.sub, 'exchange_rate_saved', 'exchange_rate', row.id, {
          currency: row.currency, rate: rate6(row.rate), effectiveDate: isoDay(row.effective_date),
        });
        return row;
      });
      res.status(201).json({ item: { ...item, rate: rate6(item.rate), effective_date: isoDay(item.effective_date) } });
    } catch (error) { fail(res, error, 'RATE_SAVE_FAILED'); }
  });

  // -------------------------------------------------------------------------
  // Foreign-currency positions and revaluation
  // -------------------------------------------------------------------------
  const readAsOf = value => (isoDate.safeParse(value).success ? value : null);

  app.get('/api/db/finance/fx/positions', ...finance, async (req, res) => {
    const asOf = readAsOf(req.query.asOf);
    if (!asOf) return res.status(400).json({ error: 'INVALID_FX_DATE' });
    try {
      res.json({ asOf, ...(await loadPositions(query, asOf)) });
    } catch (error) { fail(res, error, 'FX_POSITIONS_FAILED'); }
  });

  app.post('/api/db/finance/fx/revaluations/preview', ...finance, async (req, res) => {
    const parsed = z.object({
      asOf: isoDate,
      accountCodes: z.array(z.string().trim().min(1).max(20)).max(200).optional(),
    }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_FX_PREVIEW' });
    try {
      const result = await loadPositions(query, parsed.data.asOf, parsed.data.accountCodes);
      res.json({ asOf: parsed.data.asOf, ...result });
    } catch (error) { fail(res, error, 'FX_PREVIEW_FAILED'); }
  });

  const mapRevaluation = row => ({
    ...row,
    as_of: isoDay(row.as_of),
    gain_total: money(row.gain_total),
    loss_total: money(row.loss_total),
    net_amount: money(row.net_amount),
  });

  app.get('/api/db/finance/fx/revaluations', ...finance, async (_req, res) => {
    try {
      const items = (await query(
        `SELECT r.*,u.full_name AS created_by_name,
           (SELECT COUNT(*)::int FROM fx_revaluation_lines l WHERE l.revaluation_id=r.id) AS line_count
         FROM fx_revaluations r
         LEFT JOIN app_users u ON u.id=r.created_by
         ORDER BY r.as_of DESC,r.created_at DESC LIMIT 200`
      )).rows.map(mapRevaluation);
      res.json({ items });
    } catch (error) { fail(res, error, 'FX_REVALUATIONS_FAILED'); }
  });

  app.get('/api/db/finance/fx/revaluations/:id', ...finance, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return res.status(400).json({ error: 'INVALID_REVALUATION_ID' });
    try {
      const row = (await query('SELECT * FROM fx_revaluations WHERE id=$1', [String(req.params.id)])).rows[0];
      if (!row) return res.status(404).json({ error: 'REVALUATION_NOT_FOUND' });
      const lines = (await query(
        `SELECT l.*,a.name AS account_name FROM fx_revaluation_lines l
         JOIN chart_accounts a ON a.code=l.account_code
         WHERE l.revaluation_id=$1 ORDER BY l.sort_order,l.id`,
        [row.id]
      )).rows.map(line => ({
        ...line,
        foreign_balance: Math.round(num(line.foreign_balance) * 1e4) / 1e4,
        old_rate: rate6(line.old_rate),
        new_rate: rate6(line.new_rate),
        base_before: money(line.base_before),
        base_after: money(line.base_after),
        delta: money(line.delta),
      }));
      res.json({ item: mapRevaluation(row), lines });
    } catch (error) { fail(res, error, 'FX_REVALUATION_FAILED'); }
  });

  app.post('/api/db/finance/fx/revaluations', ...finance, async (req, res) => {
    const parsed = z.object({
      asOf: isoDate,
      notes: z.string().trim().max(300).nullable().optional(),
      accountCodes: z.array(z.string().trim().min(1).max(20)).max(200).optional(),
    }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_FX_REVALUATION' });
    try {
      const result = await withTransaction(async client => {
        const existing = (await client.query(
          "SELECT id FROM fx_revaluations WHERE as_of=$1 AND status='posted'", [parsed.data.asOf]
        )).rows[0];
        if (existing) throw Object.assign(new Error('FX_REVALUATION_EXISTS'), { status: 409 });
        const { positions, totals } = await loadPositions(
          client.query.bind(client), parsed.data.asOf, parsed.data.accountCodes
        );
        if (positions.some(position => position.missing_rate)) {
          throw Object.assign(new Error('FX_RATE_MISSING'), { status: 409 });
        }
        const journal = revaluationJournal({ asOf: parsed.data.asOf, positions, totals });
        const posted = await postJournal(client, journal, String(req.user.sub));
        const row = (await client.query(
          `INSERT INTO fx_revaluations(as_of,status,journal_entry_id,gain_total,loss_total,net_amount,notes,created_by)
           VALUES($1,'posted',$2,$3,$4,$5,$6,$7) RETURNING *`,
          [parsed.data.asOf, posted.id, totals.gain, totals.loss, totals.net, parsed.data.notes || null,
            String(req.user.sub)]
        )).rows[0];
        let index = 0;
        for (const position of positions) {
          const oldRate = position.foreign_balance !== 0
            ? rate6(position.base_balance / position.foreign_balance)
            : position.rate;
          await client.query(
            `INSERT INTO fx_revaluation_lines(revaluation_id,account_code,currency,foreign_balance,
               old_rate,new_rate,base_before,base_after,delta,sort_order)
             VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
            [row.id, position.account_code, position.currency, position.foreign_balance,
              oldRate, position.rate, position.base_balance, position.base_after, position.delta, index++]
          );
        }
        await audit(client, req.user.sub, 'fx_revaluation_posted', 'fx_revaluation', row.id, {
          asOf: parsed.data.asOf, journalEntryId: posted.id, gain: totals.gain, loss: totals.loss,
        });
        return { item: mapRevaluation(row), journalEntryId: posted.id, totals };
      });
      res.status(201).json(result);
    } catch (error) { fail(res, error, 'FX_REVALUATION_POST_FAILED'); }
  });

  app.post('/api/db/finance/fx/revaluations/:id/reverse', ...finance, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return res.status(400).json({ error: 'INVALID_REVALUATION_ID' });
    const parsed = z.object({ reason: z.string().trim().min(3).max(300) }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'REVERSAL_REASON_REQUIRED' });
    try {
      const result = await withTransaction(async client => {
        const row = (await client.query('SELECT * FROM fx_revaluations WHERE id=$1 FOR UPDATE', [String(req.params.id)])).rows[0];
        if (!row) throw Object.assign(new Error('REVALUATION_NOT_FOUND'), { status: 404 });
        if (row.status !== 'posted') throw Object.assign(new Error('FX_REVALUATION_NOT_POSTED'), { status: 409 });
        const reversed = await reverseJournal(client, {
          entryId: row.journal_entry_id, actorId: String(req.user.sub), reason: parsed.data.reason,
        });
        const updated = (await client.query(
          `UPDATE fx_revaluations SET status='reversed',reversal_entry_id=$2,reversed_by=$3,reversed_at=now()
           WHERE id=$1 RETURNING *`,
          [row.id, reversed.id, String(req.user.sub)]
        )).rows[0];
        await audit(client, req.user.sub, 'fx_revaluation_reversed', 'fx_revaluation', row.id, {
          reversalEntryId: reversed.id, reason: parsed.data.reason,
        });
        return { item: mapRevaluation(updated), reversalEntryId: reversed.id };
      });
      res.json(result);
    } catch (error) { fail(res, error, 'FX_REVERSAL_FAILED'); }
  });
}
