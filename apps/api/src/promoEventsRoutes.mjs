// Anonymous counters for published promotional blocks. This is a measurement
// surface only: it validates the promo code against a published snapshot, never
// accepts free-form text or identity, and never changes store data.
import { z } from 'zod';
import { observeBusiness } from './observability.mjs';

const bad = (code, status = 400) => Object.assign(new Error(code), { code, status });
const fail = (res, status, error) => res.status(status).json({ error });
const text = (value, fallback = '') => (value === null || value === undefined || value === '' ? fallback : String(value));

export function registerPromoEventsRoutes({ app, query, auth, allow }) {
  const guarded = (handler) => async (req, res, next) => {
    try { await handler(req, res, next); }
    catch (e) {
      if (!res.headersSent) return fail(res, Number(e?.status) || 500, e?.code || e?.message || 'PROMO_EVENT_FAILED');
    }
  };

  // Bounded per caller like telemetry; the global API limiter still applies.
  const attempts = new Map();
  const limited = (key) => {
    const now = Date.now();
    const entry = attempts.get(key);
    if (!entry || entry.until < now) { attempts.set(key, { count: 1, until: now + 5 * 60_000 }); return false; }
    entry.count += 1;
    if (attempts.size > 5000) for (const [k, v] of attempts) if (v.until < now) attempts.delete(k);
    return entry.count > 60;
  };
  const callerKey = (req) => String(req.ip || req.headers['x-forwarded-for'] || 'local').slice(0, 80);

  const input = z.object({
    channelCode: z.string().trim().regex(/^[A-Za-z0-9_-]{1,20}$/),
    pageSlug: z.string().trim().regex(/^[A-Za-z0-9_\/-]{0,120}$/),
    blockKey: z.string().trim().regex(/^[A-Za-z0-9_.:-]{1,80}$/),
    promoCode: z.string().trim().regex(/^[A-Za-z0-9_.:-]{1,60}$/),
    eventType: z.enum(['impression', 'click']),
  }).strict();

  app.post('/api/store/promo-events', guarded(async (req, res) => {
    if (limited(callerKey(req))) return fail(res, 429, 'TOO_MANY_EVENTS');
    const parsed = input.safeParse(req.body);
    if (!parsed.success) throw bad('INVALID_PROMO_EVENT');
    const { channelCode, pageSlug, blockKey, promoCode, eventType } = parsed.data;
    const channel = (await query('SELECT id FROM store_channels WHERE code=$1 AND active=true', [channelCode])).rows[0];
    if (!channel) throw bad('INVALID_CHANNEL');
    // Draft blocks must not be measurable: the code has to appear in the
    // currently published snapshot of a page visible to this channel.
    const published = (await query(`SELECT 1
      FROM page_publications pub
      JOIN store_pages p ON p.id=pub.page_id AND p.published_version=pub.version
      CROSS JOIN LATERAL jsonb_array_elements(
        CASE WHEN jsonb_typeof(pub.snapshot->'blocks')='array' THEN pub.snapshot->'blocks' ELSE '[]'::jsonb END) AS b
      WHERE ($1::uuid IS NULL OR p.channel_id IS NULL OR p.channel_id=$1::uuid)
        AND COALESCE(pub.snapshot->'page'->>'slug','')=$2
        AND (b->'config'->>'promoCode'=$3 OR b->>'code'=$3)
      LIMIT 1`, [channel.id, pageSlug, promoCode])).rowCount;
    if (!published) throw bad('PROMO_NOT_PUBLISHED', 404);
    await query(`INSERT INTO storefront_promo_events(channel_code,page_slug,block_key,promo_code,event_type)
      VALUES($1,$2,$3,$4,$5)`, [channelCode, pageSlug, blockKey, promoCode, eventType]);
    observeBusiness('promoEventsRecorded');
    res.status(201).json({ recorded: true });
  }));

  app.get('/api/admin/promo-metrics', auth, allow('admin', 'accountant'), guarded(async (req, res) => {
    const days = Math.min(Math.max(Number(req.query.days) || 30, 1), 90);
    const [summary, total, codes] = await Promise.all([
      query(`SELECT promo_code,event_type,channel_code,page_slug,count(*)::int AS count
        FROM storefront_promo_events WHERE created_at >= now() - ($1::int || ' days')::interval
        GROUP BY promo_code,event_type,channel_code,page_slug ORDER BY count DESC LIMIT 100`, [days]),
      query(`SELECT count(*)::int AS total FROM storefront_promo_events
        WHERE created_at >= now() - ($1::int || ' days')::interval`, [days]),
      query(`SELECT count(DISTINCT promo_code)::int AS codes FROM storefront_promo_events
        WHERE created_at >= now() - ($1::int || ' days')::interval`, [days]),
    ]);
    res.json({
      days,
      total: Number(total.rows[0]?.total || 0),
      codes: Number(codes.rows[0]?.codes || 0),
      summary: summary.rows.map((row) => ({ ...row, pageSlug: text(row.page_slug) })),
    });
  }));
}
