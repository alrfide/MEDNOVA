// Restore the committed MEDNOVA seed (schema + catalog data) into the Docker
// Compose database. Works on Windows, macOS and Linux.
//
// Usage:
//   node scripts/db-restore.mjs            # load the seed into the current db
//   node scripts/db-restore.mjs --fresh    # drop + recreate the db first
//
// The seed is db/mednova-seed.sql. It contains the full schema (all applied
// migrations) and the catalog data, but no auth sessions or reset tokens.
import { spawnSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const seedPath = path.join(root, 'db', 'mednova-seed.sql');
const fresh = process.argv.includes('--fresh');

function fail(message) {
  console.error(`\n[db-restore] ${message}\n`);
  process.exit(1);
}

function run(args, options = {}) {
  const result = spawnSync('docker', args, { cwd: root, stdio: 'inherit', ...options });
  if (result.error) fail(`Could not run docker: ${result.error.message}`);
  if (result.status !== 0) fail(`Command failed: docker ${args.join(' ')}`);
  return result;
}

if (!existsSync(seedPath)) fail('Missing db/mednova-seed.sql');
if (!existsSync(path.join(root, '.env'))) {
  fail('Missing .env. Copy .env.example to .env and set POSTGRES_PASSWORD / JWT_SECRET first.');
}

const env = Object.fromEntries(
  readFileSync(path.join(root, '.env'), 'utf8')
    .split(/\r?\n/)
    .filter((line) => line && !line.startsWith('#') && line.includes('='))
    .map((line) => {
      const index = line.indexOf('=');
      return [line.slice(0, index).trim(), line.slice(index + 1).trim()];
    })
);
const dbName = env.POSTGRES_DB || 'mednova';
const dbUser = env.POSTGRES_USER || 'mednova';
const ident = (name) => `"${name.replace(/"/g, '""')}"`;

console.log(`[db-restore] Starting the database service...`);
run(['compose', 'up', '-d', 'db']);

console.log(`[db-restore] Waiting for PostgreSQL...`);
run([
  'compose', 'exec', '-T', 'db', 'sh', '-c',
  `until pg_isready -U ${ident(dbUser)} -d ${ident(dbName)} >/dev/null 2>&1; do sleep 1; done`,
]);

if (fresh) {
  console.log(`[db-restore] Recreating database ${dbName}...`);
  run([
    'compose', 'exec', '-T', 'db', 'psql', '-U', dbUser, '-d', 'postgres', '-v', 'ON_ERROR_STOP=1',
    '-c', `DROP DATABASE IF EXISTS ${ident(dbName)} WITH (FORCE);`,
    '-c', `CREATE DATABASE ${ident(dbName)};`,
  ]);
}

console.log(`[db-restore] Loading db/mednova-seed.sql (${(readFileSync(seedPath).length / 1024 / 1024).toFixed(2)} MB)...`);
const load = spawnSync(
  'docker',
  ['compose', 'exec', '-T', 'db', 'psql', '-U', dbUser, '-d', dbName, '-v', 'ON_ERROR_STOP=1', '-q'],
  { cwd: root, input: readFileSync(seedPath), stdio: ['pipe', 'inherit', 'inherit'] }
);
if (load.error) fail(`Could not run docker: ${load.error.message}`);
if (load.status !== 0) fail('Seed restore failed. Read the error above; use --fresh for a clean database.');

run([
  'compose', 'exec', '-T', 'db', 'psql', '-U', dbUser, '-d', dbName,
  '-c', 'SELECT (SELECT count(*) FROM products) AS products, (SELECT count(*) FROM schema_migrations) AS migrations;',
]);

console.log('[db-restore] Done. Start the app with: docker compose up -d');
