#!/usr/bin/env bash
set -Eeuo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
fail(){ echo "[FAIL] $*" >&2; exit 1; }
pass(){ echo "[PASS] $*"; }

command -v docker >/dev/null 2>&1 || fail "Docker CLI missing. Install Docker Engine/Desktop first."
docker compose version >/dev/null 2>&1 || fail "Docker Compose plugin missing."
[[ -f .env ]] || fail ".env missing. Copy .env.example to .env and set secrets."
# Guard obvious example secrets; users must replace these values.
grep -Eq 'CHANGE_ME|replace-password|replace-with-a-random|ضع_' .env && fail "Example/placeholder secret found in .env. Replace it before running."
pass "Docker and Compose are available; environment file has no obvious placeholders."
if ! grep -Eq "^ENABLE_DEMO_AUTH=true$" .env; then fail "Set ENABLE_DEMO_AUTH=true temporarily in .env for this local smoke test. It is disabled by default and must be reset to false afterward."; fi

docker compose config >/tmp/mednova-compose-config.yml || fail "Compose configuration invalid."
pass "Compose configuration parses."
docker compose build || fail "Image build failed."
pass "Images built successfully."
docker compose up -d || fail "Services failed to start."
cleanup(){ docker compose down >/dev/null 2>&1 || true; }
trap cleanup EXIT

wait_for(){ local url="$1" label="$2"; local i; for i in $(seq 1 30); do if curl -fsS "$url" >/tmp/mednova-check.json; then pass "$label responded"; return 0; fi; sleep 2; done; fail "$label did not become ready"; }
wait_for http://localhost:${WEB_PORT:-8080}/health-web "Web health"
wait_for http://localhost:${WEB_PORT:-8080}/health "API/database health"
node -e "const d=require('/tmp/mednova-check.json'); if(d.database!=='connected') process.exit(1)" || fail "Health endpoint did not confirm a connected database."
pass "Database connection confirmed by health endpoint."

# Demo login is intentionally non-production demo auth; it is used here only to test DB product APIs.
TOKEN="$(curl -fsS -X POST http://localhost:${WEB_PORT:-8080}/auth/demo-login -H 'Content-Type: application/json' -d '{"role":"admin"}' | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const x=JSON.parse(s);if(!x.token)process.exit(1);process.stdout.write(x.token)})")" || fail "Demo admin token request failed."
SKU="RUNTIME-$(date +%s)"
BODY="{\"sku\":\"$SKU\",\"name\":\"Runtime smoke product\",\"unit\":\"box\",\"pack_size\":1}"
CREATED="$(curl -fsS -X POST http://localhost:${WEB_PORT:-8080}/api/db/products -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' -d "$BODY")" || fail "Product creation API failed."
echo "$CREATED" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const x=JSON.parse(s);if(!x.item||x.item.sku!==process.argv[1])process.exit(1)})" "$SKU" || fail "Created product response validation failed."
SEARCH="$(curl -fsS "http://localhost:${WEB_PORT:-8080}/api/db/products?search=$SKU" -H "Authorization: Bearer $TOKEN")" || fail "Product search API failed."
echo "$SEARCH" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const x=JSON.parse(s);if(!Array.isArray(x.items)||!x.items.some(p=>p.sku===process.argv[1]))process.exit(1)})" "$SKU" || fail "Created product not found on read-back."
pass "Create/read-back smoke test succeeded for $SKU."
echo "Runtime validation completed. Services will be stopped; PostgreSQL volume is preserved."
