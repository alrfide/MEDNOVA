# MEDNOVA — Milestone 30: Runtime Validation Toolkit


## Goal
Turn the previously static Docker deployment setup into a repeatable runtime-validation procedure. This milestone adds a script that performs preflight checks, parses Compose configuration, builds images, starts services, checks web/API/database health, then uses the demo admin token to create a uniquely named smoke-test product and verifies it can be read back. The script shuts down services on exit while preserving the named database volume.

## Run on a machine with Docker
1. Install Docker Engine/Desktop with Compose v2.
2. Copy `.env.example` to `.env`, replace placeholder values, and use a strong random JWT secret and database password.
3. Run `./scripts/runtime-validation.sh`.

## What the script validates
- Docker CLI and Compose availability.
- `.env` existence and obvious placeholder secret detection.
- `docker compose config` parsing.
- Image build.
- Container startup.
- `/health-web` readiness.
- `/health` and `database=connected`.
- Demo admin token issuance.
- Database-backed product create and search/read-back.

## Safety
- Smoke-test product SKU is unique per run.
- `docker compose down` is executed at script exit; the PostgreSQL named volume is not removed.
- This uses the demo-login route and is not production authentication. Do not expose the demo API publicly.
- It does not delete the persistent database volume.

## Results in this environment
- Node.js v22.16.0 and npm 10.9.2 available.
- Full unit/domain test suite: 148 passed, 0 failed.
- Docker CLI: unavailable (`docker: command not found`).
- Docker Compose: unavailable.
- No Docker image build, service startup, live DB health, or HTTP smoke test was run here. Runtime checks remain pending on a Docker-capable host.
