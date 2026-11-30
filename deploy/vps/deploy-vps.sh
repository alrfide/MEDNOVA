#!/usr/bin/env bash
# MEDNOVA — one-time VPS setup (Ubuntu 22.04 / 24.04, native, no Docker).
# Run as root, from inside the uploaded project folder (/opt/mednova):
#   sudo bash deploy/vps/deploy-vps.sh your-domain.com
# What it does: installs Node.js 20, PostgreSQL 16, Nginx + Certbot,
# creates the mednova DB user/database, generates strong secrets into
# .env.production (only if the file does not already exist), builds the
# web app with VITE_API_BASE_URL=/ (same-origin API — see README_AR.md),
# and installs/enables the mednova.service + Nginx site.
# It does NOT create the admin account and does NOT enable HTTPS by
# itself: run the two manual steps printed at the end.
set -euo pipefail

DOMAIN="${1:-}"
if [ -z "$DOMAIN" ]; then
  echo "Usage: sudo bash deploy/vps/deploy-vps.sh your-domain.com" >&2
  exit 1
fi
if [ "$(id -u)" -ne 0 ]; then echo "Run as root (sudo)." >&2; exit 1; fi
if [ ! -f package.json ] || [ ! -d apps/api ]; then
  echo "Run this from the MEDNOVA project root (/opt/mednova)." >&2; exit 1
fi

export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y curl ca-certificates gnupg lsb-release openssl ufw

# --- Node.js 20 + PostgreSQL 16 (official repos) ---
curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
curl -fsSL https://www.postgresql.org/media/keys/ACCC4CF8.asc | gpg --dearmor -o /usr/share/keyrings/postgresql.gpg
echo "deb [signed-by=/usr/share/keyrings/postgresql.gpg] http://apt.postgresql.org/pub/repos/apt $(lsb_release -cs)-pgdg main" > /etc/apt/sources.list.d/pgdg.list
apt-get update -y
apt-get install -y nodejs postgresql-16 nginx certbot python3-certbot-nginx

# --- System user + database ---
id -u mednova >/dev/null 2>&1 || useradd -r -m -d /opt/mednova -s /usr/sbin/nologin mednova
DB_PASSWORD="$(openssl rand -hex 24)"
sudo -u postgres psql -v ON_ERROR_STOP=1 <<SQL
DO \$\$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'mednova') THEN
    CREATE ROLE mednova LOGIN PASSWORD '$DB_PASSWORD';
  END IF;
END \$\$;
SELECT 'CREATE DATABASE mednova OWNER mednova' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'mednova')\gexec
SQL

# --- Production env (generated once, never overwritten) ---
if [ ! -f .env.production ]; then
  JWT_SECRET="$(openssl rand -hex 32)"
  cat > .env.production <<EOF
NODE_ENV=production
PORT=4100
DATABASE_URL=postgres://mednova:${DB_PASSWORD}@localhost:5432/mednova
DB_POOL_MAX=10
JWT_SECRET=${JWT_SECRET}
CORS_ORIGIN=https://${DOMAIN}
PUBLIC_STORE_URL=https://${DOMAIN}
STORE_BASE_URL=https://${DOMAIN}
AUTO_MIGRATE=true
ENABLE_DEMO_AUTH=false
PASSWORD_RESET_DEBUG_RETURN_TOKEN=false
PASSWORD_RESET_DELIVERY_URL=
PASSWORD_RESET_DELIVERY_SECRET=
EOF
  chmod 600 .env.production
  echo "Generated .env.production (DB password + JWT secret + canonical origin)."
else
  echo ".env.production already exists — kept as-is."
fi

# Older installs may predate the SSR/SEO canonical origin. Add only missing
# keys; never overwrite an operator's existing value.
for KEY in PUBLIC_STORE_URL STORE_BASE_URL; do
  if ! grep -q "^${KEY}=" .env.production; then
    printf '%s=https://%s\n' "${KEY}" "${DOMAIN}" >> .env.production
    echo "Added missing ${KEY}=https://${DOMAIN} to .env.production."
  fi
done

# --- Build (VITE_API_BASE_URL=/ makes the web app call the SAME origin,
# so Nginx can proxy /api and /auth and the session cookies work) ---
chown -R mednova:mednova /opt/mednova
sudo -u mednova bash -c 'cd /opt/mednova && npm install && VITE_API_BASE_URL=/ npm run build'
chown -R mednova:mednova /opt/mednova

# --- systemd service + Nginx site ---
cp deploy/vps/mednova.service /etc/systemd/system/mednova.service
sed "s/YOUR_DOMAIN/${DOMAIN}/g" deploy/vps/nginx-mednova.conf > /etc/nginx/sites-available/mednova
ln -sf /etc/nginx/sites-available/mednova /etc/nginx/sites-enabled/mednova
rm -f /etc/nginx/sites-enabled/default
systemctl daemon-reload
systemctl enable --now mednova
nginx -t && systemctl reload nginx
ufw allow 'Nginx Full' >/dev/null 2>&1 || true
ufw allow OpenSSH >/dev/null 2>&1 || true

echo
echo "== MEDNOVA is installed. Two manual steps remain: =="
echo "1) Create the admin (12+ char password, run from /opt/mednova):"
echo "   DATABASE_URL=\$(grep '^DATABASE_URL=' .env.production | cut -d= -f2-) \\"
echo "     ADMIN_USERNAME=admin ADMIN_PASSWORD='Your-Strong-Password' \\"
echo "     node apps/api/scripts/seed-admin.mjs"
echo "2) Enable HTTPS (needs your domain's DNS already pointing at this server):"
echo "   certbot --nginx -d ${DOMAIN}"
echo "   then open https://${DOMAIN} and log in."
echo "After any future web rebuild, restart the API so SSR uses the new dist assets:"
echo "   sudo -u mednova bash -c 'cd /opt/mednova && VITE_API_BASE_URL=/ npm run build'"
echo "   systemctl restart mednova && nginx -t && systemctl reload nginx"
echo "Check status any time: systemctl status mednova | curl -s http://127.0.0.1:4100/health"
