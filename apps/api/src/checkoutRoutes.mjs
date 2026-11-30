// Storefront checkout: public quote/order endpoints, guest tracking, saved
// addresses and the admin queue that feeds the existing quote-to-delivery flow.
// Every price, stock check and coupon decision is recalculated here; the
// browser cart only carries product ids, quantities and option ids, never prices.
import { z } from 'zod';
import { createHash, randomUUID } from 'node:crypto';
import { resolveSalePrice, bestOfferDiscount, defaultChannelPriceListId } from './services/pricingEngine.mjs';
import { assertProductsCompliant } from './services/complianceGate.mjs';
import { insertOrderLines } from './services/orderLineUnits.mjs';
import { observeBusiness } from './observability.mjs';

const uuid = z.string().uuid();
const round = (value) => Math.round((Number(value) + Number.EPSILON) * 100) / 100;
const text = (value, fallback = '') => (value === null || value === undefined || value === '' ? fallback : String(value));
const parseJ = (value) => {
  if (value === null || value === undefined) return {};
  if (typeof value === 'object') return value;
  try { return JSON.parse(value); } catch { return {}; }
};
const scalar = (value) => (value !== null && typeof value === 'object' ? JSON.stringify(value) : value);
const fail = (res, status, error) => res.status(status).json({ error });
const normalizePhone = (value) => text(value).replace(/[^\d+]/g, '').slice(0, 20);
const validPhone = (value) => /^\+?\d{6,15}$/.test(normalizePhone(value));
const validEmail = (value) => !value || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value).slice(0, 160));
const orderStatuses = ['placed', 'confirmed', 'processing', 'shipped', 'delivered', 'cancelled'];
const paymentStatuses = ['unpaid', 'awaiting_payment', 'paid', 'refunded'];
const transitions = {
  placed: ['confirmed', 'cancelled'],
  confirmed: ['processing', 'cancelled'],
  processing: ['shipped', 'cancelled'],
  shipped: ['delivered'],
  delivered: [],
  cancelled: [],
};

