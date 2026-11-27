# Milestone 34 Test Results

Command: `npm test`

Result: **179 passed, 0 failed**.

New tests: 8.

Coverage includes transactional purchase receipt, purchase over-receipt rejection, FEFO sales allocation, insufficient-stock rollback path, paired warehouse transfer movements, payment approval and invoice balance protection, return restocking rules, and PostgreSQL adapter locking/guarded stock SQL.

Limitations: tests use a mocked transaction adapter. No live PostgreSQL instance, Docker runtime, HTTP endpoint, or end-to-end workflow was executed.
