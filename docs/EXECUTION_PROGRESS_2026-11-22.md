# MEDNOVA Execution Progress — 2026-11-22

## Completed in this pass
- Re-ran the automated test suite: **240 passed, 0 failed, 0 skipped**.
- Checked shell syntax for `mednova-start.sh`, `mednova-stop.sh`, and `runtime-validation.sh`.
- Checked JavaScript syntax for selected browser/API security modules.
- Parsed all repository JSON files successfully.
- Updated Compose to pass the opt-in `ENABLE_DEMO_AUTH` flag to API service (default remains false).
- Hardened runtime smoke-test preflight: demo auth must be explicitly enabled temporarily for local smoke testing.
- Added `scripts/mednova-start.sh` to build/start Docker services and wait for API health/database readiness.
- Added `scripts/mednova-stop.sh` to stop services without deleting the PostgreSQL volume.
- Added `docs/LOCAL_RUNTIME_GUIDE.md` with startup, smoke-test, stop, and troubleshooting steps.

## Still blocked / not claimed as completed
- Dependency installation: npm network operation timed out.
- Web production build: not completed (Vite dependency unavailable).
- API TypeScript build: not completed (dependencies/types unavailable).
- Docker image build/start: not run; Docker CLI is absent in this execution environment.
- PostgreSQL migrations and live API integration tests: not run.
- Real UI workflow and Android packaging: not run.

## Reproduction on a machine with Docker
1. Copy `.env.example` to `.env` and replace the DB password and JWT secret.
2. Keep `ENABLE_DEMO_AUTH=false` for normal use.
3. Run `bash scripts/mednova-start.sh`.
4. Open the configured `WEB_PORT` (default 8080); API readiness is proxied through `/health`.
5. For smoke test only, set `ENABLE_DEMO_AUTH=true`, restart, run `bash scripts/runtime-validation.sh`, then set it back to false and restart.
6. Stop with `bash scripts/mednova-stop.sh` (database volume is retained).

