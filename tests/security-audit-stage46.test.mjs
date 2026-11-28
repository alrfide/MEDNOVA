import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const api = fs.readFileSync(new URL('../apps/api/src/index.ts', import.meta.url), 'utf8');

test('stage46 regression: login stores hash of the exact signed JWT checked by middleware', () => {
  const login = api.slice(api.indexOf("app.post('/auth/login'"), api.indexOf("app.post('/auth/logout'"));
  assert.match(login, /const token=jwt\.sign\(/);
  assert.match(login, /hashSessionToken\(token\)/);
  assert.doesNotMatch(login, /hashSessionToken\(raw\)/);
  assert.ok(login.indexOf('const token=jwt.sign(') < login.indexOf('hashSessionToken(token)'), 'token must be signed before its hash is stored');
});
