import test from 'node:test';
import assert from 'node:assert/strict';

// Live HTTP integration tests. They are skipped unless MEDNOVA_LIVE_API points
// at a running API backed by a disposable PostgreSQL database, with
// MEDNOVA_ADMIN_USER / MEDNOVA_ADMIN_PASSWORD for a seeded active admin and
// PASSWORD_RESET_DEBUG_RETURN_TOKEN=true on the server (non-production only).
const base = process.env.MEDNOVA_LIVE_API;
const adminUser = process.env.MEDNOVA_ADMIN_USER;
const adminPassword = process.env.MEDNOVA_ADMIN_PASSWORD;
const skip = !base || !adminUser || !adminPassword;

function cookieJar(res, jar = {}) {
  const set = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
  for (const line of set) {
    const [pair] = line.split(';');
    const i = pair.indexOf('=');
    if (i > 0) jar[pair.slice(0, i).trim()] = pair.slice(i + 1).trim();
  }
  return jar;
}
const cookieHeader = (jar) => Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ');
async function call(path, { jar, method = 'GET', body, csrf = false } = {}) {
  const headers = {};
  if (jar) headers.Cookie = cookieHeader(jar);
  if (body) headers['Content-Type'] = 'application/json';
  if (csrf && jar?.mednova_csrf) headers['X-CSRF-Token'] = decodeURIComponent(jar.mednova_csrf);
  const res = await fetch(`${base}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  return { res, data, jar: cookieJar(res, { ...(jar || {}) }) };
}

test('stage56 live: health reports a connected database', { skip }, async () => {
  const { res, data } = await call('/health');
  assert.equal(res.status, 200);
  assert.equal(data.database, 'connected');
});

test('stage56 live: demo login issues a working cookie session (regression: role lookup)', { skip }, async () => {
  const { res, data, jar } = await call('/auth/demo-login', { method: 'POST', body: { role: 'admin' } });
  assert.equal(res.status, 200);
  assert.equal(data.user.role, 'admin');
  assert.ok(jar.mednova_session, 'session cookie issued');
  const me = await call('/auth/me', { jar });
  assert.equal(me.res.status, 200);
  assert.equal(me.data.demo, true);
});

test('stage56 live: full cookie + CSRF + user + password-reset + logout flow', { skip }, async () => {
  // Wrong password is rejected.
  const bad = await call('/auth/login', { method: 'POST', body: { username: adminUser, password: 'Wrong!Password2026' } });
  assert.equal(bad.res.status, 401);

  // Login sets HttpOnly session cookie and a CSRF cookie.
  const login = await call('/auth/login', { method: 'POST', body: { username: adminUser, password: adminPassword } });
  assert.equal(login.res.status, 200);
  const setCookies = login.res.headers.getSetCookie().join('\n');
  assert.match(setCookies, /mednova_session=[^;]+;[^]*HttpOnly/);
  assert.match(setCookies, /mednova_session=[^;]+;[^]*SameSite=Lax/);
  const jar = login.jar;
  assert.ok(jar.mednova_csrf, 'csrf cookie issued');

  // Session revalidation.
  const me = await call('/auth/me', { jar });
  assert.equal(me.res.status, 200);
  assert.equal(me.data.user.username, adminUser);

  // Mutating request without CSRF header is rejected.
  const noCsrf = await call('/api/db/users', { jar, method: 'POST', body: { username: 'csrfprobe', full_name: 'CSRF Probe', role: 'sales', password: 'Probe!Pass2026x' } });
  assert.equal(noCsrf.res.status, 403);
  assert.equal(noCsrf.data.error, 'CSRF_VALIDATION_FAILED');

  // With CSRF it succeeds and creates a real user.
  const username = `live${Date.now().toString().slice(-8)}`;
  const created = await call('/api/db/users', { jar, method: 'POST', csrf: true, body: { username, full_name: 'Live Test User', role: 'sales', password: 'Live!Pass2026x' } });
  assert.equal(created.res.status, 201);
  assert.equal(created.data.user.username, username);

  // Password reset: request (debug token, local-only) then confirm.
  const reqReset = await call('/auth/password-reset/request', { method: 'POST', body: { identifier: username } });
  assert.equal(reqReset.res.status, 200);
  assert.equal(reqReset.data.accepted, true);
  assert.ok(reqReset.data.debugToken, 'debug reset token returned in local test mode');
  const confirm = await call('/auth/password-reset/confirm', { method: 'POST', body: { token: reqReset.data.debugToken, password: 'Reset!Pass2026y' } });
  assert.equal(confirm.res.status, 200);
  assert.equal(confirm.data.reset, true);
  // Token is single-use.
  const reuse = await call('/auth/password-reset/confirm', { method: 'POST', body: { token: reqReset.data.debugToken, password: 'Reset!Pass2026y' } });
  assert.equal(reuse.res.status, 400);
  // New password logs in.
  const relogin = await call('/auth/login', { method: 'POST', body: { username, password: 'Reset!Pass2026y' } });
  assert.equal(relogin.res.status, 200);

  // Logout revokes the admin session server-side.
  const logout = await call('/auth/logout', { jar, method: 'POST', csrf: true });
  assert.equal(logout.res.status, 200);
  const after = await call('/auth/me', { jar });
  assert.equal(after.res.status, 401);
});
