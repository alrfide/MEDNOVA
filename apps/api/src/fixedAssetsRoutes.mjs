import { z } from 'zod';
import { postJournal } from './db/financialAdapter.js';
import { buildJournal, assetAcquisitionJournal, assetDisposalJournal, depreciationJournal } from './services/financialPosting.mjs';
import { sendCsv } from './services/csvExport.mjs';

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
const fail = (res, error, fallback) => {
  const message = typeof error === 'string' ? error : error?.message || fallback;
  res.status(typeof error === 'string' ? 400 : httpStatus(error)).json({ error: message });
};
const audit = (client, actorId, action, entityType, entityId, metadata = {}) =>
  client.query(
    'INSERT INTO audit_events(actor_id,action,entity_type,entity_id,metadata) VALUES($1,$2,$3,$4,$5::jsonb)',
    [actorId, action, entityType, entityId, JSON.stringify(metadata)]
  );

const mapAsset = row => ({
  ...row,
  cost: money(row.cost),
  salvage_value: money(row.salvage_value),
  accumulated_depreciation: money(row.accumulated_depreciation),
  net_book_value: money(num(row.cost) - num(row.accumulated_depreciation)),
  monthly_depreciation: money(Math.max(0, (num(row.cost) - num(row.salvage_value)) / Math.max(1, num(row.useful_life_months)))),
});

const mapRun = row => ({ ...row, total: money(row.total) });

const monthEnd = (year, month) => {
  const date = new Date(Date.UTC(year, month, 0));
  return date.toISOString().slice(0, 10);
};

// Straight-line depreciation for one asset in one month, capped at the
// remaining depreciable amount so an asset never goes below its salvage value.
const monthlyAmount = asset => {
  const depreciable = money(num(asset.cost) - num(asset.salvage_value));
  const remaining = money(depreciable - num(asset.accumulated_depreciation));
  if (remaining <= 0) return 0;
  const base = money(depreciable / Math.max(1, num(asset.useful_life_months)));
  return money(Math.min(base, remaining));
};

