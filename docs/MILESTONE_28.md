# MEDNOVA — Milestone 28: API Database Integration Foundation

## Implemented
- PostgreSQL connection pool (`pg`) with connection timeout, pool size, optional TLS settings.
- Parameterized product search/list repository and transactional product creation repository.
- Warehouse listing repository.
- Database-aware health endpoint reports configured/connected/unavailable state.
- Protected DB API routes: product listing, admin-only product creation, warehouse listing.
- Versioned migration runner records `001_initial` in `schema_migrations` and applies the normalized schema to a fresh DB.
- Migration is opt-in: `AUTO_MIGRATE=true` on startup or admin endpoint with `ALLOW_API_MIGRATIONS=true`.
- Sample env file updated with database configuration.

## Routes
- `GET /health`
- `GET /api/db/products?search=&limit=&offset=` (JWT roles admin/warehouse/sales/buyer)
- `POST /api/db/products` (JWT admin role only)
- `GET /api/db/warehouses` (JWT admin/warehouse/sales)
- `POST /api/db/migrate` (admin JWT, additionally requires `ALLOW_API_MIGRATIONS=true`)

## Important limits
- This is integration groundwork; PostgreSQL has not been provisioned or started in this workspace.
- Database-backed routes cannot be live-verified without `DATABASE_URL` and installing dependencies.
- Demo login remains demo-only and role-token based. Production authentication, password hashing, warehouse scoping, audit coverage, and buyer organization isolation remain unfinished.
- `001_initial.sql` is for a fresh database. Back up and review before applying to existing deployments.
