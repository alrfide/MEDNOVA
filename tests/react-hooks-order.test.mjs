import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const src=readFileSync(new URL('../apps/web/src/main.tsx',import.meta.url),'utf8');
// Regression: React error #300 (rendered fewer hooks than expected) crashed the
// executive dashboard the moment server data arrived, because a useState sat
// below the `if(srvE)` early return. All hooks must precede every early return.
test('ExecutiveDashboardWorkspace declares all hooks before its server early return',()=>{
  const start=src.indexOf('function ExecutiveDashboardWorkspace');
  assert.ok(start>=0,'component exists');
  const body=src.slice(start,src.indexOf('\nfunction ',start+10));
  const earlyReturn=body.indexOf('if(srvE)');
  assert.ok(earlyReturn>0,'server early return exists');
  const hooksBefore=body.slice(0,earlyReturn);
  assert.ok(hooksBefore.includes("useState('all')"),'warehouse useState hoisted above the early return');
  const after=body.slice(earlyReturn);
  assert.ok(!/use(State|Effect|Memo|Ref|Callback)\(/.test(after.replace(/if\(alive\)/g,'')),'no hooks after the early return');
});
