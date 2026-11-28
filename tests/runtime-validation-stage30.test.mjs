import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

test('stage 30 runtime validation script is syntax-valid and contains runtime checks', (t) => {
  const script = readFileSync('scripts/runtime-validation.sh', 'utf8');
  if (process.platform === 'win32') {
    // Windows 'bash' is often only the WSL launcher without an installed distro.
    t.diagnostic('POSIX bash unavailable on Windows; skipped shell syntax check.');
  } else {
    execFileSync('bash', ['-n', 'scripts/runtime-validation.sh']);
  }
  assert.match(script, /docker compose config/);
  assert.match(script, /docker compose build/);
  assert.match(script, /docker compose up -d/);
  assert.match(script, /database!=='connected'/);
  assert.match(script, /Create\/read-back smoke test succeeded/);
  assert.match(script, /docker compose down/);
});

test('stage 30 documents the limitations when Docker is unavailable', () => {
  assert.ok(existsSync('docs/MILESTONE_30.md'));
  const doc = readFileSync('docs/MILESTONE_30.md', 'utf8');
  assert.match(doc, /Docker CLI: unavailable/);
  assert.match(doc, /Runtime checks remain pending/);
});
