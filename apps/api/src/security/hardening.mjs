/** Lightweight API security helpers. The limiter is process-local; production deployments
 * should use a shared store (Redis) and enforce controls at the reverse proxy too. */
export function createRateLimiter({ windowMs = 60_000, max = 60, now = () => Date.now() } = {}) {
  const buckets = new Map();
  return function check(key) {
    const current = now();
    if (buckets.size > 5000) { for (const [k, v] of buckets) if (current - v.startedAt >= windowMs) buckets.delete(k); }
    let bucket = buckets.get(key);
    if (!bucket || current - bucket.startedAt >= windowMs) bucket = { startedAt: current, count: 0 };
    bucket.count += 1;
    buckets.set(key, bucket);
    return { allowed: bucket.count <= max, limit: max, remaining: Math.max(0, max - bucket.count), resetAt: bucket.startedAt + windowMs };
  };
}
export function normalizeAllowedOrigins(raw) {
  return String(raw || '').split(',').map(x => x.trim()).filter(Boolean);
}
export function isOriginAllowed(origin, allowlist, production = false) {
  if (!origin) return !production;
  if (allowlist.includes(origin)) return true;
  return !production && allowlist.length === 0;
}
export function demoAuthEnabled(env = process.env) {
  return env.NODE_ENV !== 'production' && env.ENABLE_DEMO_AUTH === 'true';
}
export function validateJwtClaims(payload, roles) {
  return Boolean(payload && typeof payload === 'object' && typeof payload.sub === 'string' && payload.sub.length > 0 && roles.includes(payload.role));
}
