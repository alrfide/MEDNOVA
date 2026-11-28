#!/usr/bin/env bash
# MEDNOVA native run (no Docker) — Linux/macOS
# 1) Edit the values below (or export them)  2) ./run-native.sh
set -e
export DATABASE_URL="${DATABASE_URL:-postgres://mednova:CHANGE_ME@localhost:5432/mednova}"
export JWT_SECRET="${JWT_SECRET:<MASKED_SECRET_001>}"
export PORT="${PORT:-4100}"
export AUTO_MIGRATE="${AUTO_MIGRATE:-true}"
cd "$(dirname "$0")"
if [ ! -d node_modules ]; then npm install; fi
npm run build
echo "Starting MEDNOVA API on port $PORT ..."
(node apps/api/dist/index.js &)
sleep 2
curl -s "http://localhost:$PORT/health" || true
echo
echo "Web UI: http://localhost:5173  (close this terminal to stop)"
npm run preview --workspace apps/web -- --port 5173