export function registerFixedAssetRoutes({ app, auth, allow, query, withTransaction }) {
  const finance = [auth, allow('admin', 'accountant')];

  // -------------------------------------------------------------------------
  // Categories
  // -------------------------------------------------------------------------
  app.get('/api/db/finance/asset-categories', ...finance, async (_req, res) => {
    try {
      const items = (await query(
        `SELECT c.*, COUNT(a.id)::int AS asset_count
         FROM fixed_asset_categories c
         LEFT JOIN fixed_assets a ON a.category_id=c.id
         GROUP BY c.id ORDER BY c.code`
      )).rows.map(row => ({ ...row, salvage_rate: num(row.salvage_rate) }));
      res.json({ items });
    } catch (error) { fail(res, error, 'ASSET_CATEGORIES_QUERY_FAILED'); }
  });

  app.post('/api/db/finance/asset-categories', ...finance, async (req, res) => {
    const parsed = z.object({
      code: z.string().trim().min(1).max(20),
      name: z.string().trim().min(2).max(120),
      usefulLifeMonths: z.number().int().min(1).max(600).optional(),
      salvageRate: z.number().min(0).max(1).optional(),
      assetAccountCode: z.string().regex(/^\d{2,10}$/).optional(),
      accumulatedAccountCode: z.string().regex(/^\d{2,10}$/).optional(),
      expenseAccountCode: z.string().regex(/^\d{2,10}$/).optional(),
    }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_ASSET_CATEGORY' });
    try {
      const item = (await query(
        `INSERT INTO fixed_asset_categories(code,name,useful_life_months,salvage_rate,asset_account_code,accumulated_account_code,expense_account_code)
         VALUES($1,$2,$3,$4,COALESCE($5,'1300'),COALESCE($6,'1250'),COALESCE($7,'5300')) RETURNING *`,
        [parsed.data.code, parsed.data.name, parsed.data.usefulLifeMonths || 60, parsed.data.salvageRate ?? 0,
          parsed.data.assetAccountCode || null, parsed.data.accumulatedAccountCode || null, parsed.data.expenseAccountCode || null]
      )).rows[0];
      await query('INSERT INTO audit_events(actor_id,action,entity_type,entity_id,metadata) VALUES($1,$2,$3,$4,$5)',
        [req.user.sub, 'asset_category_created', 'fixed_asset_category', item.id, { code: item.code }]);
      res.status(201).json({ item });
    } catch (error) { fail(res, error, 'ASSET_CATEGORY_CREATE_FAILED'); }
  });

  // -------------------------------------------------------------------------
  // Assets
  // -------------------------------------------------------------------------
  app.get('/api/db/finance/fixed-assets', ...finance, async (req, res) => {
    try {
      const values = [];
      const where = [];
      if (req.query.status && ['active', 'disposed'].includes(String(req.query.status))) {
        values.push(String(req.query.status));
        where.push(`a.status=$${values.length}`);
      }
      const items = (await query(
        `SELECT a.*,c.code AS category_code,c.name AS category_name,c.asset_account_code,c.accumulated_account_code,c.expense_account_code
         FROM fixed_assets a JOIN fixed_asset_categories c ON c.id=a.category_id
         ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
         ORDER BY a.acquisition_date DESC,a.code`, values
      )).rows.map(mapAsset);
      res.json({ items });
    } catch (error) { fail(res, error, 'ASSETS_QUERY_FAILED'); }
  });

  app.get('/api/db/finance/fixed-assets/export.csv', ...finance, async (req, res) => {
    try {
      const values = [];
      const where = [];
      if (req.query.status && ['active', 'disposed'].includes(String(req.query.status))) {
        values.push(String(req.query.status));
        where.push(`a.status=$${values.length}`);
      }
      const rows = (await query(
        `SELECT a.code,a.name,c.name AS category_name,a.acquisition_date,
           a.cost::float8 AS cost,a.accumulated_depreciation::float8 AS accumulated,
           (a.cost-a.accumulated_depreciation)::float8 AS net_book_value,
           a.useful_life_months,a.status,COALESCE(cc.name,'') AS cost_center_name
         FROM fixed_assets a
         JOIN fixed_asset_categories c ON c.id=a.category_id
         LEFT JOIN cost_centers cc ON cc.id=a.cost_center_id
         ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
         ORDER BY a.code`, values
      )).rows.map(row => ({
        ...row,
        acquisition_date: row.acquisition_date instanceof Date
          ? row.acquisition_date.toISOString().slice(0, 10)
          : String(row.acquisition_date || '').slice(0, 10),
        cost: money(row.cost),
        accumulated: money(row.accumulated),
        net_book_value: money(row.net_book_value),
        status: row.status === 'active' ? 'نشط' : 'مستبعد',
      }));
      sendCsv(res, 'fixed-assets-register.csv', [
        { key: 'code', label: 'الرمز' },
        { key: 'name', label: 'الأصل' },
        { key: 'category_name', label: 'الفئة' },
        { key: 'acquisition_date', label: 'تاريخ الاقتناء' },
        { key: 'cost', label: 'التكلفة' },
        { key: 'accumulated', label: 'مجمع الإهلاك' },
        { key: 'net_book_value', label: 'القيمة الدفترية' },
        { key: 'useful_life_months', label: 'العمر (شهور)' },
        { key: 'status', label: 'الحالة' },
        { key: 'cost_center_name', label: 'مركز التكلفة' },
      ], rows);
    } catch (error) { fail(res, error, 'ASSET_EXPORT_FAILED'); }
  });

  app.get('/api/db/finance/fixed-assets/:id', ...finance, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return res.status(400).json({ error: 'INVALID_ASSET_ID' });
    try {
      const asset = (await query(
        `SELECT a.*,c.code AS category_code,c.name AS category_name,c.asset_account_code,c.accumulated_account_code,c.expense_account_code
         FROM fixed_assets a JOIN fixed_asset_categories c ON c.id=a.category_id WHERE a.id=$1`, [String(req.params.id)]
      )).rows[0];
      if (!asset) return res.status(404).json({ error: 'ASSET_NOT_FOUND' });
      const history = (await query(
        `SELECT l.*,r.fiscal_year,r.period_month,r.status AS run_status,r.run_date
         FROM depreciation_lines l JOIN depreciation_runs r ON r.id=l.run_id
         WHERE l.asset_id=$1 ORDER BY r.fiscal_year,r.period_month`, [asset.id]
      )).rows.map(row => ({ ...row, amount: money(row.amount), accumulated_after: money(row.accumulated_after) }));
      const disposal = (await query('SELECT * FROM asset_disposals WHERE asset_id=$1', [asset.id])).rows[0] || null;
      const transfers = (await query(
        `SELECT t.*,cf.name AS from_center_name,ct.name AS to_center_name
         FROM asset_transfers t
         LEFT JOIN cost_centers cf ON cf.id=t.from_cost_center_id
         LEFT JOIN cost_centers ct ON ct.id=t.to_cost_center_id
         WHERE t.asset_id=$1 ORDER BY t.transfer_date DESC,t.created_at DESC`, [asset.id]
      )).rows;
      const maintenance = (await query(
        `SELECT * FROM asset_maintenance WHERE asset_id=$1 ORDER BY maintenance_date DESC,created_at DESC`, [asset.id]
      )).rows.map(row => ({ ...row, cost: money(row.cost) }));
      res.json({ item: mapAsset(asset), history, disposal, transfers, maintenance });
    } catch (error) { fail(res, error, 'ASSET_QUERY_FAILED'); }
  });

  app.post('/api/db/finance/fixed-assets', ...finance, async (req, res) => {
    const parsed = z.object({
      code: z.string().trim().min(1).max(30),
      name: z.string().trim().min(2).max(160),
      categoryId: uuid,
      acquisitionDate: isoDate,
      cost: z.number().positive(),
      salvageValue: z.number().min(0).optional(),
      usefulLifeMonths: z.number().int().min(1).max(600).optional(),
      costCenterId: uuid.nullable().optional(),
      paymentAccountCode: z.string().regex(/^\d{2,10}$/).optional(),
      notes: z.string().trim().max(500).optional(),
    }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_ASSET' });
    try {
      const result = await withTransaction(async client => {
        const category = (await client.query('SELECT * FROM fixed_asset_categories WHERE id=$1 AND active=true', [parsed.data.categoryId])).rows[0];
        if (!category) throw Object.assign(new Error('ASSET_CATEGORY_NOT_FOUND'), { status: 400 });
        const cost = money(parsed.data.cost);
        const salvage = parsed.data.salvageValue !== undefined
          ? money(parsed.data.salvageValue)
          : money(cost * num(category.salvage_rate));
        if (salvage > cost) throw Object.assign(new Error('ASSET_SALVAGE_INVALID'), { status: 400 });
        const life = parsed.data.usefulLifeMonths || category.useful_life_months;
        const asset = (await client.query(
          `INSERT INTO fixed_assets(code,name,category_id,acquisition_date,cost,salvage_value,useful_life_months,cost_center_id,notes,created_by)
           VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
          [parsed.data.code, parsed.data.name, category.id, parsed.data.acquisitionDate, cost, salvage, life,
            parsed.data.costCenterId || null, parsed.data.notes || null, req.user.sub]
        )).rows[0];
        const journal = assetAcquisitionJournal({
          assetId: asset.id, code: asset.code, cost,
          assetAccountCode: category.asset_account_code,
          paymentAccountCode: parsed.data.paymentAccountCode || '1010',
          date: parsed.data.acquisitionDate,
        });
        const posted = await postJournal(client, journal, String(req.user.sub));
        await audit(client, req.user.sub, 'fixed_asset_created', 'fixed_asset', asset.id, {
          code: asset.code, cost, journalEntryId: posted.id,
        });
        return mapAsset({ ...asset, asset_account_code: category.asset_account_code, accumulated_account_code: category.accumulated_account_code, expense_account_code: category.expense_account_code });
      });
      res.status(201).json({ item: result });
    } catch (error) { fail(res, error, 'ASSET_CREATE_FAILED'); }
  });

  app.post('/api/db/finance/fixed-assets/:id/dispose', ...finance, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return res.status(400).json({ error: 'INVALID_ASSET_ID' });
    const parsed = z.object({
      disposalDate: isoDate,
      proceeds: z.number().min(0).default(0),
      paymentAccountCode: z.string().regex(/^\d{2,10}$/).optional(),
      notes: z.string().trim().max(500).optional(),
    }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_DISPOSAL' });
    try {
      const result = await withTransaction(async client => {
        const asset = (await client.query(
          `SELECT a.*,c.asset_account_code,c.accumulated_account_code
           FROM fixed_assets a JOIN fixed_asset_categories c ON c.id=a.category_id
           WHERE a.id=$1 FOR UPDATE`, [String(req.params.id)]
        )).rows[0];
        if (!asset) throw Object.assign(new Error('ASSET_NOT_FOUND'), { status: 404 });
        if (asset.status !== 'active') throw Object.assign(new Error('ASSET_ALREADY_DISPOSED'), { status: 409 });
        const proceeds = money(parsed.data.proceeds);
        const netBookValue = money(num(asset.cost) - num(asset.accumulated_depreciation));
        const disposal = (await client.query(
          `INSERT INTO asset_disposals(asset_id,disposal_date,proceeds,net_book_value,gain_loss,notes,created_by)
           VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
          [asset.id, parsed.data.disposalDate, proceeds, netBookValue, money(proceeds - netBookValue), parsed.data.notes || null, req.user.sub]
        )).rows[0];
        const journal = assetDisposalJournal({
          disposalId: disposal.id, code: asset.code, cost: num(asset.cost),
          accumulated: num(asset.accumulated_depreciation), proceeds,
          assetAccountCode: asset.asset_account_code,
          accumulatedAccountCode: asset.accumulated_account_code,
          paymentAccountCode: parsed.data.paymentAccountCode || '1010',
          date: parsed.data.disposalDate,
        });
        const posted = await postJournal(client, journal, String(req.user.sub));
        await client.query("UPDATE fixed_assets SET status='disposed',updated_at=now() WHERE id=$1", [asset.id]);
        await client.query('UPDATE asset_disposals SET journal_entry_id=$2 WHERE id=$1', [disposal.id, posted.id]);
        await audit(client, req.user.sub, 'fixed_asset_disposed', 'fixed_asset', asset.id, {
          disposalId: disposal.id, proceeds, netBookValue, journalEntryId: posted.id,
        });
        return { ...disposal, proceeds: money(disposal.proceeds), net_book_value: money(disposal.net_book_value), gain_loss: money(disposal.gain_loss), journal_entry_id: posted.id };
      });
      res.status(201).json({ item: result });
    } catch (error) { fail(res, error, 'ASSET_DISPOSAL_FAILED'); }
  });

  app.post('/api/db/finance/fixed-assets/:id/transfer', ...finance, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return res.status(400).json({ error: 'INVALID_ASSET_ID' });
    const parsed = z.object({
      toCostCenterId: uuid,
      transferDate: isoDate,
      notes: z.string().trim().max(500).optional(),
    }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_ASSET_TRANSFER' });
    try {
      const result = await withTransaction(async client => {
        const asset = (await client.query('SELECT * FROM fixed_assets WHERE id=$1 FOR UPDATE', [String(req.params.id)])).rows[0];
        if (!asset) throw Object.assign(new Error('ASSET_NOT_FOUND'), { status: 404 });
        if (asset.status !== 'active') throw Object.assign(new Error('ASSET_NOT_ACTIVE'), { status: 409 });
        if (asset.cost_center_id === parsed.data.toCostCenterId) {
          throw Object.assign(new Error('ASSET_SAME_COST_CENTER'), { status: 400 });
        }
        const center = (await client.query('SELECT * FROM cost_centers WHERE id=$1 AND active=true',
          [parsed.data.toCostCenterId])).rows[0];
        if (!center) throw Object.assign(new Error('COST_CENTER_UNKNOWN'), { status: 400 });
        const transfer = (await client.query(
          `INSERT INTO asset_transfers(asset_id,from_cost_center_id,to_cost_center_id,transfer_date,notes,created_by)
           VALUES($1,$2,$3,$4,$5,$6) RETURNING *`,
          [asset.id, asset.cost_center_id, center.id, parsed.data.transferDate, parsed.data.notes || null, String(req.user.sub)]
        )).rows[0];
        await client.query('UPDATE fixed_assets SET cost_center_id=$2,updated_at=now() WHERE id=$1', [asset.id, center.id]);
        await audit(client, req.user.sub, 'fixed_asset_transferred', 'fixed_asset', asset.id, {
          transferId: transfer.id, fromCostCenterId: asset.cost_center_id, toCostCenterId: center.id,
        });
        return { ...transfer, to_center_name: center.name };
      });
      res.status(201).json({ item: result });
    } catch (error) { fail(res, error, 'ASSET_TRANSFER_FAILED'); }
  });

  app.post('/api/db/finance/fixed-assets/:id/maintenance', ...finance, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return res.status(400).json({ error: 'INVALID_ASSET_ID' });
    const parsed = z.object({
      maintenanceDate: isoDate,
      description: z.string().trim().min(2).max(300),
      cost: z.number().positive(),
      expenseAccountCode: z.string().regex(/^\d{2,10}$/).default('5100'),
      paymentAccountCode: z.string().regex(/^\d{2,10}$/).default('1010'),
    }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_ASSET_MAINTENANCE' });
    try {
      const result = await withTransaction(async client => {
        const asset = (await client.query('SELECT * FROM fixed_assets WHERE id=$1 FOR UPDATE', [String(req.params.id)])).rows[0];
        if (!asset) throw Object.assign(new Error('ASSET_NOT_FOUND'), { status: 404 });
        const cost = money(parsed.data.cost);
        const item = (await client.query(
          `INSERT INTO asset_maintenance(asset_id,maintenance_date,description,cost,expense_account_code,payment_account_code,created_by)
           VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
          [asset.id, parsed.data.maintenanceDate, parsed.data.description, cost,
            parsed.data.expenseAccountCode, parsed.data.paymentAccountCode, String(req.user.sub)]
        )).rows[0];
        const journal = buildJournal({
          sourceType: 'asset_maintenance', sourceId: item.id, date: parsed.data.maintenanceDate,
          description: `صيانة أصل ${asset.code} — ${parsed.data.description}`,
          voucherType: 'auto',
          lines: [
            { accountCode: parsed.data.expenseAccountCode, debit: cost, memo: 'مصروف صيانة' },
            { accountCode: parsed.data.paymentAccountCode, credit: cost, memo: 'سداد صيانة' },
          ],
        });
        const posted = await postJournal(client, journal, String(req.user.sub));
        const saved = (await client.query(
          'UPDATE asset_maintenance SET journal_entry_id=$2 WHERE id=$1 RETURNING *', [item.id, posted.id]
        )).rows[0];
        await audit(client, req.user.sub, 'fixed_asset_maintenance', 'fixed_asset', asset.id, {
          maintenanceId: item.id, cost, journalEntryId: posted.id,
        });
        return { ...saved, cost: money(saved.cost) };
      });
      res.status(201).json({ item: result });
    } catch (error) { fail(res, error, 'ASSET_MAINTENANCE_FAILED'); }
  });

  // -------------------------------------------------------------------------
  // Depreciation
  // -------------------------------------------------------------------------
  const buildPreview = async (client, year, month) => {
    const assets = (await client.query(
      `SELECT a.*,c.asset_account_code,c.accumulated_account_code,c.expense_account_code
       FROM fixed_assets a JOIN fixed_asset_categories c ON c.id=a.category_id
       WHERE a.status='active' AND a.acquisition_date <= $1::date
       ORDER BY a.code`, [monthEnd(year, month)]
    )).rows;
    return assets.map(asset => {
      const amount = monthlyAmount(asset);
      return {
        asset_id: asset.id, code: asset.code, name: asset.name,
        cost: money(asset.cost), accumulated: money(asset.accumulated_depreciation),
        amount,
        accumulated_after: money(num(asset.accumulated_depreciation) + amount),
        expense_account_code: asset.expense_account_code,
        accumulated_account_code: asset.accumulated_account_code,
      };
    }).filter(line => line.amount > 0);
  };

  app.get('/api/db/finance/depreciation/preview', ...finance, async (req, res) => {
    const year = Number(req.query.year || new Date().getFullYear());
    const month = Number(req.query.month || new Date().getMonth() + 1);
    if (!Number.isInteger(year) || year < 2000 || year > 2100 || !Number.isInteger(month) || month < 1 || month > 12) {
      return res.status(400).json({ error: 'INVALID_DEPRECIATION_PERIOD' });
    }
    try {
      const items = await buildPreview({ query }, year, month);
      res.json({ year, month, run_date: monthEnd(year, month), items, total: money(items.reduce((sum, line) => sum + line.amount, 0)) });
    } catch (error) { fail(res, error, 'DEPRECIATION_PREVIEW_FAILED'); }
  });

  app.get('/api/db/finance/depreciation/runs', ...finance, async (_req, res) => {
    try {
      const items = (await query(
        `SELECT r.*,COUNT(l.id)::int AS line_count
         FROM depreciation_runs r LEFT JOIN depreciation_lines l ON l.run_id=r.id
         GROUP BY r.id ORDER BY r.fiscal_year DESC,r.period_month DESC LIMIT 120`
      )).rows.map(mapRun);
      res.json({ items });
    } catch (error) { fail(res, error, 'DEPRECIATION_RUNS_QUERY_FAILED'); }
  });

  app.post('/api/db/finance/depreciation/runs', ...finance, async (req, res) => {
    const parsed = z.object({
      year: z.number().int().min(2000).max(2100),
      month: z.number().int().min(1).max(12),
      status: z.enum(['draft', 'posted']).optional(),
    }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_DEPRECIATION_RUN' });
    try {
      const result = await withTransaction(async client => {
        const existing = (await client.query('SELECT id FROM depreciation_runs WHERE fiscal_year=$1 AND period_month=$2', [parsed.data.year, parsed.data.month])).rows[0];
        if (existing) throw Object.assign(new Error('DEPRECIATION_RUN_EXISTS'), { status: 409 });
        const items = await buildPreview(client, parsed.data.year, parsed.data.month);
        if (items.length === 0) throw Object.assign(new Error('NO_DEPRECIATION_DUE'), { status: 409 });
        const runDate = monthEnd(parsed.data.year, parsed.data.month);
        const total = money(items.reduce((sum, line) => sum + line.amount, 0));
        const run = (await client.query(
          `INSERT INTO depreciation_runs(fiscal_year,period_month,run_date,total,created_by)
           VALUES($1,$2,$3,$4,$5) RETURNING *`,
          [parsed.data.year, parsed.data.month, runDate, total, req.user.sub]
        )).rows[0];
        for (const line of items) {
          await client.query(
            'INSERT INTO depreciation_lines(run_id,asset_id,amount,accumulated_after) VALUES($1,$2,$3,$4)',
            [run.id, line.asset_id, line.amount, line.accumulated_after]
          );
        }
        if (parsed.data.status === 'posted') {
          const posted = await postJournal(client, depreciationJournal({
            runId: run.id, year: parsed.data.year, month: parsed.data.month, total, date: runDate,
          }), String(req.user.sub));
          for (const line of items) {
            await client.query(
              'UPDATE fixed_assets SET accumulated_depreciation=$2,updated_at=now() WHERE id=$1',
              [line.asset_id, line.accumulated_after]
            );
          }
          await client.query(
            "UPDATE depreciation_runs SET status='posted',journal_entry_id=$2,posted_by=$3,posted_at=now() WHERE id=$1",
            [run.id, posted.id, req.user.sub]
          );
          run.status = 'posted';
          run.journal_entry_id = posted.id;
        }
        await audit(client, req.user.sub, 'depreciation_run_created', 'depreciation_run', run.id, {
          year: parsed.data.year, month: parsed.data.month, total, status: run.status,
        });
        return mapRun({ ...run, line_count: items.length });
      });
      res.status(201).json({ item: result });
    } catch (error) { fail(res, error, 'DEPRECIATION_RUN_FAILED'); }
  });

  app.post('/api/db/finance/depreciation/runs/:id/post', ...finance, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return res.status(400).json({ error: 'INVALID_RUN_ID' });
    try {
      const result = await withTransaction(async client => {
        const run = (await client.query('SELECT * FROM depreciation_runs WHERE id=$1 FOR UPDATE', [String(req.params.id)])).rows[0];
        if (!run) throw Object.assign(new Error('DEPRECIATION_RUN_NOT_FOUND'), { status: 404 });
        if (run.status !== 'draft') throw Object.assign(new Error('DEPRECIATION_RUN_ALREADY_POSTED'), { status: 409 });
        const lines = (await client.query('SELECT * FROM depreciation_lines WHERE run_id=$1', [run.id])).rows;
        if (lines.length === 0) throw Object.assign(new Error('NO_DEPRECIATION_DUE'), { status: 409 });
        const posted = await postJournal(client, depreciationJournal({
          runId: run.id, year: run.fiscal_year, month: run.period_month, total: num(run.total), date: run.run_date,
        }), String(req.user.sub));
        for (const line of lines) {
          await client.query(
            'UPDATE fixed_assets SET accumulated_depreciation=$2,updated_at=now() WHERE id=$1',
            [line.asset_id, line.accumulated_after]
          );
        }
        const updated = (await client.query(
          "UPDATE depreciation_runs SET status='posted',journal_entry_id=$2,posted_by=$3,posted_at=now() WHERE id=$1 RETURNING *",
          [run.id, posted.id, req.user.sub]
        )).rows[0];
        await audit(client, req.user.sub, 'depreciation_run_posted', 'depreciation_run', run.id, {
          total: money(run.total), journalEntryId: posted.id,
        });
        return mapRun(updated);
      });
      res.json({ item: result });
    } catch (error) { fail(res, error, 'DEPRECIATION_POST_FAILED'); }
  });
}
