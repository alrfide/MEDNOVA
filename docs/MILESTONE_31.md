# Milestone 31 — Backend Production Hardening Foundation

## Implemented
- Production security response headers, including no-sniff, frame denial, no-referrer, restricted permissions, no-store, and HSTS when `NODE_ENV=production`.
- CORS allowlist parsed from `CORS_ORIGIN`; production is deny-by-default for unknown/missing browser origins.
- Process-local API request limiter and a stricter authentication limiter, with configurable thresholds (`API_RATE_LIMIT`, `AUTH_RATE_LIMIT`).
- Demo authentication and demo endpoints are opt-in (`ENABLE_DEMO_AUTH=true`) in non-production only; they are unavailable in production.
- JWT verification is restricted to HS256 and requires issuer `mednova-api`, audience `mednova`, a non-empty subject, and a role from the allowlist.
- Production startup refuses placeholder or too-short JWT secrets.
- Rate-limit bucket cleanup to bound stale entries under normal traffic.

## Configuration
Set `NODE_ENV=production`, a high-entropy JWT secret of at least 32 characters, explicit `CORS_ORIGIN`, and rate limit values. Demo endpoints remain disabled unless opted into in development.

## Limitations / remaining production work
- The rate limiter is in-memory and per-process. Use Redis or another shared store and edge/proxy limits for multi-instance deployments.
- The current demo login is still a role-selectable demo token, not a real user/password authentication service; it is opt-in and forbidden in production.
- No HTTPS is provisioned by this code; TLS must be configured at a trusted proxy/ingress.
- No CSRF flow is implemented (current auth uses bearer tokens); review any future cookie-based auth before enabling it.
- No password hashing/user lookup/session revocation database integration, MFA, security monitoring, or warehouse-scoped authorization has been implemented in this milestone.
- Build and runtime tests against live PostgreSQL/Docker are not verified in this environment.