export function registerCheckoutRoutes({ app, query, withTransaction, auth, allow, optionalAuth }) {
  const guarded = (handler) => async (req, res, next) => {
    try { await handler(req, res, next); }
    catch (e) {
      if (!res.headersSent) return fail(res, Number(e?.status) || 500, e?.code || e?.message || 'STORE_CHECKOUT_FAILED');
    }
  };

  // In-process abuse guard. The global limiter still applies; this one keeps a
  // single IP from filling the order queue or brute-forcing guest tracking.
  const attempts = new Map();
  const limited = (key, max, windowMs) => {
    const now = Date.now();
    const entry = attempts.get(key);
    if (!entry || entry.until < now) { attempts.set(key, { count: 1, until: now + windowMs }); return false; }
    entry.count += 1;
    if (attempts.size > 5000) for (const [k, v] of attempts) if (v.until < now) attempts.delete(k);
    return entry.count > max;
  };
  const ipOf = (req) => String(req.ip || req.headers['x-forwarded-for'] || 'local').slice(0, 80);

  const channelFor = async (req) => {
    const requested = text(req.query.channel || req.body?.channelCode).trim().slice(0, 40);
    let row = requested
      ? (await query('SELECT * FROM store_channels WHERE active=true AND code=$1', [requested])).rows[0]
      : null;
    if (!row) {
      const def = (await query("SELECT value FROM admin_settings WHERE key='default_channel'")).rows[0];
      const code = text(scalar(parseJ(def?.value))).trim();
      if (code) row = (await query('SELECT * FROM store_channels WHERE active=true AND code=$1', [code])).rows[0] || null;
    }
    if (!row) row = (await query('SELECT * FROM store_channels WHERE active=true ORDER BY code LIMIT 1')).rows[0] || null;
    return row;
  };

  const publicChannel = (row) => ({
    code: row?.code || 'WEB',
    name: row?.name || 'متجر MEDNOVA',
    nameEn: row?.name_en || 'MEDNOVA Store',
    currency: row?.currency || 'YER',
    locale: row?.locale || 'ar',
    priceListId: row?.price_list_id || null,
    settings: parseJ(row?.settings),
  });

  const settingValues = async (keys) => {
    const rows = (await query('SELECT key,value FROM admin_settings WHERE key = ANY($1::text[])', [keys])).rows;
    const out = {};
    for (const row of rows) out[row.key] = parseJ(row.value);
    return out;
  };

  const bankDetails = async () => {
    const values = await settingValues(['bank_name', 'bank_account_name', 'bank_account_number', 'bank_iban', 'bank_note']);
    return {
      bankName: text(values.bank_name),
      accountName: text(values.bank_account_name),
      accountNumber: text(values.bank_account_number),
      iban: text(values.bank_iban),
      note: text(values.bank_note, 'أرسل صورة الإيصال مع رقم الطلب لتأكيد التحويل.'),
    };
  };

  const zoneFor = async (code, { required = false } = {}) => {
    const normalized = text(code).trim().toUpperCase().slice(0, 40);
    if (!normalized) {
      if (required) throw Object.assign(new Error('DELIVERY_ZONE_REQUIRED'), { status: 400 });
      return null;
    }
    const zone = (await query('SELECT * FROM store_delivery_zones WHERE active=true AND upper(code)=upper($1)', [normalized])).rows[0];
    if (!zone && required) throw Object.assign(new Error('DELIVERY_ZONE_INVALID'), { status: 400 });
    return zone || null;
  };

  const publicZone = (zone) => zone ? ({
    code: zone.code,
    name: zone.name,
    nameEn: zone.name_en,
    fee: Number(zone.fee || 0),
    freeOver: zone.free_over === null ? null : Number(zone.free_over),
    etaMinDays: Number(zone.eta_min_days || 0),
    etaMaxDays: Number(zone.eta_max_days || 0),
  }) : null;

  const couponDiscount = (coupon, subtotal) => {
    if (!coupon) return 0;
    const base = coupon.kind === 'percent'
      ? subtotal * Number(coupon.value || 0) / 100
      : Number(coupon.value || 0);
    const capped = coupon.max_discount === null || coupon.max_discount === undefined
      ? base : Math.min(base, Number(coupon.max_discount));
    return round(Math.min(subtotal, Math.max(0, capped)));
  };

  const findCoupon = async (client, rawCode, subtotal, { lock = false } = {}) => {
    const code = text(rawCode).trim().toUpperCase().slice(0, 40);
    if (!code) return null;
    const row = (await client.query(`SELECT * FROM store_coupons
      WHERE upper(code)=upper($1) AND active=true
        AND (starts_at IS NULL OR starts_at<=now())
        AND (ends_at IS NULL OR ends_at>now())
        AND (usage_limit IS NULL OR used_count<usage_limit)
      ${lock ? 'FOR UPDATE' : ''}`, [code])).rows[0];
    if (!row) throw Object.assign(new Error('COUPON_INVALID'), { status: 400 });
    if (subtotal < Number(row.min_subtotal || 0)) {
      throw Object.assign(new Error('COUPON_MIN_SUBTOTAL'), { status: 400, minSubtotal: Number(row.min_subtotal || 0) });
    }
    return row;
  };

  // Prices are resolved by the same engine as every other selling surface.
  // `forOrder` adds row-level coupon locking and compliance authorisation.
  const priceCart = async (client, { lines, buyerId, channel, zoneCode, couponCode, forOrder = false }) => {
    const requested = (Array.isArray(lines) ? lines : []).slice(0, 50);
    if (!requested.length) throw Object.assign(new Error('CART_EMPTY'), { status: 400 });
    const ids = [...new Set(requested.map((line) => String(line.productId)))];
    if (ids.some((id) => !uuid.safeParse(id).success)) throw Object.assign(new Error('INVALID_PRODUCT'), { status: 400 });
    const rows = (await client.query(`SELECT p.id,p.sku,p.name,p.name_en,p.main_image,p.active,p.status,p.can_sell,
        COALESCE((SELECT stock.available FROM vw_sellable_stock_by_product stock WHERE stock.product_id=p.id),0) AS available,
        EXISTS (SELECT 1 FROM vw_noncompliant_products nc WHERE nc.product_id=p.id) AS noncompliant
      FROM products p WHERE p.id = ANY($1::uuid[])`, [ids])).rows;
    const byId = new Map(rows.map((row) => [String(row.id), row]));
    // Pack selection is resolved from published product data on the server.
    // Stock and compliance stay product-level; these rows only identify and
    // price the presentation the buyer chose.
    const [variantRows, unitRows] = await Promise.all([
      client.query(`SELECT id,product_id,sku,name,name_en,short_name,image_url,sale_price
        FROM product_variants
        WHERE product_id=ANY($1::uuid[]) AND active=true AND status='active'
          AND sale_price IS NOT NULL AND sale_price>=0`, [ids]),
      client.query(`SELECT id,product_id,unit_code,unit_label,is_base_unit,conversion_to_base
        FROM product_units
        WHERE product_id=ANY($1::uuid[]) AND allow_sale=true AND conversion_to_base=1`, [ids]),
    ]);
    const variantById = new Map(variantRows.rows.map((row) => [String(row.id), row]));
    const unitById = new Map(unitRows.rows.map((row) => [String(row.id), row]));
    const priceListId = channel?.price_list_id || await defaultChannelPriceListId(client);
    const priced = [];
    for (const line of requested) {
      const quantity = Math.trunc(Number(line.quantity));
      if (!Number.isFinite(quantity) || quantity < 1 || quantity > 9999) {
        throw Object.assign(new Error('INVALID_QUANTITY'), { status: 400 });
      }
      const product = byId.get(String(line.productId));
      if (!product || !product.active || product.status !== 'active' || !product.can_sell) {
        throw Object.assign(new Error('PRODUCT_NOT_AVAILABLE'), { status: 409, productId: line.productId });
      }
      if (product.noncompliant) {
        throw Object.assign(new Error('PRODUCT_NOT_COMPLIANT'), { status: 409, productId: line.productId });
      }
      const selectedVariant = line.variantId ? variantById.get(String(line.variantId)) : null;
      if (line.variantId && (!selectedVariant || String(selectedVariant.product_id) !== String(product.id))) {
        throw Object.assign(new Error('VARIANT_NOT_AVAILABLE'), { status: 409, productId: line.productId });
      }
      const selectedUnit = line.unitId ? unitById.get(String(line.unitId)) : null;
      if (line.unitId && (!selectedUnit || String(selectedUnit.product_id) !== String(product.id))) {
        throw Object.assign(new Error('UNIT_NOT_AVAILABLE'), { status: 409, productId: line.productId });
      }
      const available = Number(product.available || 0);
      if (available < quantity) {
        throw Object.assign(new Error('INSUFFICIENT_STOCK'), { status: 409, productId: line.productId, available });
      }
      const resolved = await resolveSalePrice(client, {
        productId: product.id, buyerId, quantity, priceListId,
      });
      if (!resolved) throw Object.assign(new Error('PRICE_NOT_CONFIGURED'), { status: 409, productId: line.productId });
      // An explicit, active variant price is used only at the base/legacy tier
      // of the shared pricing engine. Organisation, quantity-tier and channel
      // prices keep their existing priority, so pack selection never bypasses
      // negotiated pricing.
      const variantPrice = selectedVariant ? Number(selectedVariant.sale_price) : null;
      const useVariantPrice = Boolean(selectedVariant)
        && ['base_price', 'legacy_price'].includes(String(resolved.source))
        && Number.isFinite(variantPrice) && variantPrice > 0;
      const unitPrice = round(useVariantPrice ? variantPrice : resolved.unitPrice);
      const offer = await bestOfferDiscount(client, {
        productId: product.id, buyerId, quantity, unitPrice,
      });
      const lineTotal = round(Math.max(0, unitPrice * quantity - Number(offer.discount || 0)));
      priced.push({
        productId: product.id,
        sku: selectedVariant?.sku || product.sku,
        name: selectedVariant?.name || product.name,
        nameEn: selectedVariant?.name_en || product.name_en,
        image: selectedVariant?.image_url || product.main_image,
        variantId: selectedVariant?.id || null,
        variantSku: selectedVariant?.sku || null,
        variantName: selectedVariant?.name || null,
        unitId: selectedUnit?.id || null,
        unitLabel: selectedUnit?.unit_label || null,
        packLabel: selectedVariant?.short_name || selectedUnit?.unit_label || null,
        quantity,
        available,
        unitPrice,
        discount: round(offer.discount || 0),
        offerName: offer.offerName || '',
        priceSource: useVariantPrice ? 'variant_price' : resolved.source,
        lineTotal,
      });
    }
    const subtotal = round(priced.reduce((sum, line) => sum + line.lineTotal, 0));
    if (forOrder) {
      await assertProductsCompliant(client, priced.map((line) => line.productId), { requireAuthorization: true });
    }
    const coupon = await findCoupon(client, couponCode, subtotal, { lock: forOrder });
    const discountTotal = couponDiscount(coupon, subtotal);
    const zone = await zoneFor(zoneCode, { required: false });
    const deliveryFee = !zone ? 0 : (zone.free_over !== null && subtotal >= Number(zone.free_over) ? 0 : Number(zone.fee || 0));
    const total = round(Math.max(0, subtotal - discountTotal + deliveryFee));
    return {
      lines: priced,
      subtotal,
      discountTotal,
      deliveryFee,
      total,
      currency: publicChannel(channel).currency,
      coupon: coupon ? { id: coupon.id, code: coupon.code, kind: coupon.kind, value: Number(coupon.value), discount: discountTotal } : null,
      zone: publicZone(zone),
    };
  };

  const publicOrder = (order, lines, events, extra = {}) => ({
    orderNo: order.order_no,
    trackingToken: extra.includeToken === false ? undefined : order.tracking_token,
    status: order.status,
    paymentMethod: order.payment_method,
    paymentStatus: order.payment_status,
    customerName: order.customer_name,
    customerPhone: order.customer_phone,
    customerEmail: order.customer_email,
    zoneCode: order.zone_code,
    zoneName: order.zone_name,
    city: order.city,
    address: order.address,
    notes: order.notes,
    subtotal: Number(order.subtotal),
    deliveryFee: Number(order.delivery_fee),
    discountTotal: Number(order.discount_total),
    total: Number(order.total),
    couponCode: order.coupon_code,
    currency: order.currency,
    createdAt: order.created_at,
    updatedAt: order.updated_at,
    salesOrderId: extra.includeSalesOrder === false ? undefined : order.sales_order_id,
    lines: (lines || []).map((line) => ({
      productId: line.product_id,
      sku: line.sku,
      name: line.name,
      nameEn: line.name_en,
      image: line.image,
      variantId: line.variant_id || null,
      variantSku: line.variant_sku || null,
      variantName: line.variant_name || null,
      unitId: line.unit_id || null,
      unitLabel: line.unit_label || null,
      packLabel: line.pack_label || line.unit_label || line.variant_name || null,
      unitPrice: Number(line.unit_price),
      quantity: Number(line.quantity),
      lineTotal: Number(line.line_total),
    })),
    events: (events || []).map((event) => ({
      status: event.status,
      note: event.note,
      createdAt: event.created_at,
    })),
    paymentInstructions: extra.paymentInstructions || null,
  });

  const orderByNo = async (orderNo) => (await query(
    'SELECT * FROM store_orders WHERE upper(order_no)=upper($1)', [text(orderNo).trim().slice(0, 60)]
  )).rows[0] || null;

  const canAccessOrder = (req, order, token) => {
    if (!order) return false;
    if (token && token === order.tracking_token) return true;
    if (req.user && ['admin', 'sales'].includes(req.user.role)) return true;
    return Boolean(req.user && order.buyer_user_id && String(req.user.sub) === String(order.buyer_user_id));
  };

  // -------------------------------------------------------------------------
  // Public options and quote
  // -------------------------------------------------------------------------
  // Delivery selector in the global store shell. This is a read-only list of
  // active zones; the authoritative fee/ETA is always recalculated on checkout.
  app.get('/api/store/delivery-zones', guarded(async (_req, res) => {
    const zones = (await query('SELECT * FROM store_delivery_zones WHERE active=true ORDER BY sort_order,code')).rows;
    res.json({ zones: zones.map(publicZone) });
  }));

  app.get('/api/store/checkout/options', guarded(async (req, res) => {
    const channel = await channelFor(req);
    const zones = (await query('SELECT * FROM store_delivery_zones WHERE active=true ORDER BY sort_order,code')).rows;
    const details = await bankDetails();
    const flags = await settingValues(['cod_enabled', 'bank_transfer_enabled']);
    const currency = publicChannel(channel).currency;
    res.json({
      currency,
      channel: publicChannel(channel),
      zones: zones.map(publicZone),
      paymentMethods: [
        { code: 'cash_on_delivery', name: 'الدفع عند الاستلام', nameEn: 'Cash on delivery', enabled: flags.cod_enabled !== false },
        { code: 'bank_transfer', name: 'تحويل بنكي', nameEn: 'Bank transfer', enabled: flags.bank_transfer_enabled !== false, details },
      ],
      couponsEnabled: true,
    });
  }));

  const quoteSchema = z.object({
    channelCode: z.string().trim().max(40).optional(),
    zoneCode: z.string().trim().max(40).optional(),
    couponCode: z.string().trim().max(40).optional(),
    lines: z.array(z.object({
      productId: z.string().uuid(),
      quantity: z.number().int().positive().max(9999),
      variantId: z.string().uuid().optional(),
      unitId: z.string().uuid().optional(),
    }).strict()).min(1).max(50),
  }).strict();

  app.post('/api/store/checkout/quote', optionalAuth, guarded(async (req, res) => {
    if (limited(`quote:${ipOf(req)}`, 120, 10 * 60_000)) return fail(res, 429, 'CHECKOUT_RATE_LIMITED');
    const parsed = quoteSchema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'INVALID_CHECKOUT_QUOTE');
    const channel = await channelFor(req);
    const buyerId = req.user ? (await query(
      'SELECT organization_id FROM user_organizations WHERE user_id=$1 ORDER BY organization_id LIMIT 1',
      [req.user.sub]
    )).rows[0]?.organization_id || null : null;
    const quote = await priceCart({ query }, {
      lines: parsed.data.lines,
      buyerId,
      channel,
      zoneCode: parsed.data.zoneCode,
      couponCode: parsed.data.couponCode,
    });
    res.json({ ...quote, organizationId: buyerId });
  }));

  // -------------------------------------------------------------------------
  // Place an order (guest or signed-in buyer)
  // -------------------------------------------------------------------------
  const checkoutSchema = quoteSchema.extend({
    customerName: z.string().trim().min(2).max(120),
    customerPhone: z.string().trim().min(6).max(30),
    customerEmail: z.string().trim().max(160).optional().or(z.literal('')),
    zoneCode: z.string().trim().min(1).max(40),
    city: z.string().trim().min(2).max(80),
    address: z.string().trim().min(5).max(300),
    notes: z.string().trim().max(500).optional().or(z.literal('')),
    paymentMethod: z.enum(['cash_on_delivery', 'bank_transfer']),
    locale: z.enum(['ar', 'en']).optional(),
  }).strict();

  app.post('/api/store/checkout', auth, allow('buyer', 'admin'), guarded(async (req, res) => {
    if (limited(`place:${ipOf(req)}`, 12, 10 * 60_000)) return fail(res, 429, 'CHECKOUT_RATE_LIMITED');
    const parsed = checkoutSchema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'INVALID_CHECKOUT');
    if (!validPhone(parsed.data.customerPhone)) return fail(res, 400, 'INVALID_PHONE');
    if (!validEmail(parsed.data.customerEmail)) return fail(res, 400, 'INVALID_EMAIL');
    const channel = await channelFor(req);
    const flags = await settingValues(['cod_enabled', 'bank_transfer_enabled']);
    if (parsed.data.paymentMethod === 'cash_on_delivery' && flags.cod_enabled === false) return fail(res, 409, 'PAYMENT_METHOD_DISABLED');
    if (parsed.data.paymentMethod === 'bank_transfer' && flags.bank_transfer_enabled === false) return fail(res, 409, 'PAYMENT_METHOD_DISABLED');
    const idem = text(req.get('Idempotency-Key')).trim().slice(0, 200);
    const requestHash = createHash('sha256')
      .update(JSON.stringify({ user: req.user?.sub || null, ...parsed.data })).digest('hex');

    if (idem) {
      const prior = (await query('SELECT * FROM idempotency_keys WHERE key=$1 AND scope=$2', [idem, 'store_checkout'])).rows[0];
      if (prior && new Date(prior.expires_at).getTime() > Date.now()) {
        if (prior.request_hash !== requestHash) return fail(res, 409, 'IDEMPOTENCY_KEY_REUSED');
        if (prior.status === 'done') return res.status(200).json(prior.response);
        if (prior.status === 'in_progress') return fail(res, 409, 'REQUEST_IN_PROGRESS');
      }
    }

    try {
      const created = await withTransaction(async (client) => {
        if (idem) {
          const claimed = (await client.query(
            "INSERT INTO idempotency_keys(key,scope,request_hash,status) VALUES($1,$2,$3,'in_progress') ON CONFLICT(key) DO NOTHING RETURNING key",
            [idem, 'store_checkout', requestHash]
          )).rows[0];
          if (!claimed) {
            const prior = (await client.query('SELECT * FROM idempotency_keys WHERE key=$1 AND scope=$2 FOR UPDATE', [idem, 'store_checkout'])).rows[0];
            if (prior && new Date(prior.expires_at).getTime() > Date.now()) {
              if (prior.request_hash !== requestHash) throw Object.assign(new Error('IDEMPOTENCY_KEY_REUSED'), { status: 409 });
              if (prior.status === 'done') return { __replay: prior.response };
              throw Object.assign(new Error('REQUEST_IN_PROGRESS'), { status: 409 });
            }
            await client.query("UPDATE idempotency_keys SET scope=$2,request_hash=$3,status='in_progress',response=NULL,created_at=now(),expires_at=now()+interval '24 hours' WHERE key=$1", [idem, 'store_checkout', requestHash]);
          }
        }
        const buyerId = req.user ? (await client.query(
          'SELECT organization_id FROM user_organizations WHERE user_id=$1 ORDER BY organization_id LIMIT 1',
          [req.user.sub]
        )).rows[0]?.organization_id || null : null;
        const zone = await zoneFor(parsed.data.zoneCode, { required: true });
        const quote = await priceCart(client, {
          lines: parsed.data.lines,
          buyerId,
          channel,
          zoneCode: zone.code,
          couponCode: parsed.data.couponCode,
          forOrder: true,
        });
        const orderNo = `MN-${new Date().toISOString().slice(2, 10).replace(/-/g, '')}-${randomUUID().slice(0, 5).toUpperCase()}`;
        const trackingToken = randomUUID().replace(/-/g, '');
        const paymentStatus = parsed.data.paymentMethod === 'bank_transfer' ? 'awaiting_payment' : 'unpaid';
        const header = (await client.query(`INSERT INTO store_orders
          (order_no,tracking_token,channel_code,buyer_user_id,organization_id,customer_name,customer_phone,customer_email,
           zone_code,zone_name,city,address,notes,payment_method,payment_status,status,subtotal,delivery_fee,discount_total,
           total,coupon_code,currency,locale)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,'placed',$16,$17,$18,$19,$20,$21,$22)
          RETURNING *`, [
          orderNo, trackingToken, publicChannel(channel).code, req.user?.sub || null, buyerId,
          parsed.data.customerName, parsed.data.customerPhone, parsed.data.customerEmail || null,
          zone.code, zone.name, parsed.data.city, parsed.data.address, parsed.data.notes || null,
          parsed.data.paymentMethod, paymentStatus, quote.subtotal, quote.deliveryFee, quote.discountTotal,
          quote.total, quote.coupon?.code || null, quote.currency, parsed.data.locale || publicChannel(channel).locale,
        ])).rows[0];
        const lines = [];
        for (const line of quote.lines) {
          const inserted = (await client.query(`INSERT INTO store_order_lines
            (order_id,product_id,sku,name,name_en,image,unit_price,quantity,line_total,
             variant_id,variant_sku,variant_name,unit_id,unit_label,pack_label)
            VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING *`, [
            header.id, line.productId, line.sku, line.name, line.nameEn || null, line.image || null,
            line.unitPrice, line.quantity, line.lineTotal,
            line.variantId || null, line.variantSku || null, line.variantName || null,
            line.unitId || null, line.unitLabel || null, line.packLabel || null,
          ])).rows[0];
          lines.push(inserted);
        }
        if (quote.coupon) {
          await client.query('UPDATE store_coupons SET used_count=used_count+1,updated_at=now() WHERE id=$1', [quote.coupon.id]);
        }
        await client.query(`INSERT INTO store_order_events(order_id,status,note,actor_id)
          VALUES($1,'placed',$2,$3)`, [
          header.id,
          parsed.data.locale === 'en' ? 'Order received from the web store.' : 'تم استلام الطلب من المتجر الإلكتروني.',
          req.user?.sub || null,
        ]);
        if (req.user?.sub) {
          await client.query(`INSERT INTO audit_events(actor_id,action,entity_type,entity_id,metadata)
            VALUES($1,'store_order_placed','store_order',$2,$3)`, [
            req.user.sub, header.id, { orderNo, total: quote.total, lines: lines.length, channel: publicChannel(channel).code },
          ]);
        }
        const result = { order: publicOrder(header, lines, [{ status: 'placed', note: null, created_at: header.created_at }]), trackingToken };
        if (idem) await client.query("UPDATE idempotency_keys SET status='done',response=$2 WHERE key=$1", [idem, JSON.stringify(result)]);
        return result;
      });
      if (created.__replay) return res.status(200).json(created.__replay);
      observeBusiness('storeOrdersPlaced');
      res.status(201).json(created);
    } catch (e) {
      if (idem) await query("UPDATE idempotency_keys SET status='failed' WHERE key=$1 AND status='in_progress'", [idem]).catch(() => {});
      if (e?.status) return fail(res, e.status, e.message);
      if (e?.code && typeof e.code === 'string' && /^[A-Z_]+$/.test(e.code)) return fail(res, 409, e.code);
      throw e;
    }
  }));

  // -------------------------------------------------------------------------
  // Guest tracking and buyer order history
  // -------------------------------------------------------------------------
  const lookupSchema = z.object({
    orderNo: z.string().trim().min(3).max(60),
    phone: z.string().trim().min(6).max(30),
  }).strict();

  app.post('/api/store/orders/lookup', guarded(async (req, res) => {
    if (limited(`lookup:${ipOf(req)}`, 30, 10 * 60_000)) return fail(res, 429, 'LOOKUP_RATE_LIMITED');
    const parsed = lookupSchema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'INVALID_LOOKUP');
    const order = await orderByNo(parsed.data.orderNo);
    const phone = normalizePhone(parsed.data.phone);
    if (!order || normalizePhone(order.customer_phone) !== phone) return fail(res, 404, 'ORDER_NOT_FOUND');
    res.json({ orderNo: order.order_no, trackingToken: order.tracking_token, status: order.status });
  }));

  app.get('/api/store/orders/:orderNo', optionalAuth, guarded(async (req, res) => {
    const order = await orderByNo(req.params.orderNo);
    const token = text(req.query.token).trim();
    if (!canAccessOrder(req, order, token)) return fail(res, 404, 'ORDER_NOT_FOUND');
    const lines = (await query('SELECT * FROM store_order_lines WHERE order_id=$1 ORDER BY created_at,id', [order.id])).rows;
    const events = (await query('SELECT status,note,created_at FROM store_order_events WHERE order_id=$1 ORDER BY created_at,id', [order.id])).rows;
    const instructions = order.payment_method === 'bank_transfer' ? await bankDetails() : null;
    res.json({ order: publicOrder(order, lines, events, { paymentInstructions: instructions, includeToken: Boolean(token) }) });
  }));

  app.get('/api/store/my-orders', auth, allow('buyer', 'admin'), guarded(async (req, res) => {
    const limit = Math.min(Math.max(Number(req.query.limit) || 30, 1), 100);
    const offset = Math.max(Number(req.query.offset) || 0, 0);
    const rows = (await query(`SELECT so.*, (SELECT count(*)::int FROM store_order_lines l WHERE l.order_id=so.id) AS line_count
      FROM store_orders so
      WHERE ($2::boolean OR so.buyer_user_id=$1::uuid)
      ORDER BY so.created_at DESC LIMIT $3 OFFSET $4`,
    [req.user.sub, req.user.role === 'admin', limit, offset])).rows;
    res.json({
      items: rows.map((row) => ({
        orderNo: row.order_no,
        trackingToken: row.tracking_token,
        status: row.status,
        paymentMethod: row.payment_method,
        paymentStatus: row.payment_status,
        total: Number(row.total),
        currency: row.currency,
        lineCount: Number(row.line_count || 0),
        createdAt: row.created_at,
        zoneName: row.zone_name,
      })),
      limit,
      offset,
    });
  }));

  app.post('/api/store/orders/:orderNo/cancel', optionalAuth, guarded(async (req, res) => {
    const order = await orderByNo(req.params.orderNo);
    const token = text(req.body?.token || req.query.token).trim();
    if (!canAccessOrder(req, order, token)) return fail(res, 404, 'ORDER_NOT_FOUND');
    if (!['placed', 'confirmed'].includes(order.status)) return fail(res, 409, 'ORDER_NOT_CANCELLABLE');
    const updated = await withTransaction(async (client) => {
      const locked = (await client.query('SELECT * FROM store_orders WHERE id=$1 FOR UPDATE', [order.id])).rows[0];
      if (!['placed', 'confirmed'].includes(locked.status)) throw Object.assign(new Error('ORDER_NOT_CANCELLABLE'), { status: 409 });
      if (locked.sales_order_id) {
        const sales = (await client.query('SELECT id,status FROM sales_orders WHERE id=$1 FOR UPDATE', [locked.sales_order_id])).rows[0];
        if (sales && ['submitted', 'confirmed'].includes(sales.status)) {
          const held = await client.query('SELECT warehouse_id,batch_id,quantity FROM sales_order_reservations WHERE order_id=$1', [sales.id]);
          for (const row of held.rows) {
            await client.query('UPDATE stock_balances SET reserved=GREATEST(0,reserved-$3) WHERE warehouse_id=$1 AND batch_id=$2', [row.warehouse_id, row.batch_id, row.quantity]);
          }
          await client.query('DELETE FROM sales_order_reservations WHERE order_id=$1', [sales.id]);
          await client.query("UPDATE sales_orders SET status='cancelled' WHERE id=$1", [sales.id]);
        }
      }
      const result = (await client.query("UPDATE store_orders SET status='cancelled',updated_at=now() WHERE id=$1 RETURNING *", [locked.id])).rows[0];
      await client.query(`INSERT INTO store_order_events(order_id,status,note,actor_id) VALUES($1,'cancelled',$2,$3)`, [
        locked.id, text(req.body?.reason).trim().slice(0, 300) || 'أُلغي الطلب من المتجر.', req.user?.sub || null,
      ]);
      return result;
    });
    observeBusiness('storeOrdersCancelled');
    res.json({ order: publicOrder(updated, [], [{ status: 'cancelled', note: null, created_at: new Date() }], { includeToken: Boolean(token) }) });
  }));

  // -------------------------------------------------------------------------
  // Saved addresses (signed-in buyers)
  // -------------------------------------------------------------------------
  const addressSchema = z.object({
    label: z.string().trim().max(60).optional().or(z.literal('')),
    recipientName: z.string().trim().min(2).max(120),
    phone: z.string().trim().min(6).max(30),
    zoneCode: z.string().trim().min(1).max(40),
    city: z.string().trim().min(2).max(80),
    address: z.string().trim().min(5).max(300),
    isDefault: z.boolean().optional(),
  }).strict();

  app.get('/api/store/addresses', auth, allow('buyer', 'admin'), guarded(async (req, res) => {
    const items = (await query(`SELECT id,label,recipient_name,phone,zone_code,city,address,is_default,created_at
      FROM store_addresses WHERE user_id=$1 ORDER BY is_default DESC,created_at DESC`, [req.user.sub])).rows;
    res.json({ items });
  }));

  app.post('/api/store/addresses', auth, allow('buyer', 'admin'), guarded(async (req, res) => {
    const parsed = addressSchema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'INVALID_ADDRESS');
    if (!validPhone(parsed.data.phone)) return fail(res, 400, 'INVALID_PHONE');
    const zone = await zoneFor(parsed.data.zoneCode, { required: true });
    const created = await withTransaction(async (client) => {
      const count = (await client.query('SELECT count(*)::int AS n FROM store_addresses WHERE user_id=$1', [req.user.sub])).rows[0].n;
      if (count >= 10) throw Object.assign(new Error('ADDRESS_LIMIT_REACHED'), { status: 409 });
      const makeDefault = parsed.data.isDefault === true || count === 0;
      if (makeDefault) await client.query('UPDATE store_addresses SET is_default=false WHERE user_id=$1', [req.user.sub]);
      return (await client.query(`INSERT INTO store_addresses(user_id,label,recipient_name,phone,zone_code,city,address,is_default)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`, [
        req.user.sub, parsed.data.label || null, parsed.data.recipientName, parsed.data.phone,
        zone.code, parsed.data.city, parsed.data.address, makeDefault,
      ])).rows[0];
    });
    res.status(201).json({ item: created });
  }));

  app.post('/api/store/addresses/:id/default', auth, allow('buyer', 'admin'), guarded(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return fail(res, 400, 'INVALID_ADDRESS_ID');
    const updated = await withTransaction(async (client) => {
      const address = (await client.query('SELECT id FROM store_addresses WHERE id=$1 AND user_id=$2 FOR UPDATE', [req.params.id, req.user.sub])).rows[0];
      if (!address) throw Object.assign(new Error('ADDRESS_NOT_FOUND'), { status: 404 });
      await client.query('UPDATE store_addresses SET is_default=false WHERE user_id=$1', [req.user.sub]);
      return (await client.query('UPDATE store_addresses SET is_default=true,updated_at=now() WHERE id=$1 RETURNING *', [address.id])).rows[0];
    });
    res.json({ item: updated });
  }));

  app.delete('/api/store/addresses/:id', auth, allow('buyer', 'admin'), guarded(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return fail(res, 400, 'INVALID_ADDRESS_ID');
    const deleted = await withTransaction(async (client) => {
      const row = (await client.query('DELETE FROM store_addresses WHERE id=$1 AND user_id=$2 RETURNING id,is_default', [req.params.id, req.user.sub])).rows[0];
      if (!row) throw Object.assign(new Error('ADDRESS_NOT_FOUND'), { status: 404 });
      if (row.is_default) {
        const next = (await client.query('SELECT id FROM store_addresses WHERE user_id=$1 ORDER BY created_at DESC LIMIT 1', [req.user.sub])).rows[0];
        if (next) await client.query('UPDATE store_addresses SET is_default=true WHERE id=$1', [next.id]);
      }
      return row;
    });
    res.json({ deleted: true, id: deleted.id });
  }));

  // -------------------------------------------------------------------------
  // Admin queue
  // -------------------------------------------------------------------------
  app.get('/api/admin/store-orders', auth, allow('admin', 'sales'), guarded(async (req, res) => {
    const status = orderStatuses.includes(String(req.query.status)) ? String(req.query.status) : null;
    const q = text(req.query.q).trim().slice(0, 80);
    const like = q ? `%${q}%` : null;
    const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 100);
    const offset = Math.max(Number(req.query.offset) || 0, 0);
    const where = `WHERE ($1::text IS NULL OR so.status=$1)
      AND ($2::text IS NULL OR so.order_no ILIKE $2 OR so.customer_name ILIKE $2 OR so.customer_phone ILIKE $2)`;
    const total = (await query(`SELECT count(*)::int AS n FROM store_orders so ${where}`, [status, like])).rows[0].n;
    const items = (await query(`SELECT so.id,so.order_no,so.customer_name,so.customer_phone,so.customer_email,
        so.zone_name,so.city,so.status,so.payment_method,so.payment_status,so.total,so.currency,so.coupon_code,
        so.sales_order_id,so.created_at,
        (SELECT count(*)::int FROM store_order_lines l WHERE l.order_id=so.id) AS line_count
      FROM store_orders so ${where}
      ORDER BY so.created_at DESC LIMIT $3 OFFSET $4`, [status, like, limit, offset])).rows;
    res.json({ items, total: Number(total), limit, offset });
  }));

  app.get('/api/admin/store-orders/:id', auth, allow('admin', 'sales'), guarded(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return fail(res, 400, 'INVALID_ORDER_ID');
    const order = (await query('SELECT * FROM store_orders WHERE id=$1', [req.params.id])).rows[0];
    if (!order) return fail(res, 404, 'ORDER_NOT_FOUND');
    const lines = (await query('SELECT * FROM store_order_lines WHERE order_id=$1 ORDER BY created_at,id', [order.id])).rows;
    const events = (await query('SELECT status,note,created_at FROM store_order_events WHERE order_id=$1 ORDER BY created_at,id', [order.id])).rows;
    res.json({ order, lines, events });
  }));

  app.post('/api/admin/store-orders/:id/status', auth, allow('admin', 'sales'), guarded(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return fail(res, 400, 'INVALID_ORDER_ID');
    const parsed = z.object({
      status: z.enum(orderStatuses),
      note: z.string().trim().max(300).optional().or(z.literal('')),
      paymentStatus: z.enum(paymentStatuses).optional(),
    }).strict().safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'INVALID_STATUS_UPDATE');
    const updated = await withTransaction(async (client) => {
      const order = (await client.query('SELECT * FROM store_orders WHERE id=$1 FOR UPDATE', [req.params.id])).rows[0];
      if (!order) throw Object.assign(new Error('ORDER_NOT_FOUND'), { status: 404 });
      if (order.status === parsed.data.status) throw Object.assign(new Error('STATUS_UNCHANGED'), { status: 409 });
      if (!transitions[order.status]?.includes(parsed.data.status)) {
        throw Object.assign(new Error('INVALID_ORDER_TRANSITION'), { status: 409 });
      }
      if (parsed.data.status === 'cancelled' && order.sales_order_id) {
        const sales = (await client.query('SELECT id,status FROM sales_orders WHERE id=$1 FOR UPDATE', [order.sales_order_id])).rows[0];
        if (sales && ['submitted', 'confirmed'].includes(sales.status)) {
          const held = await client.query('SELECT warehouse_id,batch_id,quantity FROM sales_order_reservations WHERE order_id=$1', [sales.id]);
          for (const row of held.rows) {
            await client.query('UPDATE stock_balances SET reserved=GREATEST(0,reserved-$3) WHERE warehouse_id=$1 AND batch_id=$2', [row.warehouse_id, row.batch_id, row.quantity]);
          }
          await client.query('DELETE FROM sales_order_reservations WHERE order_id=$1', [sales.id]);
          await client.query("UPDATE sales_orders SET status='cancelled' WHERE id=$1", [sales.id]);
        }
      }
      let paymentStatus = parsed.data.paymentStatus || order.payment_status;
      if (!parsed.data.paymentStatus && parsed.data.status === 'delivered' && order.payment_method === 'cash_on_delivery' && order.payment_status === 'unpaid') {
        paymentStatus = 'paid';
      }
      const result = (await client.query(`UPDATE store_orders SET status=$2,payment_status=$3,updated_at=now()
        WHERE id=$1 RETURNING *`, [order.id, parsed.data.status, paymentStatus])).rows[0];
      await client.query(`INSERT INTO store_order_events(order_id,status,note,actor_id) VALUES($1,$2,$3,$4)`, [
        order.id, parsed.data.status, parsed.data.note || null, req.user.sub,
      ]);
      await client.query(`INSERT INTO audit_events(actor_id,action,entity_type,entity_id,metadata)
        VALUES($1,'store_order_status_changed','store_order',$2,$3)`, [
        req.user.sub, order.id, { from: order.status, to: parsed.data.status, paymentStatus },
      ]);
      return result;
    });
    res.json({ order: updated });
  }));

  app.post('/api/admin/store-orders/:id/convert', auth, allow('admin'), guarded(async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return fail(res, 400, 'INVALID_ORDER_ID');
    const parsed = z.object({ organizationId: z.string().uuid(), warehouseId: z.string().uuid() }).strict().safeParse(req.body);
    if (!parsed.success) return fail(res, 400, 'INVALID_CONVERSION');
    const result = await withTransaction(async (client) => {
      const order = (await client.query('SELECT * FROM store_orders WHERE id=$1 FOR UPDATE', [req.params.id])).rows[0];
      if (!order) throw Object.assign(new Error('ORDER_NOT_FOUND'), { status: 404 });
      if (order.sales_order_id) throw Object.assign(new Error('ORDER_ALREADY_CONVERTED'), { status: 409 });
      if (order.status === 'cancelled') throw Object.assign(new Error('ORDER_CANCELLED'), { status: 409 });
      const org = (await client.query('SELECT id FROM organizations WHERE id=$1 AND active=true', [parsed.data.organizationId])).rows[0];
      if (!org) throw Object.assign(new Error('ORGANIZATION_NOT_FOUND'), { status: 404 });
      const warehouse = (await client.query('SELECT id FROM warehouses WHERE id=$1 AND active=true', [parsed.data.warehouseId])).rows[0];
      if (!warehouse) throw Object.assign(new Error('WAREHOUSE_NOT_FOUND'), { status: 404 });
      const lines = (await client.query('SELECT * FROM store_order_lines WHERE order_id=$1 ORDER BY created_at,id', [order.id])).rows;
      if (!lines.length) throw Object.assign(new Error('ORDER_LINES_REQUIRED'), { status: 409 });
      await assertProductsCompliant(client, lines.map((line) => line.product_id), { requireAuthorization: true });
      const salesNo = `SO-${Date.now()}-${randomUUID().slice(0, 8).toUpperCase()}`;
      const sales = (await client.query(`INSERT INTO sales_orders(order_no,buyer_id,tenant_id,warehouse_id,status,created_by,payment_status)
        VALUES($1,$2,$2,$3,'submitted',$4,$5) RETURNING id,order_no,status`, [
        salesNo, org.id, warehouse.id, req.user.sub,
        order.payment_method === 'bank_transfer' ? 'awaiting_payment' : 'unpaid',
      ])).rows[0];
      await insertOrderLines(client, {
        kind: 'sale', orderId: sales.id, tenantId: org.id,
        lines: lines.map((line) => ({
          productId: line.product_id,
          enteredQuantity: Number(line.quantity),
          unitPrice: Number(line.unit_price),
          discount: round(Math.max(0, Number(line.unit_price) * Number(line.quantity) - Number(line.line_total))),
          priceNote: `store:${order.order_no}${line.variant_sku || line.pack_label || line.unit_label ? `|${line.variant_sku || line.pack_label || line.unit_label}` : ''}`,
        })),
      });
      await client.query('UPDATE store_orders SET sales_order_id=$2,updated_at=now() WHERE id=$1', [order.id, sales.id]);
      await client.query(`INSERT INTO store_order_events(order_id,status,note,actor_id) VALUES($1,$2,$3,$4)`, [
        order.id, order.status, `تم تحويل الطلب إلى أمر بيع ${sales.order_no}.`, req.user.sub,
      ]);
      await client.query(`INSERT INTO audit_events(actor_id,action,entity_type,entity_id,metadata)
        VALUES($1,'store_order_converted','store_order',$2,$3)`, [
        req.user.sub, order.id, { salesOrderId: sales.id, salesOrderNo: sales.order_no, organizationId: org.id },
      ]);
      return { salesOrderId: sales.id, salesOrderNo: sales.order_no, status: sales.status };
    });
    res.status(201).json(result);
  }));
}
