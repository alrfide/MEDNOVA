# MEDNOVA Milestone 44 — Central audit reporting

## Implemented
- Protected audit API endpoints: `GET /api/db/audit` and `GET /api/db/audit/export` (admin/accountant).
- Filter support: date range, actor, action substring, entity type; list pagination capped at 100 rows.
- Export capped at 10,000 rows and returned as CSV.
- Joined actor display fields; sensitive metadata redacted recursively before response/export.
- Parameterized SQL values; validated UUID and date range; errors do not expose SQL.

## Limitations
- No live PostgreSQL execution available in this environment; SQL integration is unverified.
- Audit records are not cryptographically tamper-evident; this is not immutable/WORM storage.
- Export is capped at 10,000 rows. Large audit archives need background export.
