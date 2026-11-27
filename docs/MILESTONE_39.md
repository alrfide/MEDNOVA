# MEDNOVA — Milestone 39: Real Notification Integration

## Delivered
- Added a browser API client with configurable `VITE_API_BASE_URL`, bearer-token authentication, JSON request handling, and surfaced HTTP error codes.
- Replaced the notification workspace's local-only path with an explicit server-connected mode while preserving a clearly separated local demo mode.
- Added JWT entry/connect flow and opt-in demo login through the existing `/auth/demo-login` endpoint (works only when server demo authentication is enabled and `JWT_SECRET` is configured).
- Connected notification listing, manual database scan, per-user read, and read-all actions to the existing PostgreSQL API.
- Added automatic browser refresh every 30 seconds while connected; polling stops when the component is unmounted or the connection is disabled.
- Added a server-side notification scanner that runs immediately on API startup and then on a bounded configurable interval when `DATABASE_URL` is configured. It can be disabled with `NOTIFICATION_SCHEDULER_ENABLED=false`.
- Added environment options `NOTIFICATION_SCHEDULER_ENABLED`, `NOTIFICATION_SCAN_INTERVAL_MS`, and `VITE_API_BASE_URL`.
- Removed internal notification access from the buyer navigation; buyer remains excluded by server role authorization.

## Configuration
- Set `DATABASE_URL` for PostgreSQL.
- Set a strong `JWT_SECRET` (at least 32 characters in production).
- Set `CORS_ORIGIN` to the deployed web origin in production.
- Set `VITE_API_BASE_URL` in the web build environment to the API origin.
- Demo login is development-only and requires `ENABLE_DEMO_AUTH=true`; it must not be enabled in production.
- Production sessions must be issued by a trusted authentication provider/API. The UI accepts a JWT but does not create production users or issue production tokens.

## Runtime behavior
- API scan default: every 5 minutes; accepted interval range is 1 minute to 24 hours.
- Browser refresh default: every 30 seconds while the notifications page is open and connected.
- Server scanner is disabled when no PostgreSQL connection pool exists.
- Browser polling is not Web Push; it requires the application to be open and connected.
- Notification read state remains per authenticated user and is stored in PostgreSQL.

## Verification
- `npm test`: 212 passed, 0 failed.
- `npm run build`: not completed because `vite` is not installed in this execution environment (`sh: vite: not found`).
- PostgreSQL live migration, scheduler execution, and authenticated HTTP integration were not run because no live database/API deployment is configured here.
