import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
const root=path.resolve(process.cwd());
const read=(p)=>fs.readFileSync(path.join(root,p),'utf8');
test('compose defines database api web and persistent volume',()=>{
 const c=read('docker-compose.yml');
 for(const token of ['db:','api:','web:','postgres:16-alpine','mednova_pgdata:','condition: service_healthy']) assert.ok(c.includes(token),`missing ${token}`);
});
test('api container builds and exposes API port',()=>{
 const d=read('apps/api/Dockerfile'); assert.ok(d.includes('node:22-alpine')); assert.ok(d.includes('npm run build --workspace apps/api')); assert.ok(d.includes('EXPOSE 4100'));
});
test('web container builds and serves through nginx',()=>{
 const d=read('apps/web/Dockerfile'); const n=read('infra/nginx/default.conf'); assert.ok(d.includes('vite build')||d.includes('npm run build --workspace apps/web')); assert.ok(d.includes('nginx')); assert.ok(n.includes('proxy_pass http://api:4100/api/')); assert.ok(n.includes('/health-web'));
});
test('example env contains secrets placeholders and web port',()=>{
 const e=read('.env.example'); assert.ok(e.includes('POSTGRES_PASSWORD=CHANGE_ME')); assert.ok(e.includes('JWT_SECRET=CHANGE_ME')); assert.ok(e.includes('WEB_PORT=8080'));
});
