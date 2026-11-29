// Phase 2B support centre. Cases are linked to store_orders and deliberately
// separate from the existing returns engine: no stock, FEFO, compliance or
// accounting state is changed here. Guests act with the order tracking token;
// signed-in buyers use their order ownership; staff decisions are audited.
import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import { observeBusiness } from './observability.mjs';

const bad = (code, status = 400) => Object.assign(new Error(code), { code, status });
const fail = (res, status, error) => res.status(status).json({ error });
const text = (value, fallback = '') => (value === null || value === undefined || value === '' ? fallback : String(value));
const ipOf = (req) => text(req.ip || req.headers?.['x-forwarded-for'] || 'local').slice(0, 80);
const ZERO_UUID = '00000000-0000-0000-0000-000000000000';

export function registerSupportRoutes({ app, query, auth, allow, optionalAuth, withTransaction }) {
  const guarded = (handler) => async (req, res, next) => {
    try { await handler(req, res, next); }
    catch (e) {
      if (!res.headersSent) return fail(res, Number(e?.status) || 500, e?.code || e?.message || 'SUPPORT_FAILED');
    }
  };

  const attempts = new Map();
  const limited = (key, max = 30) => {
    const now = Date.now();
    const entry = attempts.get(key);
    if (!entry || entry.until < now) { attempts.set(key, { count: 1, until: now + 10 * 60_000 }); return false; }
    entry.count += 1;
    if (attempts.size > 5000) for (const [k, v] of attempts) if (v.until < now) attempts.delete(k);
    return entry.count > max;
  };

  const orderByNo = async (orderNo) => (await query(
    'SELECT * FROM store_orders WHERE upper(order_no)=upper($1)', [text(orderNo).trim().slice(0, 60)]
  )).rows[0] || null;

  const caseByNo = async (caseNo, scope = null) => (await query(`SELECT c.*,o.order_no,o.tracking_token,o.status AS order_status
    FROM store_support_cases c JOIN store_orders o ON o.id=c.order_id
    WHERE upper(c.case_no)=upper($1) AND ($2::uuid IS NULL OR c.organization_id=$2::uuid)`,
  [text(caseNo).trim().slice(0, 60), scope])).rows[0] || null;

  const canAccess = (req, order, token) => {
    if (!order) return false;
    if (token && token === order.tracking_token) return true;
    return Boolean(req.user && order.buyer_user_id && String(req.user.sub) === String(order.buyer_user_id));
  };

  const staffScope = async (req) => {
    if (req.user.role === 'admin') return null;
    const row = (await query('SELECT organization_id FROM user_organizations WHERE user_id=$1 ORDER BY organization_id LIMIT 1', [req.user.sub])).rows[0];
    return row?.organization_id || ZERO_UUID;
  };

  const messagesFor = async (caseIds) => {
    if (!caseIds.length) return new Map();
    const rows = (await query(`SELECT * FROM store_support_messages WHERE case_id=ANY($1::uuid[]) ORDER BY created_at,id`, [caseIds])).rows;
    const grouped = new Map();
    for (const row of rows) {
      const list = grouped.get(String(row.case_id)) || [];
      list.push({
        id: row.id,
        authorRole: row.author_role,
        body: row.body,
        createdAt: row.created_at,
      });
      grouped.set(String(row.case_id), list);
    }
    return grouped;
  };

  const publicCase = (row, messages = []) => ({
    caseNo: row.case_no,
    orderNo: row.order_no,
    orderStatus: row.order_status || null,
    kind: row.kind,
    status: row.status,
    decision: row.decision || null,
    reason: row.reason,
    resolutionNote: row.resolution_note || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    messages,
  });

  const createSchema = z.object({
    kind: z.enum(['return', 'exchange', 'refund']),
    reason: z.string().trim().min(2).max(2000),
    token: z.string().trim().max(80).optional(),
  }).strict();
  const replySchema = z.object({
    body: z.string().trim().min(1).max(2000),
    token: z.string().trim().max(80).optional(),
  }).strict();

  // -------------------------------------------------------------------------
  // Customer surface: token or signed-in buyer ownership only.
  // -------------------------------------------------------------------------
  app.post('/api/store/orders/:orderNo/support', optionalAuth, guarded(async (req, res) => {
    if (limited(`support-create:${ipOf(req)}`, 12)) return fail(res, 429, 'SUPPORT_RATE_LIMITED');
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'INVALID_SUPPORT_REQUEST');
    const token = text(parsed.data.token || req.query.token).trim();
    const order = await orderByNo(req.params.orderNo);
    if (!canAccess(req, order, token)) return fail(res, 404, 'ORDER_NOT_FOUND');

    const open = (await query(`SELECT count(*)::int AS n FROM store_support_cases
      WHERE order_id=$1 AND status NOT IN ('resolved','rejected','closed')`, [order.id])).rows[0].n;
    if (Number(open) >= 5) return fail(res, 409, 'SUPPORT_LIMIT_REACHED');

    const caseNo = `SUP-${new Date().toISOString().slice(2, 10).replace(/-/g, '')}-${randomUUID().slice(0, 5).toUpperCase()}`;
    const created = await withTransaction(async (client) => {
      const row = (await client.query(`INSERT INTO store_support_cases
        (case_no,order_id,channel_code,buyer_user_id,organization_id,customer_name,customer_phone,customer_email,kind,reason)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`, [
        caseNo, order.id, order.channel_code, order.buyer_user_id, order.organization_id,
        order.customer_name, order.customer_phone, order.customer_email, parsed.data.kind, parsed.data.reason,
      ])).rows[0];
      const message = (await client.query(`INSERT INTO store_support_messages(case_id,author_role,author_id,body)
        VALUES($1,'customer',$2,$3) RETURNING *`, [row.id, req.user?.sub || null, parsed.data.reason])).rows[0];
      await client.query(`INSERT INTO audit_events(actor_id,action,entity_type,entity_id,metadata)
        VALUES($1,'store_support_case_created','store_support_case',$2,$3)`, [
        req.user?.sub || null, row.id, {
          caseNo, orderNo: order.order_no, kind: parsed.data.kind,
          channel: order.channel_code, organizationId: order.organization_id,
        },
      ]);
      return { row, message };
    });
    const messages = [{
      id: created.message.id, authorRole: 'customer', body: created.message.body, createdAt: created.message.created_at,
    }];
    observeBusiness('supportCasesOpened');
    res.status(201).json({ case: publicCase({ ...created.row, order_no: order.order_no, order_status: order.status }, messages) });
  }));

  app.get('/api/store/orders/:orderNo/support', optionalAuth, guarded(async (req, res) => {
    const token = text(req.query.token).trim();
    const order = await orderByNo(req.params.orderNo);
    if (!canAccess(req, order, token)) return fail(res, 404, 'ORDER_NOT_FOUND');
    const cases = (await query(`SELECT c.*,o.order_no,o.status AS order_status FROM store_support_cases c
      JOIN store_orders o ON o.id=c.order_id WHERE c.order_id=$1 ORDER BY c.created_at DESC LIMIT 50`, [order.id])).rows;
    const messages = await messagesFor(cases.map((row) => row.id));
    res.json({ items: cases.map((row) => publicCase(row, messages.get(String(row.id)) || [])) });
  }));

  app.post('/api/store/support/:caseNo/reply', optionalAuth, guarded(async (req, res) => {
    if (limited(`support-reply:${ipOf(req)}`, 30)) return fail(res, 429, 'SUPPORT_RATE_LIMITED');
    const parsed = replySchema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'INVALID_SUPPORT_REPLY');
    const token = text(parsed.data.token || req.query.token).trim();
    const found = await caseByNo(req.params.caseNo);
    if (!canAccess(req, { ...found, tracking_token: found?.tracking_token }, token)) return fail(res, 404, 'SUPPORT_CASE_NOT_FOUND');
    if (found.status === 'closed') return fail(res, 409, 'SUPPORT_CASE_CLOSED');

    const updated = await withTransaction(async (client) => {
      const locked = (await client.query('SELECT * FROM store_support_cases WHERE id=$1 FOR UPDATE', [found.id])).rows[0];
      if (!locked || locked.status === 'closed') throw bad('SUPPORT_CASE_CLOSED', 409);
      const reopened = ['resolved', 'rejected', 'waiting_customer'].includes(locked.status);
      const status = reopened ? 'open' : locked.status;
      const message = (await client.query(`INSERT INTO store_support_messages(case_id,author_role,author_id,body)
        VALUES($1,'customer',$2,$3) RETURNING *`, [locked.id, req.user?.sub || null, parsed.data.body])).rows[0];
      const row = (await client.query(`UPDATE store_support_cases SET status=$2,updated_at=now() WHERE id=$1 RETURNING *`, [locked.id, status])).rows[0];
      await client.query(`INSERT INTO audit_events(actor_id,action,entity_type,entity_id,metadata)
        VALUES($1,$2,'store_support_case',$3,$4)`, [
        req.user?.sub || null, reopened ? 'store_support_case_reopened' : 'store_support_reply_added', locked.id,
        { caseNo: locked.case_no, orderNo: found.order_no, from: locked.status, to: status },
      ]);
      return { row, message };
    });
    const messages = (await messagesFor([updated.row.id])).get(String(updated.row.id)) || [];
    res.json({ case: publicCase({ ...updated.row, order_no: found.order_no, order_status: found.order_status }, messages) });
  }));

  // -------------------------------------------------------------------------
  // Staff surface: tenant-scoped for sales/accountant, global for admin.
  // -------------------------------------------------------------------------
  const staffRoles = ['admin', 'sales', 'accountant'];

  app.get('/api/admin/store-support', auth, allow(...staffRoles), guarded(async (req, res) => {
    const scope = await staffScope(req);
    const limit = Math.min(Math.max(Number(req.query.limit) || 30, 1), 100);
    const offset = Math.max(Number(req.query.offset) || 0, 0);
    const status = z.enum(['open', 'in_review', 'waiting_customer', 'resolved', 'rejected', 'closed'])
      .safeParse(req.query.status || undefined);
    const kind = z.enum(['return', 'exchange', 'refund']).safeParse(req.query.kind || undefined);
    const q = text(req.query.q).trim().slice(0, 60);
    if ((req.query.status && !status.success) || (req.query.kind && !kind.success)) return fail(res, 400, 'INVALID_SUPPORT_FILTER');
    const where = `WHERE ($1::uuid IS NULL OR c.organization_id=$1::uuid)
      AND ($2::text IS NULL OR c.status=$2)
      AND ($3::text IS NULL OR c.kind=$3)
      AND ($4::text='' OR c.case_no ILIKE '%'||$4||'%' OR o.order_no ILIKE '%'||$4||'%' OR c.customer_name ILIKE '%'||$4||'%')`;
    const params = [scope, status.success ? status.data : null, kind.success ? kind.data : null, q];
    const [rows, total] = await Promise.all([
      query(`SELECT c.*,o.order_no,o.status AS order_status,
        (SELECT count(*)::int FROM store_support_messages m WHERE m.case_id=c.id) AS message_count,
        (SELECT m.body FROM store_support_messages m WHERE m.case_id=c.id ORDER BY m.created_at DESC,m.id DESC LIMIT 1) AS last_message
        FROM store_support_cases c JOIN store_orders o ON o.id=c.order_id ${where}
        ORDER BY c.created_at DESC LIMIT $5 OFFSET $6`, [...params, limit, offset]),
      query(`SELECT count(*)::int AS n FROM store_support_cases c JOIN store_orders o ON o.id=c.order_id ${where}`, params),
    ]);
    res.json({
      items: rows.rows.map((row) => ({
        caseNo: row.case_no, orderNo: row.order_no, orderStatus: row.order_status,
        kind: row.kind, status: row.status, customerName: row.customer_name,
        organizationId: row.organization_id, channelCode: row.channel_code,
        messageCount: Number(row.message_count || 0), lastMessage: row.last_message || '',
        createdAt: row.created_at, updatedAt: row.updated_at,
      })),
      total: Number(total.rows[0]?.n || 0), limit, offset,
    });
  }));

  app.get('/api/admin/store-support/:caseNo', auth, allow(...staffRoles), guarded(async (req, res) => {
    const scope = await staffScope(req);
    const found = await caseByNo(req.params.caseNo, scope);
    if (!found) return fail(res, 404, 'SUPPORT_CASE_NOT_FOUND');
    const messages = (await messagesFor([found.id])).get(String(found.id)) || [];
    res.json({ case: publicCase(found, messages), order: {
      orderNo: found.order_no, status: found.order_status, customerName: found.customer_name,
      customerPhone: found.customer_phone, customerEmail: found.customer_email,
      channelCode: found.channel_code, organizationId: found.organization_id,
    } });
  }));

  app.post('/api/admin/store-support/:caseNo/reply', auth, allow(...staffRoles), guarded(async (req, res) => {
    const parsed = replySchema.omit({ token: true }).safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'INVALID_SUPPORT_REPLY');
    const scope = await staffScope(req);
    const found = await caseByNo(req.params.caseNo, scope);
    if (!found) return fail(res, 404, 'SUPPORT_CASE_NOT_FOUND');
    if (found.status === 'closed') return fail(res, 409, 'SUPPORT_CASE_CLOSED');
    const updated = await withTransaction(async (client) => {
      const locked = (await client.query('SELECT * FROM store_support_cases WHERE id=$1 FOR UPDATE', [found.id])).rows[0];
      if (!locked || locked.status === 'closed') throw bad('SUPPORT_CASE_CLOSED', 409);
      const message = (await client.query(`INSERT INTO store_support_messages(case_id,author_role,author_id,body)
        VALUES($1,'admin',$2,$3) RETURNING *`, [locked.id, req.user.sub, parsed.data.body])).rows[0];
      const status = locked.status === 'open' || locked.status === 'waiting_customer' ? 'in_review' : locked.status;
      const row = (await client.query('UPDATE store_support_cases SET status=$2,updated_at=now() WHERE id=$1 RETURNING *', [locked.id, status])).rows[0];
      await client.query(`INSERT INTO audit_events(actor_id,action,entity_type,entity_id,metadata)
        VALUES($1,'store_support_reply_added','store_support_case',$2,$3)`, [
        req.user.sub, locked.id, { caseNo: locked.case_no, orderNo: found.order_no, role: 'admin', from: locked.status, to: status },
      ]);
      return { row, message };
    });
    const messages = (await messagesFor([updated.row.id])).get(String(updated.row.id)) || [];
    res.json({ case: publicCase({ ...updated.row, order_no: found.order_no, order_status: found.order_status }, messages) });
  }));

  app.post('/api/admin/store-support/:caseNo/decision', auth, allow(...staffRoles), guarded(async (req, res) => {
    const parsed = z.object({
      decision: z.enum(['approve', 'reject', 'info', 'close']),
      note: z.string().trim().min(2).max(2000),
    }).strict().safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'INVALID_SUPPORT_DECISION');
    const statusByDecision = { approve: 'resolved', reject: 'rejected', info: 'waiting_customer', close: 'closed' };
    const scope = await staffScope(req);
    const found = await caseByNo(req.params.caseNo, scope);
    if (!found) return fail(res, 404, 'SUPPORT_CASE_NOT_FOUND');
    if (found.status === 'closed') return fail(res, 409, 'SUPPORT_CASE_CLOSED');
    const updated = await withTransaction(async (client) => {
      const row = (await client.query(`UPDATE store_support_cases
        SET status=$2,decision=$3,resolution_note=$4,decided_by=$5,decided_at=now(),updated_at=now()
        WHERE id=$1 AND status<>'closed' RETURNING *`, [
        found.id, statusByDecision[parsed.data.decision], parsed.data.decision, parsed.data.note, req.user.sub,
      ])).rows[0];
      if (!row) throw bad('SUPPORT_CASE_CLOSED', 409);
      await client.query(`INSERT INTO store_support_messages(case_id,author_role,author_id,body)
        VALUES($1,'system',$2,$3)`, [found.id, req.user.sub, parsed.data.note]);
      await client.query(`INSERT INTO audit_events(actor_id,action,entity_type,entity_id,metadata)
        VALUES($1,'store_support_case_decided','store_support_case',$2,$3)`, [
        req.user.sub, found.id, {
          caseNo: found.case_no, orderNo: found.order_no, decision: parsed.data.decision,
          status: statusByDecision[parsed.data.decision], organizationId: found.organization_id,
        },
      ]);
      return row;
    });
    observeBusiness('supportDecisions');
    const messages = (await messagesFor([updated.id])).get(String(updated.id)) || [];
    res.json({ case: publicCase({ ...updated, order_no: found.order_no, order_status: found.order_status }, messages) });
  }));
}
