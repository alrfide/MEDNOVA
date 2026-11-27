// Create or update the first MEDNOVA administrator without Docker.
// Usage (from the repository root):
//   DATABASE_URL=postgres://user:pass@localhost:5432/mednova \
//   ADMIN_USERNAME=admin ADMIN_PASSWORD='ChangeMe!2026' \
//   node apps/api/scripts/seed-admin.mjs
// The password is hashed with the same scrypt helper the API uses.
import pg from 'pg';
import { hashPassword } from '../src/security/userAuth.mjs';

const databaseUrl = process.env.DATABASE_URL;
const username = process.env.ADMIN_USERNAME || 'admin';
const password = process.env.ADMIN_PASSWORD;
const fullName = process.env.ADMIN_NAME || 'مدير النظام';
const email = process.env.ADMIN_EMAIL || (username + '@mednova.local');

if (!databaseUrl) { console.error('DATABASE_URL is required'); process.exit(1); }
if (!password || password.length < 12) { console.error('ADMIN_PASSWORD is required (min 12 characters)'); process.exit(1); }

const pool = new pg.Pool({ connectionString: databaseUrl });
try {
  const hash = await hashPassword(password);
  const result = await pool.query(
    `INSERT INTO app_users(username,full_name,email,role,status,password_hash)
     VALUES($1,$2,$3,'admin','active',$4)
     ON CONFLICT(username) DO UPDATE SET password_hash=EXCLUDED.password_hash,status='active',failed_login_count=0,locked_until=NULL
     RETURNING id,username,role,status`,
    [username, fullName, email, hash]
  );
  console.log('Administrator ready:', JSON.stringify(result.rows[0]));
} catch (e) {
  console.error('Seed failed:', e.code === '23505' ? 'username or email already exists for a different account — set ADMIN_EMAIL to a unique address' : e.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
