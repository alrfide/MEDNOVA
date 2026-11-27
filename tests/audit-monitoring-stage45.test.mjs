import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const ui=await readFile(new URL('../apps/web/src/main.tsx',import.meta.url),'utf8');
test('stage45 audit UI supports authenticated server mode',()=>{assert.doesNotMatch(ui,/mednova_api_token/);assert.match(ui,/\/api\/db\/audit\?/);assert.match(ui,/سجل مركزي من الخادم/);});
test('stage45 audit UI supports date filtering and paginated server records',()=>{assert.match(ui,/setFrom/);assert.match(ui,/setTo/);assert.match(ui,/offset:String\(nextPage\*limit\)/);assert.match(ui,/السابق/);assert.match(ui,/التالي/);});
test('stage45 server CSV export uses cookie-session download and downloads file',()=>{assert.match(ui,/\/api\/db\/audit\/export/);assert.match(ui,/apiDownload\(`\/api\/db\/audit\/export/);assert.doesNotMatch(ui,/Bearer/);assert.match(ui,/mednova-audit-log\.csv/);});
test('stage45 local demo audit mode is clearly distinguished from server audit',()=>{assert.match(ui,/سجل محلي تجريبي/);assert.match(ui,/سجل الخادم/);});
