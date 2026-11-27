#!/usr/bin/env sh
set -eu
if ! command -v docker >/dev/null 2>&1; then
  echo "Docker CLI is not installed. Install Docker Desktop/Engine, then run this check again." >&2
  exit 2
fi
docker compose config
docker compose build
