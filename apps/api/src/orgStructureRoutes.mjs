import { z } from 'zod';

const num = value => Number(value || 0);
const money = value => Math.round((num(value) + Number.EPSILON) * 100) / 100;
const uuid = z.string().uuid();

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

const dateRange = (from, to) => {
  const start = from || `${new Date().getFullYear()}-01-01`;
  const end = to || new Date().toISOString().slice(0, 10);
  return { from: start, to: end };
};

const mapCenter = row => ({
  ...row,
  revenue: money(row.revenue),
  expenses: money(row.expenses),
  net: money(row.revenue) - money(row.expenses),
  entry_count: num(row.entry_count),
});

export function registerOrgStructureRoutes({ app, auth, allow, query, withTransaction }) {
  const finance = [auth, allow('admin', 'accountant')];
  const adminOnly = [auth, allow('admin')];

  // -------------------------------------------------------------------------
  // Branches
  // -------------------------------------------------------------------------
  app.get('/api/db/finance/branches', ...finance, async (_req, res) => {
    try {
      const items = (await query(
        `SELECT b.*,cc.name AS cost_center_name,
           (SELECT COUNT(*)::int FROM journal_entries je WHERE je.branch_id=b.id) AS entry_count
         FROM branches b LEFT JOIN cost_centers cc ON cc.id=b.cost_center_id
         ORDER BY b.code`
      )).rows;
      res.json({ items });
    } catch (error) { fail(res, error, 'BRANCHES_QUERY_FAILED'); }
  });

  app.post('/api/db/finance/branches', ...adminOnly, async (req, res) => {
    const parsed = z.object({
      code: z.string().trim().min(1).max(20),
      name: z.string().trim().min(2).max(120),
      address: z.string().trim().max(300).optional(),
      phone: z.string().trim().max(40).optional(),
      managerName: z.string().trim().max(120).optional(),
      costCenterId: uuid.nullable().optional(),
    }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_BRANCH' });
    try {
      const item = await withTransaction(async client => {
        const created = (await client.query(
          `INSERT INTO branches(code,name,address,phone,manager_name,cost_center_id)
           VALUES($1,$2,$3,$4,$5,$6) RETURNING *`,
          [parsed.data.code, parsed.data.name, parsed.data.address || null, parsed.data.phone || null,
            parsed.data.managerName || null, parsed.data.costCenterId || null]
        )).rows[0];
        await audit(client, req.user.sub, 'branch_created', 'branch', created.id, { code: created.code });
        return created;
      });
      res.status(201).json({ item });
    } catch (error) { fail(res, error, 'BRANCH_CREATE_FAILED'); }
  });

  app.put('/api/db/finance/branches/:id', ...adminOnly, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return res.status(400).json({ error: 'INVALID_BRANCH_ID' });
    const parsed = z.object({
      name: z.string().trim().min(2).max(120).optional(),
      address: z.string().trim().max(300).nullable().optional(),
      phone: z.string().trim().max(40).nullable().optional(),
      managerName: z.string().trim().max(120).nullable().optional(),
      costCenterId: uuid.nullable().optional(),
      active: z.boolean().optional(),
    }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_BRANCH_UPDATE' });
    try {
      const item = await withTransaction(async client => {
        const current = (await client.query('SELECT * FROM branches WHERE id=$1 FOR UPDATE', [String(req.params.id)])).rows[0];
        if (!current) throw Object.assign(new Error('BRANCH_NOT_FOUND'), { status: 404 });
        const updated = (await client.query(
          `UPDATE branches SET name=COALESCE($2,name),address=$3,phone=$4,manager_name=$5,
             cost_center_id=$6,active=COALESCE($7,active) WHERE id=$1 RETURNING *`,
          [current.id, parsed.data.name ?? null, parsed.data.address ?? current.address,
            parsed.data.phone ?? current.phone, parsed.data.managerName ?? current.manager_name,
            parsed.data.costCenterId === undefined ? current.cost_center_id : parsed.data.costCenterId,
            parsed.data.active ?? null]
        )).rows[0];
        await audit(client, req.user.sub, 'branch_updated', 'branch', updated.id, {});
        return updated;
      });
      res.json({ item });
    } catch (error) { fail(res, error, 'BRANCH_UPDATE_FAILED'); }
  });

  // -------------------------------------------------------------------------
  // Profit centers
  // -------------------------------------------------------------------------
  app.get('/api/db/finance/profit-centers', ...finance, async (_req, res) => {
    try {
      const items = (await query(
        `SELECT pc.*,
           (SELECT COUNT(*)::int FROM journal_lines jl WHERE jl.profit_center_id=pc.id) AS usage_count
         FROM profit_centers pc ORDER BY pc.code`
      )).rows;
      res.json({ items });
    } catch (error) { fail(res, error, 'PROFIT_CENTERS_QUERY_FAILED'); }
  });

  app.post('/api/db/finance/profit-centers', ...finance, async (req, res) => {
    const parsed = z.object({
      code: z.string().trim().min(1).max(20),
      name: z.string().trim().min(2).max(120),
      parentId: uuid.nullable().optional(),
    }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_PROFIT_CENTER' });
    try {
      const item = await withTransaction(async client => {
        const created = (await client.query(
          'INSERT INTO profit_centers(code,name,parent_id) VALUES($1,$2,$3) RETURNING *',
          [parsed.data.code, parsed.data.name, parsed.data.parentId || null]
        )).rows[0];
        await audit(client, req.user.sub, 'profit_center_created', 'profit_center', created.id, { code: created.code });
        return created;
      });
      res.status(201).json({ item });
    } catch (error) { fail(res, error, 'PROFIT_CENTER_CREATE_FAILED'); }
  });

  app.put('/api/db/finance/profit-centers/:id', ...finance, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return res.status(400).json({ error: 'INVALID_PROFIT_CENTER_ID' });
    const parsed = z.object({
      name: z.string().trim().min(2).max(120).optional(),
      parentId: uuid.nullable().optional(),
      active: z.boolean().optional(),
    }).strict().safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'INVALID_PROFIT_CENTER_UPDATE' });
    try {
      const item = await withTransaction(async client => {
        const current = (await client.query('SELECT * FROM profit_centers WHERE id=$1 FOR UPDATE', [String(req.params.id)])).rows[0];
        if (!current) throw Object.assign(new Error('PROFIT_CENTER_NOT_FOUND'), { status: 404 });
        const updated = (await client.query(
          `UPDATE profit_centers SET name=COALESCE($2,name),
             parent_id=$3,active=COALESCE($4,active) WHERE id=$1 RETURNING *`,
          [current.id, parsed.data.name ?? null,
            parsed.data.parentId === undefined ? current.parent_id : parsed.data.parentId,
            parsed.data.active ?? null]
        )).rows[0];
        await audit(client, req.user.sub, 'profit_center_updated', 'profit_center', updated.id, {});
        return updated;
      });
      res.json({ item });
    } catch (error) { fail(res, error, 'PROFIT_CENTER_UPDATE_FAILED'); }
  });

  // -------------------------------------------------------------------------
  // Analytical reports: branch and profit-center contribution
  // -------------------------------------------------------------------------
  app.get('/api/db/finance/reports/branches', ...finance, async (req, res) => {
    const { from, to } = dateRange(String(req.query.from || ''), String(req.query.to || ''));
    try {
      const rows = (await query(
        `SELECT COALESCE(b.id::text,'unassigned') AS key,
           COALESCE(b.code,'—') AS code, COALESCE(b.name,'غير مخصص') AS name,
           COUNT(DISTINCT je.id)::int AS entry_count,
           COALESCE(SUM(CASE WHEN ca.account_type='revenue' THEN jl.credit-jl.debit ELSE 0 END),0)::float8 AS revenue,
           COALESCE(SUM(CASE WHEN ca.account_type='expense' THEN jl.debit-jl.credit ELSE 0 END),0)::float8 AS expenses
         FROM journal_entries je
         JOIN journal_lines jl ON jl.entry_id=je.id
         JOIN chart_accounts ca ON ca.code=jl.account_code
         LEFT JOIN branches b ON b.id=COALESCE(jl.branch_id,je.branch_id)
         WHERE je.status IN ('posted','reversed')
           AND je.entry_date >= $1::date AND je.entry_date < ($2::date + interval '1 day')
         GROUP BY b.id,b.code,b.name
         ORDER BY name`,
        [from, to]
      )).rows.map(mapCenter);
      res.json({
        from, to, rows,
        totals: {
          revenue: money(rows.reduce((s, r) => s + r.revenue, 0)),
          expenses: money(rows.reduce((s, r) => s + r.expenses, 0)),
          net: money(rows.reduce((s, r) => s + r.net, 0)),
        },
      });
    } catch (error) { fail(res, error, 'BRANCH_REPORT_FAILED'); }
  });

  app.get('/api/db/finance/reports/profit-centers', ...finance, async (req, res) => {
    const { from, to } = dateRange(String(req.query.from || ''), String(req.query.to || ''));
    try {
      const rows = (await query(
        `SELECT COALESCE(pc.id::text,'unassigned') AS key,
           COALESCE(pc.code,'—') AS code, COALESCE(pc.name,'غير مخصص') AS name,
           COUNT(DISTINCT je.id)::int AS entry_count,
           COALESCE(SUM(CASE WHEN ca.account_type='revenue' THEN jl.credit-jl.debit ELSE 0 END),0)::float8 AS revenue,
           COALESCE(SUM(CASE WHEN ca.account_type='expense' THEN jl.debit-jl.credit ELSE 0 END),0)::float8 AS expenses
         FROM journal_entries je
         JOIN journal_lines jl ON jl.entry_id=je.id
         JOIN chart_accounts ca ON ca.code=jl.account_code
         LEFT JOIN profit_centers pc ON pc.id=jl.profit_center_id
         WHERE je.status IN ('posted','reversed')
           AND je.entry_date >= $1::date AND je.entry_date < ($2::date + interval '1 day')
         GROUP BY pc.id,pc.code,pc.name
         ORDER BY name`,
        [from, to]
      )).rows.map(mapCenter);
      res.json({
        from, to, rows,
        totals: {
          revenue: money(rows.reduce((s, r) => s + r.revenue, 0)),
          expenses: money(rows.reduce((s, r) => s + r.expenses, 0)),
          net: money(rows.reduce((s, r) => s + r.net, 0)),
        },
      });
    } catch (error) { fail(res, error, 'PROFIT_CENTER_REPORT_FAILED'); }
  });

  app.get('/api/db/finance/reports/cost-centers', ...finance, async (req, res) => {
    const { from, to } = dateRange(String(req.query.from || ''), String(req.query.to || ''));
    try {
      const rows = (await query(
        `SELECT COALESCE(cc.id::text,'unassigned') AS key,
           COALESCE(cc.code,'—') AS code, COALESCE(cc.name,'غير مخصص') AS name,
           COUNT(DISTINCT je.id)::int AS entry_count,
           COALESCE(SUM(CASE WHEN ca.account_type='revenue' THEN jl.credit-jl.debit ELSE 0 END),0)::float8 AS revenue,
           COALESCE(SUM(CASE WHEN ca.account_type='expense' THEN jl.debit-jl.credit ELSE 0 END),0)::float8 AS expenses
         FROM journal_entries je
         JOIN journal_lines jl ON jl.entry_id=je.id
         JOIN chart_accounts ca ON ca.code=jl.account_code
         LEFT JOIN cost_centers cc ON cc.id=jl.cost_center_id
         WHERE je.status IN ('posted','reversed')
           AND je.entry_date >= $1::date AND je.entry_date < ($2::date + interval '1 day')
         GROUP BY cc.id,cc.code,cc.name
         ORDER BY name`,
        [from, to]
      )).rows.map(mapCenter);
      res.json({
        from, to, rows,
        totals: {
          revenue: money(rows.reduce((s, r) => s + r.revenue, 0)),
          expenses: money(rows.reduce((s, r) => s + r.expenses, 0)),
          net: money(rows.reduce((s, r) => s + r.net, 0)),
        },
      });
    } catch (error) { fail(res, error, 'COST_CENTER_REPORT_FAILED'); }
  });
}
