# MEDNOVA Local Runtime Guide

## Requirements
- Docker Engine/Desktop running
- Docker Compose plugin
- Internet access on first image build (container dependencies are fetched)

## Setup
1. Copy `.env.example` to `.env`.
2. Replace `POSTGRES_PASSWORD` and `JWT_SECRET` with strong random secrets. Never commit `.env`.
3. Keep `ENABLE_DEMO_AUTH=false` for normal use.
4. Start from the project root with `bash scripts/mednova-start.sh`.
5. Open `http://localhost:8080` (or the port configured by `WEB_PORT`).
6. API health is proxied at `/health`; it must report `database: connected`.


## Smoke-test procedure
The smoke-test script uses demo login and therefore requires `ENABLE_DEMO_AUTH=true` temporarily in `.env` for local development. Demo authentication is disabled in production by code policy. After the test, restore `ENABLE_DEMO_AUTH=false` and restart services.

Run `bash scripts/runtime-validation.sh`. It builds, starts, waits for health, and attempts an API create/read-back smoke test. This script stops services at exit but preserves the database volume.

## Stop
Run `bash scripts/mednova-stop.sh`. The PostgreSQL volume is preserved.


## Troubleshooting
- `docker compose logs --tail=150 api web db`
- `docker compose ps`
- Dependency/image download failures require retrying with network access.
- Do not use demo authentication outside a local test environment.
- Back up PostgreSQL volume before upgrades or destructive changes.
