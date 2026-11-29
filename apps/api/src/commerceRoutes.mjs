// Customer-facing commerce extensions: moderated reviews, search suggestions
// and a provider-agnostic payment layer. Public endpoints are READ-ONLY; every
// write requires a session + CSRF (enforced globally in index.ts).
import { z } from 'zod';
import { createHash, createHmac, randomUUID, randomBytes, timingSafeEqual } from 'node:crypto';
import { observeBusiness } from './observability.mjs';

const uuid = z.string().uuid();
const fail = (res, status, error) => res.status(status).json({ error });
const parseJ = (value) => {
  if (value === null || value === undefined) return {};
  if (typeof value === 'object') return value;
  try { return JSON.parse(value); } catch { return {}; }
};
const cleanText = (value, max) => String(value ?? '')
  .replace(/<[^>]*>/g, '')
  .replace(/[\u0000-\u001f]/g, ' ')
  .trim()
  .slice(0, max);
const num = (value) => Number(value || 0);
const scoped = (withTransaction) => async (userId, tenantId, fn) => withTransaction(async (client) => {
  await client.query('SELECT set_config(\'app.user_id\',$1,true)', [userId || null]);
  await client.query('SELECT set_config(\'app.tenant_id\',$1,true)', [tenantId || null]);
  return fn(client);
});

