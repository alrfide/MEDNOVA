#!/usr/bin/env bash
set -Eeuo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
if ! command -v docker >/dev/null 2>&1; then echo "Docker is required. Install and start Docker Desktop/Engine." >&2; exit 2; fi
docker compose version >/dev/null 2>&1 || { echo "Docker Compose plugin is required." >&2; exit 2; }
[[ -f .env ]] || { echo "Missing .env. Copy .env.example to .env and replace secrets." >&2; exit 2; }
if grep -Eq 'CHANGE_ME|replace-password|replace-with-a-random|ضع_' .env; then echo "Placeholder secrets remain in .env; replace them before startup." >&2; exit 2; fi
WEB_PORT_VALUE="${WEB_PORT:-$(grep -E '^WEB_PORT=' .env | tail -1 | cut -d= -f2)}"
WEB_PORT_VALUE="${WEB_PORT_VALUE:-8080}"
echo "Building and starting MEDNOVA services..."
docker compose up -d --build
for i in $(seq 1 45); do
  if curl -fsS "http://localhost:${WEB_PORT_VALUE}/health" >/tmp/mednova-health.json; then
    if grep -q '"database":"connected"' /tmp/mednova-health.json; then
      echo "MEDNOVA is ready. Open http://localhost:${WEB_PORT_VALUE}"
      exit 0
    fi
  fi
  sleep 2
done
docker compose ps
echo "Services started, but health/database readiness was not confirmed. Check: docker compose logs --tail=100" >&2
exit 1
