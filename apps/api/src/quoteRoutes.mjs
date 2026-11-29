// Quote-to-delivery workflow: RFQ from the store -> quoted price -> customer
// approval -> sales order -> payment -> fulfilment -> delivery.
import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import { insertOrderLines } from './services/orderLineUnits.mjs';

const uuid = z.string().uuid();
const fail = (res, status, error) => res.status(status).json({ error });
const isUuid = (value) => uuid.safeParse(String(value)).success;

export function registerQuoteRoutes({ app, auth, allow, query, withTransaction }) {
  const audit = (actorId, action, entityType, entityId, metadata = {}) => {
    if (!isUuid(actorId)) return Promise.resolve();
    return query('INSERT INTO audit_events(actor_id,action,entity_type,entity_id,metadata) VALUES($1,$2,$3,$4,$5)',
      [actorId, action, entityType, isUuid(entityId) ? entityId : null, metadata]).catch(() => {});
  };
  const requestNo = () => `QR-${Date.now()}-${randomUUID().slice(0, 6).toUpperCase()}`;

  const listSql = `SELECT q.id,q.request_no,q.status,q.notes,q.quoted_at,q.valid_until,q.customer_response,
    q.sales_order_id,q.created_at,o.name AS organization_name,o.id AS organization_id,
    COALESCE((SELECT SUM(l.quantity) FROM quote_request_lines l WHERE l.request_id=q.id),0) AS units,
    COALESCE((SELECT SUM(l.quantity*COALESCE(l.quoted_unit_price,0)) FROM quote_request_lines l WHERE l.request_id=q.id),0) AS total
    FROM quote_requests q JOIN organizations o ON o.id=q.organization_id`;
  const linesOf = async (id) => (await query(`SELECT l.id,l.quantity,l.quoted_unit_price,l.notes,
    l.variant_id,l.variant_sku,l.variant_name,l.unit_id,l.unit_label,l.pack_label,
    p.id AS product_id,p.sku,p.name AS product_name,p.main_image
    FROM quote_request_lines l JOIN products p ON p.id=l.product_id WHERE l.request_id=$1 ORDER BY p.name`, [id])).rows;
  const one = async (id, res) => {
    if (!isUuid(id)) { fail(res, 400, 'INVALID_QUOTE_ID'); return null; }
    const row = (await query(`${listSql} WHERE q.id=$1`, [id])).rows[0];
    if (!row) { fail(res, 404, 'QUOTE_NOT_FOUND'); return null; }
    return { ...row, lines: await linesOf(id) };
  };

  // Public: minimal organisation picker for guest quotation requests.
  app.get('/api/store/quote-organizations', async (_req, res) => {
    try {
      const rows = (await query(`SELECT id,name,type FROM organizations WHERE active=true
        AND type IN ('pharmacy','hospital','clinic','medical_center','distributor','other') ORDER BY name LIMIT 200`)).rows;
      res.json({ items: rows });
    } catch { fail(res, 500, 'QUOTE_ORGANIZATIONS_FAILED'); }
  });

  // Storefront: anonymous/guest visitor asks for a price. The customer
  // organisation must exist so the sales team knows who to quote.
  app.post('/api/store/quotes', async (req, res) => {
    const schema = z.object({
      organizationId: uuid,
      notes: z.string().trim().max(2000).optional(),
      lines: z.array(z.object({
        productId: uuid, quantity: z.number().positive().max(100000),
        variantId: uuid.optional(), unitId: uuid.optional(),
        notes: z.string().max(500).optional(),
      })).min(1).max(20),
    }).strict();
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'INVALID_QUOTE_REQUEST');
    const { organizationId, notes, lines } = parsed.data;
    try {
      const org = (await query('SELECT id FROM organizations WHERE id=$1 AND active=true', [organizationId])).rows[0];
      if (!org) return fail(res, 400, 'ORGANIZATION_NOT_FOUND');
      const ids = [...new Set(lines.map((l) => l.productId))];
      const products = (await query(`SELECT id FROM products WHERE id=ANY($1::uuid[]) AND active=true AND status='active' AND can_sell=true`, [ids])).rows;
      if (products.length !== ids.length) return fail(res, 400, 'PRODUCT_NOT_SELLABLE');
      const created = await withTransaction(async (client) => {
        const header = (await client.query(`INSERT INTO quote_requests(request_no,organization_id,notes)
          VALUES($1,$2,$3) RETURNING id,request_no,status`, [requestNo(), organizationId, notes || null])).rows[0];
        for (const line of lines) {
          // A selected pack is validated against the same sellable projections
          // used by the public product detail. No price is accepted from the
          // browser; the sales team quotes the stored line afterwards.
          let option = { variantId: null, variantSku: null, variantName: null, unitId: null, unitLabel: null, packLabel: null };
          if (line.variantId || line.unitId) {
            const [variants, units] = await Promise.all([
              client.query(`SELECT id,sku,name,short_name FROM product_variants
                WHERE id=$1 AND product_id=$2 AND active=true AND status='active'`, [line.variantId || null, line.productId]),
              client.query(`SELECT id,unit_code,unit_label FROM product_units
                WHERE id=$1 AND product_id=$2 AND allow_sale=true AND conversion_to_base=1`, [line.unitId || null, line.productId]),
            ]);
            const variant = variants.rows[0] || null;
            const unit = units.rows[0] || null;
            if (line.variantId && !variant) throw Object.assign(new Error('VARIANT_NOT_AVAILABLE'), { status: 400 });
            if (line.unitId && !unit) throw Object.assign(new Error('UNIT_NOT_AVAILABLE'), { status: 400 });
            option = {
              variantId: variant?.id || null,
              variantSku: variant?.sku || null,
              variantName: variant?.name || null,
              unitId: unit?.id || null,
              unitLabel: unit?.unit_label || null,
              packLabel: variant?.short_name || variant?.name || unit?.unit_label || null,
            };
          }
          await client.query(`INSERT INTO quote_request_lines
            (request_id,product_id,quantity,notes,variant_id,variant_sku,variant_name,unit_id,unit_label,pack_label)
            VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`, [
            header.id, line.productId, line.quantity, line.notes || null,
            option.variantId, option.variantSku, option.variantName,
            option.unitId, option.unitLabel, option.packLabel,
          ]);
        }
        return header;
      });
      audit(req.user?.sub, 'quote_requested', 'quote_request', created.id, { requestNo: created.request_no, lines: lines.length });
      res.status(201).json({ quote: created });
    } catch (e) {
      fail(res, Number(e?.status) || 500, e?.status ? e.message : 'QUOTE_CREATE_FAILED');
    }
  });

  // Back office: full list and detail.
  app.get('/api/db/quotes', ...[auth, allow('admin', 'sales', 'accountant')], async (req, res) => {
    try {
      const status = String(req.query.status || '').trim();
      const rows = (await query(`${listSql}${status ? ' WHERE q.status=$1' : ''} ORDER BY q.created_at DESC LIMIT 200`, status ? [status] : [])).rows;
      res.json({ items: rows });
    } catch { fail(res, 500, 'QUOTE_LIST_FAILED'); }
  });
  app.get('/api/db/quotes/:id', ...[auth, allow('admin', 'sales', 'accountant')], async (req, res) => {
    try { const item = await one(req.params.id, res); if (item) res.json({ quote: item }); }
    catch { fail(res, 500, 'QUOTE_READ_FAILED'); }
  });

  // Customer portal: only their own organisation's requests.
  app.get('/api/account/quotes', auth, allow('buyer'), async (req, res) => {
    try {
      const org = (await query('SELECT organization_id FROM user_organizations WHERE user_id=$1 ORDER BY organization_id LIMIT 1', [req.user.sub])).rows[0];
      if (!org) return res.json({ items: [] });
      const rows = (await query(`${listSql} WHERE q.organization_id=$1 ORDER BY q.created_at DESC LIMIT 200`, [org.organization_id])).rows;
      res.json({ items: rows });
    } catch { fail(res, 500, 'QUOTE_LIST_FAILED'); }
  });
  app.get('/api/account/quotes/:id', auth, allow('buyer'), async (req, res) => {
    try {
      const org = (await query('SELECT organization_id FROM user_organizations WHERE user_id=$1 ORDER BY organization_id LIMIT 1', [req.user.sub])).rows[0];
      const item = await one(req.params.id, res);
      if (item) {
        if (!org || item.organization_id !== org.organization_id) return fail(res, 403, 'FORBIDDEN');
        res.json({ quote: item });
      }
    } catch { fail(res, 500, 'QUOTE_READ_FAILED'); }
  });

  // Sales team sends the quoted unit prices and validity.
  app.post('/api/db/quotes/:id/quote', ...[auth, allow('admin', 'sales')], async (req, res) => {
    const schema = z.object({
      lines: z.array(z.object({ id: uuid, quotedUnitPrice: z.number().nonnegative() })).min(1).max(20),
      validUntil: z.string().date().optional(),
    }).strict();
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'INVALID_QUOTE_PRICES');
    try {
      const existing = await one(req.params.id, res);
      if (!existing) return;
      if (existing.status !== 'requested') return fail(res, 409, 'QUOTE_NOT_QUOTABLE');
      await withTransaction(async (client) => {
        for (const line of parsed.data.lines) {
          const owned = (await client.query('SELECT 1 FROM quote_request_lines WHERE id=$1 AND request_id=$2', [line.id, existing.id])).rows[0];
          if (!owned) throw Object.assign(new Error('QUOTE_LINE_NOT_FOUND'), { status: 400 });
          await client.query('UPDATE quote_request_lines SET quoted_unit_price=$1 WHERE id=$2', [line.quotedUnitPrice, line.id]);
        }
        await client.query(`UPDATE quote_requests SET status='quoted',quoted_at=now(),quoted_by=$2,valid_until=$3,updated_at=now() WHERE id=$1`,
          [existing.id, req.user.sub, parsed.data.validUntil || null]);
      });
      audit(req.user.sub, 'quote_sent', 'quote_request', existing.id, { lines: parsed.data.lines.length });
      res.json({ quote: await one(existing.id, res) });
    } catch (e) { fail(res, Number(e?.status) || 500, e?.status ? e.message : 'QUOTE_SEND_FAILED'); }
  });

  // Customer accepts or rejects the sent quotation.
  const respond = (status) => async (req, res) => {
    const schema = z.object({ response: z.string().trim().max(1000).optional() }).strict();
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) return fail(res, 400, 'INVALID_QUOTE_RESPONSE');
    try {
      const org = (await query('SELECT organization_id FROM user_organizations WHERE user_id=$1 ORDER BY organization_id LIMIT 1', [req.user.sub])).rows[0];
      const item = await one(req.params.id, res);
      if (!item) return;
      if (!org || item.organization_id !== org.organization_id) return fail(res, 403, 'FORBIDDEN');
      if (item.status !== 'quoted') return fail(res, 409, 'QUOTE_NOT_RESPONDABLE');
      await query(`UPDATE quote_requests SET status=$2,customer_response=$3,updated_at=now() WHERE id=$1`,
        [item.id, status, parsed.data.response || null]);
      audit(req.user.sub, status === 'accepted' ? 'quote_accepted' : 'quote_rejected', 'quote_request', item.id, {});
      res.json({ quote: await one(item.id, res) });
    } catch { fail(res, 500, 'QUOTE_RESPONSE_FAILED'); }
  };
  app.post('/api/account/quotes/:id/accept', auth, allow('buyer'), respond('accepted'));
  app.post('/api/account/quotes/:id/reject', auth, allow('buyer'), respond('rejected'));

  // Convert an accepted quotation into a real sales order with the quoted prices.
  app.post('/api/db/quotes/:id/convert', ...[auth, allow('admin', 'sales')], async (req, res) => {
    const schema = z.object({ warehouseId: uuid }).strict();
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'WAREHOUSE_REQUIRED');
    try {
      const item = await one(req.params.id, res);
      if (!item) return;
      if (item.status !== 'accepted') return fail(res, 409, 'QUOTE_NOT_ACCEPTED');
      const warehouse = (await query('SELECT id FROM warehouses WHERE id=$1 AND active=true', [parsed.data.warehouseId])).rows[0];
      if (!warehouse) return fail(res, 400, 'WAREHOUSE_NOT_FOUND');
      const order = await withTransaction(async (client) => {
        const orderNo = `SO-${Date.now()}-${randomUUID().slice(0, 5).toUpperCase()}`;
        const header = (await client.query(`INSERT INTO sales_orders(order_no,buyer_id,tenant_id,warehouse_id,status,created_by)
          VALUES($1,$2,$2,$3,'submitted',$4) RETURNING id,order_no,status`,
          [orderNo, item.organization_id, parsed.data.warehouseId, req.user.sub])).rows[0];
        await insertOrderLines(client, {
          kind: 'sale', orderId: header.id, tenantId: item.organization_id,
          lines: item.lines.map((line) => ({
            productId: line.product_id, enteredQuantity: Number(line.quantity),
            unitPrice: Number(line.quoted_unit_price || 0),
            productUnitId: line.unit_id || undefined,
            priceNote: `quote:${item.request_no}${line.pack_label ? `|${line.pack_label}` : ''}`,
          })),
        });
        await client.query(`UPDATE quote_requests SET status='converted',sales_order_id=$2,updated_at=now() WHERE id=$1`, [item.id, header.id]);
        return header;
      });
      audit(req.user.sub, 'quote_converted', 'sales_order', order.id, { quoteId: item.id });
      res.status(201).json({ order, quote: await one(item.id, res) });
    } catch (e) { fail(res, Number(e?.status) || 500, e?.status ? e.message : 'QUOTE_CONVERT_FAILED'); }
  });

  // Final delivery confirmation after payment and fulfilment.
  app.post('/api/db/sales-orders/:id/deliver', ...[auth, allow('admin', 'warehouse', 'sales')], async (req, res) => {
    const schema = z.object({ note: z.string().trim().max(500).optional() }).strict();
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) return fail(res, 400, 'INVALID_DELIVERY');
    try {
      if (!isUuid(req.params.id)) return fail(res, 400, 'INVALID_ORDER_ID');
      const order = (await query('SELECT id,status FROM sales_orders WHERE id=$1', [req.params.id])).rows[0];
      if (!order) return fail(res, 404, 'ORDER_NOT_FOUND');
      if (!['shipped', 'picking', 'confirmed'].includes(order.status)) return fail(res, 409, 'ORDER_NOT_DELIVERABLE');
      const paid = (await query(`SELECT 1 FROM payment_attempts WHERE order_id=$1 AND status IN ('succeeded','awaiting_payment') LIMIT 1`, [order.id])).rows[0]
        || (await query(`SELECT 1 FROM invoices WHERE order_id=$1 AND status IN ('paid','partial') LIMIT 1`, [order.id])).rows[0];
      if (!paid) return fail(res, 409, 'PAYMENT_REQUIRED_BEFORE_DELIVERY');
      await query(`UPDATE sales_orders SET status='delivered' WHERE id=$1`, [order.id]);
      audit(req.user.sub, 'order_delivered', 'sales_order', order.id, { note: parsed.data.note || null });
      res.json({ order: { id: order.id, status: 'delivered' } });
    } catch { fail(res, 500, 'DELIVERY_FAILED'); }
  });
}