export function registerCommerceRoutes({ app, query, withTransaction, auth, allow }) {
  const inScope = scoped(withTransaction);
  const guarded = (handler) => async (req, res, next) => {
    try { await handler(req, res, next); }
    catch (e) {
      if (!res.headersSent) return fail(res, Number(e?.status) || 500, e?.code || e?.message || 'COMMERCE_REQUEST_FAILED');
    }
  };
  const validId = (value) => uuid.safeParse(value).success;
  const buyerOrg = async (client, userId) => {
    const rows = await client.query(
      'SELECT organization_id FROM user_organizations WHERE user_id=$1 ORDER BY organization_id LIMIT 1', [userId]);
    return rows.rows[0]?.organization_id || null;
  };
  const audit = (client, actorId, action, entityType, entityId, metadata) =>
    client.query('INSERT INTO audit_events(actor_id,action,entity_type,entity_id,metadata) VALUES($1,$2,$3,$4,$5)',
      [actorId, action, entityType, entityId, JSON.stringify(metadata || {})]);

  // -------------------------------------------------------------------------
  // Reviews — published rows only for anonymous readers
  // -------------------------------------------------------------------------
  app.get('/api/store/products/:id/reviews', guarded(async (req, res) => {
    if (!validId(req.params.id)) return fail(res, 400, 'INVALID_ID');
    const limit = Math.min(Math.max(Number(req.query.limit) || 10, 1), 50);
    const offset = Math.max(Number(req.query.offset) || 0, 0);
    const channel = String(req.query.channel || '').trim().slice(0, 40);
    const params = [req.params.id, limit, offset];
    const channelClause = channel ? ' AND (r.channel_code IS NULL OR r.channel_code=$4)' : '';
    const summaryChannelClause = channel ? ' AND (channel_code IS NULL OR channel_code=$2)' : '';
    if (channel) params.push(channel);
    const rows = (await query(`SELECT r.id,r.rating,r.title,r.body,r.helpful_count,r.created_at,
      (r.order_id IS NOT NULL) AS verified_purchase,u.full_name AS author_name
      FROM product_reviews r JOIN app_users u ON u.id=r.author_id
      WHERE r.product_id=$1 AND r.status='published'${channelClause}
      ORDER BY r.helpful_count DESC,r.created_at DESC LIMIT $2 OFFSET $3`, params)).rows;
    const summary = (await query(`SELECT count(*)::int AS count,COALESCE(avg(rating),0) AS average,
      count(*) FILTER (WHERE rating=5) AS five,count(*) FILTER (WHERE rating=4) AS four,
      count(*) FILTER (WHERE rating=3) AS three,count(*) FILTER (WHERE rating=2) AS two,
      count(*) FILTER (WHERE rating=1) AS one
      FROM product_reviews WHERE product_id=$1 AND status='published'${summaryChannelClause}`, channel ? [req.params.id, channel] : [req.params.id])).rows[0];
    res.json({
      items: rows.map((row) => ({ ...row, verified_purchase: Boolean(row.verified_purchase) })),
      summary: {
        count: Number(summary.count), average: Number(summary.average),
        distribution: { 5: Number(summary.five), 4: Number(summary.four), 3: Number(summary.three), 2: Number(summary.two), 1: Number(summary.one) },
      },
      limit, offset,
    });
  }));

  // Compact summary for product cards; never returns review bodies.
  app.get('/api/store/reviews/summary', guarded(async (req, res) => {
    const raw = String(req.query.productIds || '').split(',').map((id) => id.trim()).filter(validId).slice(0, 50);
    if (!raw.length) return res.json({ items: [] });
    // Keep card ratings consistent with the channel-scoped detail reviews.
    const channel = String(req.query.channel || '').trim().slice(0, 40);
    const channelClause = channel ? ' AND (channel_code IS NULL OR channel_code=$2)' : '';
    const rows = (await query(`SELECT product_id,count(*)::int AS count,COALESCE(avg(rating),0) AS average
      FROM product_reviews WHERE status='published' AND product_id=ANY($1::uuid[])${channelClause}
      GROUP BY product_id`, channel ? [raw, channel] : [raw])).rows;
    res.json({ items: rows.map((row) => ({ productId: row.product_id, count: Number(row.count), average: Number(row.average) })) });
  }));

  app.post('/api/store/reviews', auth, allow('buyer', 'admin'), guarded(async (req, res) => {
    const parsed = z.object({
      productId: z.string().uuid(),
      rating: z.number().int().min(1).max(5),
      title: z.string().max(160).optional(),
      body: z.string().min(2).max(2000),
      orderId: z.string().uuid().optional(),
      channelCode: z.string().trim().max(40).optional(),
    }).strict().safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'INVALID_REVIEW');
    const { productId, rating, orderId, channelCode } = parsed.data;
    const title = cleanText(parsed.data.title, 160) || null;
    const body = cleanText(parsed.data.body, 2000);
    if (body.length < 2) return fail(res, 400, 'INVALID_REVIEW');
    const created = await inScope(String(req.user.sub), null, async (client) => {
      const tenantId = await buyerOrg(client, String(req.user.sub));
      if (!tenantId) throw Object.assign(new Error('BUYER_ORG_NOT_LINKED'), { status: 403 });
      await client.query("SELECT set_config('app.tenant_id',$1,true)", [tenantId]);
      const product = (await client.query("SELECT id FROM products WHERE id=$1 AND active=true AND status='active' AND can_sell=true", [productId])).rows[0];
      if (!product) throw Object.assign(new Error('PRODUCT_NOT_AVAILABLE'), { status: 404 });
      let verifiedOrderId = null;
      if (orderId) {
        const order = (await client.query(`SELECT so.id FROM sales_orders so
          JOIN sales_order_lines l ON l.order_id=so.id
          WHERE so.id=$1 AND so.tenant_id=$2 AND l.product_id=$3 AND so.status IN ('shipped','delivered') LIMIT 1`,
        [orderId, tenantId, productId])).rows[0];
        if (!order) throw Object.assign(new Error('PURCHASE_NOT_VERIFIED'), { status: 409 });
        verifiedOrderId = order.id;
      }
      let inserted;
      try {
        inserted = (await client.query(`INSERT INTO product_reviews
          (tenant_id,product_id,author_id,order_id,channel_code,rating,title,body,status)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,'pending') RETURNING id,status,created_at`,
        [tenantId, productId, req.user.sub, verifiedOrderId, channelCode || null, rating, title, body])).rows[0];
      } catch (error) {
        if (error?.code === '23505')
          throw Object.assign(new Error('DUPLICATE_REVIEW'), { status: 409, code: 'DUPLICATE_REVIEW' });
        throw error;
      }
      await audit(client, req.user.sub, 'review_submitted', 'product_review', inserted.id,
        { productId, rating, channelCode: channelCode || null, verified: Boolean(verifiedOrderId) });
      return { ...inserted, tenantId };
    });
    res.status(201).json({ item: created, message: 'Review submitted for moderation.' });
  }));

  app.post('/api/store/reviews/:id/helpful', auth, guarded(async (req, res) => {
    if (!validId(req.params.id)) return fail(res, 400, 'INVALID_ID');
    const result = await inScope(String(req.user.sub), null, async (client) => {
      const review = (await client.query("SELECT id,tenant_id FROM product_reviews WHERE id=$1 AND status='published'", [req.params.id])).rows[0];
      if (!review) throw Object.assign(new Error('REVIEW_NOT_FOUND'), { status: 404 });
      await client.query("SELECT set_config('app.tenant_id',$1,true)", [review.tenant_id]);
      await client.query('INSERT INTO product_review_votes(review_id,voter_id,helpful) VALUES($1,$2,true) ON CONFLICT DO NOTHING', [review.id, req.user.sub]);
      const updated = (await client.query(`UPDATE product_reviews SET helpful_count=(
        SELECT count(*)::int FROM product_review_votes WHERE review_id=$1 AND helpful=true) WHERE id=$1 RETURNING helpful_count`, [review.id])).rows[0];
      return Number(updated.helpful_count);
    });
    res.json({ helpful: true, helpfulCount: result });
  }));

  app.get('/api/admin/reviews', auth, allow('admin'), guarded(async (req, res) => {
    const status = ['pending', 'published', 'rejected'].includes(String(req.query.status)) ? String(req.query.status) : null;
    const limit = Math.min(Math.max(Number(req.query.limit) || 30, 1), 100);
    const offset = Math.max(Number(req.query.offset) || 0, 0);
    const rows = (await query(`SELECT r.*,u.full_name AS author_name,p.name AS product_name,
      m.full_name AS moderator_name FROM product_reviews r
      JOIN app_users u ON u.id=r.author_id JOIN products p ON p.id=r.product_id
      LEFT JOIN app_users m ON m.id=r.moderated_by
      WHERE ($1::text IS NULL OR r.status=$1) ORDER BY r.created_at DESC LIMIT $2 OFFSET $3`,
    [status, limit, offset])).rows;
    res.json({ items: rows, limit, offset });
  }));

  app.post('/api/admin/reviews/:id/moderate', auth, allow('admin'), guarded(async (req, res) => {
    if (!validId(req.params.id)) return fail(res, 400, 'INVALID_ID');
    const parsed = z.object({ status: z.enum(['published', 'rejected']) }).strict().safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'INVALID_MODERATION');
    const item = await inScope(String(req.user.sub), null, async (client) => {
      const review = (await client.query('SELECT id,tenant_id,status FROM product_reviews WHERE id=$1 FOR UPDATE', [req.params.id])).rows[0];
      if (!review) throw Object.assign(new Error('REVIEW_NOT_FOUND'), { status: 404 });
      await client.query("SELECT set_config('app.tenant_id',$1,true)", [review.tenant_id]);
      const updated = (await client.query(`UPDATE product_reviews SET status=$2,moderated_by=$3,moderated_at=now(),updated_at=now()
        WHERE id=$1 RETURNING id,status,moderated_at`, [review.id, parsed.data.status, req.user.sub])).rows[0];
      await audit(client, req.user.sub, 'review_moderated', 'product_review', review.id,
        { from: review.status, to: parsed.data.status });
      return updated;
    });
    res.json({ item });
  }));

  // -------------------------------------------------------------------------
  // Search suggestions — read-only, bounded, published catalog only
  // -------------------------------------------------------------------------
  app.get('/api/store/suggest', guarded(async (req, res) => {
    const q = cleanText(req.query.q, 80);
    if (q.length < 1) return res.json({ items: [] });
    const limit = Math.min(Math.max(Number(req.query.limit) || 8, 1), 12);
    const pattern = `%${q}%`;
    const rows = (await query(`SELECT p.id,p.sku,p.name,p.name_en,p.main_image AS image,
      COALESCE(v.available,0) AS available,
      COALESCE(base.price,0) AS price
      FROM products p
      LEFT JOIN vw_sellable_stock_by_product v ON v.product_id=p.id
      LEFT JOIN LATERAL (SELECT price FROM product_prices
        WHERE product_id=p.id AND organization_id IS NULL
          AND (valid_from IS NULL OR valid_from<=CURRENT_DATE) AND (valid_to IS NULL OR valid_to>=CURRENT_DATE)
        ORDER BY valid_from DESC NULLS LAST LIMIT 1) base ON true
      WHERE p.active=true AND p.status='active' AND p.can_sell=true
        AND NOT EXISTS (SELECT 1 FROM vw_noncompliant_products nc WHERE nc.product_id=p.id)
        AND (p.name ILIKE $1 OR COALESCE(p.name_en,'') ILIKE $1 OR p.sku ILIKE $1
          OR COALESCE(p.brand,'') ILIKE $1 OR COALESCE(p.manufacturer,'') ILIKE $1
          OR EXISTS (SELECT 1 FROM categories c WHERE c.id=p.category_id
            AND (c.name ILIKE $1 OR COALESCE(c.code,'') ILIKE $1
              OR array_to_string(c.synonyms,' ') ILIKE $1)))
      ORDER BY (p.sku ILIKE $1) DESC,p.name LIMIT $2`, [pattern, limit])).rows;
    res.json({ items: rows.map((row) => ({ ...row, available: num(row.available), price: num(row.price) })) });
  }));

  // -------------------------------------------------------------------------
  // Payments — bank transfer works without external keys; Stripe is opt-in
  // -------------------------------------------------------------------------
  app.get('/api/store/payment-methods', guarded(async (req, res) => {
    const rows = (await query('SELECT code,name,name_en,kind,config,sort_order FROM payment_providers WHERE active=true ORDER BY sort_order,code')).rows;
    const items = rows.map((row) => {
      const config = parseJ(row.config);
      const available = row.kind !== 'stripe' || Boolean(process.env.STRIPE_SECRET_KEY);
      return {
        code: row.code, name: row.name, nameEn: row.name_en, kind: row.kind, available,
        instructionsAr: String(config.instructions_ar || ''),
        instructionsEn: String(config.instructions_en || ''),
        accountName: String(config.account_name || ''), iban: String(config.iban || ''), bank: String(config.bank || ''),
      };
    }).filter((item) => item.available);
    res.json({ items });
  }));

  const providerFields = (body) => ({
    code: String(body.code || '').trim().toLowerCase().slice(0, 40),
    name: String(body.name || '').trim().slice(0, 120),
    nameEn: String(body.nameEn ?? body.name_en ?? '').trim().slice(0, 120),
    kind: String(body.kind || '').trim(),
    active: Boolean(body.active),
    config: parseJ(body.config),
    sortOrder: Number(body.sortOrder ?? body.sort_order ?? 0) || 0,
  });
  const validProvider = (item) => /^[a-z0-9_-]+$/.test(item.code)
    && item.name.length > 0 && ['bank_transfer', 'stripe'].includes(item.kind);

  app.get('/api/admin/payment-providers', auth, allow('admin'), guarded(async (_req, res) => {
    const items = (await query('SELECT code,name,name_en,kind,active,config,sort_order FROM payment_providers ORDER BY sort_order,code')).rows;
    res.json({ items });
  }));

  app.post('/api/admin/payment-providers', auth, allow('admin'), guarded(async (req, res) => {
    const item = providerFields(req.body || {});
    if (!validProvider(item)) return fail(res, 400, 'INVALID_PAYMENT_PROVIDER');
    const exists = (await query('SELECT 1 FROM payment_providers WHERE code=$1', [item.code])).rows[0];
    if (exists) return fail(res, 409, 'PAYMENT_PROVIDER_EXISTS');
    await query(`INSERT INTO payment_providers(code,name,name_en,kind,active,config,sort_order)
      VALUES($1,$2,$3,$4,$5,$6,$7)`,
    [item.code, item.name, item.nameEn || null, item.kind, item.active, JSON.stringify(item.config), item.sortOrder]);
    await query('INSERT INTO audit_events(actor_id,action,entity_type,entity_id,metadata) VALUES($1,$2,$3,$4,$5)',
      [req.user.sub, 'payment_provider_created', 'payment_provider', item.code, { kind: item.kind, active: item.active }]);
    res.status(201).json({ item });
  }));

  app.patch('/api/admin/payment-providers/:code', auth, allow('admin'), guarded(async (req, res) => {
    const code = String(req.params.code || '').trim().toLowerCase().slice(0, 40);
    const item = providerFields({ ...(req.body || {}), code });
    if (!validProvider(item)) return fail(res, 400, 'INVALID_PAYMENT_PROVIDER');
    const updated = (await query(`UPDATE payment_providers
      SET name=$2,name_en=$3,kind=$4,active=$5,config=$6,sort_order=$7,updated_at=now()
      WHERE code=$1 RETURNING code,name,name_en,kind,active,config,sort_order`,
    [code, item.name, item.nameEn || null, item.kind, item.active, JSON.stringify(item.config), item.sortOrder])).rows[0];
    if (!updated) return fail(res, 404, 'PAYMENT_PROVIDER_NOT_FOUND');
    await query('INSERT INTO audit_events(actor_id,action,entity_type,entity_id,metadata) VALUES($1,$2,$3,$4,$5)',
      [req.user.sub, 'payment_provider_updated', 'payment_provider', code, { active: item.active }]);
    res.json({ item: updated });
  }));

  app.delete('/api/admin/payment-providers/:code', auth, allow('admin'), guarded(async (req, res) => {
    const code = String(req.params.code || '').trim().toLowerCase().slice(0, 40);
    const updated = (await query('UPDATE payment_providers SET active=false,updated_at=now() WHERE code=$1 RETURNING code', [code])).rows[0];
    if (!updated) return fail(res, 404, 'PAYMENT_PROVIDER_NOT_FOUND');
    await query('INSERT INTO audit_events(actor_id,action,entity_type,entity_id,metadata) VALUES($1,$2,$3,$4,$5)',
      [req.user.sub, 'payment_provider_disabled', 'payment_provider', code, {}]);
    res.json({ item: updated });
  }));

  app.get('/api/admin/payments', auth, allow('admin'), guarded(async (req, res) => {
    const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 100);
    const rows = (await query(`SELECT pa.*,so.order_no,o.name AS organization_name
      FROM payment_attempts pa JOIN sales_orders so ON so.id=pa.order_id
      LEFT JOIN organizations o ON o.id=pa.tenant_id
      ORDER BY pa.created_at DESC LIMIT $1`, [limit])).rows;
    res.json({ items: rows });
  }));

  const stripeSignatureValid = (raw, header, secret) => {
    if (!Buffer.isBuffer(raw) || raw.length === 0 || raw.length > 1024 * 1024 || !secret) return false;
    const parts = String(header || '').split(',').map((part) => {
      const index = part.indexOf('=');
      return index > 0 ? [part.slice(0, index).trim(), part.slice(index + 1).trim()] : null;
    }).filter(Boolean);
    const timestamps = parts.filter(([key]) => key === 't').map(([, value]) => value);
    const signatures = parts.filter(([key]) => key === 'v1').map(([, value]) => value);
    if (timestamps.length !== 1 || !/^\d{1,12}$/.test(timestamps[0]) || signatures.length === 0) return false;
    const timestamp = Number(timestamps[0]);
    if (!Number.isSafeInteger(timestamp) || Math.abs(Date.now() / 1000 - timestamp) > 300) return false;
    const expected = createHmac('sha256', secret).update(`${timestamp}.`).update(raw).digest();
    return signatures.some((value) => {
      if (!/^[a-fA-F0-9]{64}$/.test(value)) return false;
      const actual = Buffer.from(value, 'hex');
      return actual.length === expected.length && timingSafeEqual(actual, expected);
    });
  };

  app.post('/api/account/orders/:id/payments', auth, allow('buyer', 'admin'), guarded(async (req, res) => {
    if (!validId(req.params.id)) return fail(res, 400, 'INVALID_ID');
    const parsed = z.object({
      providerCode: z.enum(['bank_transfer', 'stripe']),
      idempotencyKey: z.string().trim().min(8).max(200).optional(),
    }).strict().safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'INVALID_PAYMENT_REQUEST');
    const idem = parsed.data.idempotencyKey || `${req.params.id}:${parsed.data.providerCode}`;
    const keyHash = createHash('sha256').update(`${req.user.sub}:${req.params.id}:${parsed.data.providerCode}:${idem}`).digest('hex').slice(0, 120);
    const result = await inScope(String(req.user.sub), null, async (client) => {
      const tenantId = await buyerOrg(client, String(req.user.sub));
      if (!tenantId) throw Object.assign(new Error('BUYER_ORG_NOT_LINKED'), { status: 403 });
      await client.query("SELECT set_config('app.tenant_id',$1,true)", [tenantId]);
      const order = (await client.query('SELECT id,order_no,tenant_id,payment_status FROM sales_orders WHERE id=$1 AND tenant_id=$2 FOR UPDATE', [req.params.id, tenantId])).rows[0];
      if (!order) throw Object.assign(new Error('ORDER_NOT_FOUND'), { status: 404 });
      const provider = (await client.query('SELECT code,kind,active FROM payment_providers WHERE code=$1 AND active=true', [parsed.data.providerCode])).rows[0];
      if (!provider) throw Object.assign(new Error('PAYMENT_PROVIDER_UNAVAILABLE'), { status: 409 });
      if (provider.kind === 'stripe' && !process.env.STRIPE_SECRET_KEY)
        throw Object.assign(new Error('PAYMENT_PROVIDER_UNAVAILABLE'), { status: 503 });
      const prior = (await client.query('SELECT * FROM payment_attempts WHERE order_id=$1 AND idempotency_key=$2', [order.id, keyHash])).rows[0];
      if (prior) return { attempt: prior, replay: true };
      const paid = (await client.query("SELECT 1 FROM payment_attempts WHERE order_id=$1 AND status='succeeded' LIMIT 1", [order.id])).rows[0];
      if (paid) throw Object.assign(new Error('ORDER_ALREADY_PAID'), { status: 409 });
      const totals = (await client.query(`SELECT COALESCE(SUM(entered_quantity*unit_price-discount),0) AS total FROM sales_order_lines WHERE order_id=$1`, [order.id])).rows[0];
      const amount = num(totals.total);
      if (amount <= 0) throw Object.assign(new Error('ORDER_TOTAL_INVALID'), { status: 409 });
      let sessionId = null; let reference = null; const metadata = {};
      if (provider.kind === 'bank_transfer') {
        reference = `MTN-${String(order.order_no).replace(/[^A-Za-z0-9-]/g, '')}-${randomBytes(3).toString('hex').toUpperCase()}`;
        metadata.instructions = 'Attach the order number to the bank transfer.';
      } else {
        const body = new URLSearchParams({
          mode: 'payment',
          'line_items[0][price_data][currency]': 'yer',
          'line_items[0][price_data][unit_amount]': String(Math.round(amount * 100)),
          'line_items[0][price_data][product_data][name]': `Mednova order ${order.order_no}`,
          'line_items[0][quantity]': '1',
          success_url: `${process.env.STORE_BASE_URL || 'http://localhost:5173'}/?payment=success&order=${encodeURIComponent(order.order_no)}`,
          cancel_url: `${process.env.STORE_BASE_URL || 'http://localhost:5173'}/?payment=cancelled&order=${encodeURIComponent(order.order_no)}`,
          client_reference_id: order.id,
          'metadata[order_id]': order.id,
        });
        const upstream = await fetch('https://api.stripe.com/v1/checkout/sessions', {
          method: 'POST',
          headers: { Authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}`, 'Content-Type': 'application/x-www-form-urlencoded', 'Idempotency-Key': keyHash },
          body: body.toString(),
        });
        const payload = await upstream.json().catch(() => ({}));
        if (!upstream.ok || !payload.id) throw Object.assign(new Error('PAYMENT_PROVIDER_FAILED'), { status: 502 });
        sessionId = payload.id; metadata.checkoutUrl = payload.url || null;
      }
      const attempt = (await client.query(`INSERT INTO payment_attempts
        (tenant_id,order_id,provider_code,amount,status,reference,provider_session_id,idempotency_key,metadata,created_by)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      [tenantId, order.id, provider.code, amount, provider.kind === 'stripe' ? 'processing' : 'awaiting_payment',
        reference, sessionId, keyHash, JSON.stringify(metadata), req.user.sub])).rows[0];
      await client.query("UPDATE sales_orders SET payment_status=$2 WHERE id=$1", [order.id, attempt.status === 'processing' ? 'awaiting_payment' : 'awaiting_payment']);
      await audit(client, req.user.sub, 'payment_started', 'payment_attempt', attempt.id,
        { orderId: order.id, provider: provider.code, amount, reference });
      return { attempt, replay: false };
    });
    res.status(result.replay ? 200 : 201).json({
      attempt: result.attempt,
      checkoutUrl: parseJ(result.attempt.metadata).checkoutUrl || null,
      replay: result.replay,
    });
  }));

  app.get('/api/account/orders/:id/payment', auth, allow('buyer', 'admin'), guarded(async (req, res) => {
    if (!validId(req.params.id)) return fail(res, 400, 'INVALID_ID');
    const result = await inScope(String(req.user.sub), null, async (client) => {
      const tenantId = await buyerOrg(client, String(req.user.sub));
      if (!tenantId) throw Object.assign(new Error('BUYER_ORG_NOT_LINKED'), { status: 403 });
      await client.query("SELECT set_config('app.tenant_id',$1,true)", [tenantId]);
      const order = (await client.query('SELECT id,order_no,payment_status FROM sales_orders WHERE id=$1 AND tenant_id=$2', [req.params.id, tenantId])).rows[0];
      if (!order) throw Object.assign(new Error('ORDER_NOT_FOUND'), { status: 404 });
      const attempts = (await client.query('SELECT id,provider_code,amount,status,reference,created_at FROM payment_attempts WHERE order_id=$1 ORDER BY created_at DESC', [order.id])).rows;
      return { order, attempts };
    });
    res.json(result);
  }));

  app.post('/api/admin/payments/:id/confirm', auth, allow('admin'), guarded(async (req, res) => {
    if (!validId(req.params.id)) return fail(res, 400, 'INVALID_ID');
    const parsed = z.object({ status: z.enum(['succeeded', 'failed', 'refunded']) }).strict().safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'INVALID_PAYMENT_CONFIRMATION');
    const item = await inScope(String(req.user.sub), null, async (client) => {
      const attempt = (await client.query('SELECT * FROM payment_attempts WHERE id=$1 FOR UPDATE', [req.params.id])).rows[0];
      if (!attempt) throw Object.assign(new Error('PAYMENT_NOT_FOUND'), { status: 404 });
      await client.query("SELECT set_config('app.tenant_id',$1,true)", [attempt.tenant_id]);
      if (attempt.status === 'succeeded' && parsed.data.status !== 'refunded')
        throw Object.assign(new Error('PAYMENT_ALREADY_SETTLED'), { status: 409 });
      const updated = (await client.query('UPDATE payment_attempts SET status=$2,updated_at=now() WHERE id=$1 RETURNING *', [attempt.id, parsed.data.status])).rows[0];
      const orderStatus = parsed.data.status === 'succeeded' ? 'paid' : parsed.data.status === 'refunded' ? 'refunded' : 'failed';
      await client.query('UPDATE sales_orders SET payment_status=$2 WHERE id=$1', [attempt.order_id, orderStatus]);
      await audit(client, req.user.sub, 'payment_confirmed', 'payment_attempt', attempt.id,
        { from: attempt.status, to: parsed.data.status, orderId: attempt.order_id });
      return updated;
    });
    res.json({ item });
  }));

  // Stripe webhook: raw body is mounted before express.json in index.ts.
  app.post('/api/webhooks/stripe', guarded(async (req, res) => {
    const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.from(JSON.stringify(req.body || {}));
    if (!stripeSignatureValid(raw, req.headers['stripe-signature'], process.env.STRIPE_WEBHOOK_SECRET)) {
      observeBusiness('webhookSignatureRejected');
      return fail(res, 401, 'INVALID_WEBHOOK_SIGNATURE');
    }
    let event;
    try { event = JSON.parse(raw.toString('utf8')); } catch { return fail(res, 400, 'INVALID_WEBHOOK_PAYLOAD'); }
    const eventId = String(event.id || '');
    if (!eventId || eventId.length > 200) return fail(res, 400, 'INVALID_WEBHOOK_EVENT');
    const type = String(event.type || '');
    const session = event?.data?.object?.id ? String(event.data.object.id) : null;
    const outcome = await inScope(null, null, async (client) => {
      await client.query("SELECT set_config('app.bypass_tenant',$1,true)", ['true']);
      const claimed = (await client.query(`INSERT INTO payment_events(attempt_id,provider_code,event_id,event_type,payload)
        VALUES(NULL,'stripe',$1,$2,$3) ON CONFLICT (provider_code,event_id) DO NOTHING RETURNING id`,
      [eventId, type, JSON.stringify({ sessionId: session })])).rows[0];
      if (!claimed) return { replay: true };
      observeBusiness('webhookEventsClaimed');
      let attempt = null;
      if (session) attempt = (await client.query('SELECT * FROM payment_attempts WHERE provider_session_id=$1', [session])).rows[0];
      if (attempt && type === 'checkout.session.completed') {
        await client.query('UPDATE payment_events SET attempt_id=$2 WHERE id=$1', [claimed.id, attempt.id]);
        await client.query("UPDATE payment_attempts SET status='succeeded',updated_at=now() WHERE id=$1 AND status<>'succeeded'", [attempt.id]);
        await client.query("UPDATE sales_orders SET payment_status='paid' WHERE id=$1", [attempt.order_id]);
        await audit(client, null, 'payment_webhook_succeeded', 'payment_attempt', attempt.id, { eventId, type });
      } else if (attempt && type === 'checkout.session.expired') {
        await client.query('UPDATE payment_events SET attempt_id=$2 WHERE id=$1', [claimed.id, attempt.id]);
        await client.query("UPDATE payment_attempts SET status='failed',updated_at=now() WHERE id=$1 AND status='processing'", [attempt.id]);
        await client.query("UPDATE sales_orders SET payment_status='failed' WHERE id=$1 AND payment_status='awaiting_payment'", [attempt.order_id]);
      }
      return { replay: false, received: true };
    });
    res.json(outcome);
  }));
}
