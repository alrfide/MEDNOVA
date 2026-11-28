#!/usr/bin/env bash
set -Eeuo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
command -v docker >/dev/null 2>&1 || { echo "Docker is not installed." >&2; exit 2; }
docker compose down
echo "MEDNOVA stopped. Database volume was preserved. To remove stored data, use docker compose down -v (destructive)."
