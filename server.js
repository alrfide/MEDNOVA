// MEDNOVA — Hostinger (hPanel Node.js Web App) entry point.
// Serves the built web app and the API behind ONE origin, so the cookie
// session + CSRF design works exactly as intended on shared/managed hosting
// where no reverse proxy (Nginx) can be configured.
// hPanel settings: Node 20, startup file = server.js, and the environment
// variables from deploy/hostinger/README_AR.md.
const http = require('node:http');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = __dirname;
const PUBLIC_PORT = Number(process.env.PORT || 3000);
const API_PORT = Number(process.env.INTERNAL_API_PORT || 4100);
const DIST = path.join(ROOT, 'apps', 'web', 'dist');

const api = spawn(process.execPath, [path.join(ROOT, 'apps', 'api', 'dist', 'index.js')], {
  env: { ...process.env, PORT: String(API_PORT) },
  stdio: 'inherit',
});
api.on('exit', (code) => {
  console.error('MEDNOVA API exited with code', code);
  process.exit(code == null ? 1 : code);
});

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.ico': 'image/x-icon',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.map': 'application/json',
  '.txt': 'text/plain; charset=utf-8',
};

function proxy(req, res) {
  const upstream = http.request({
    host: '127.0.0.1', port: API_PORT, path: req.url, method: req.method,
    headers: {
      ...req.headers,
      'x-forwarded-for': req.socket.remoteAddress || '',
      'x-forwarded-proto': 'https',
      'x-forwarded-host': req.headers.host || '',
    },
  }, (up) => {
    res.writeHead(up.statusCode || 502, up.headers);
    up.pipe(res);
  });
  upstream.on('error', () => {
    if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'API_STARTING' }));
  });
  req.pipe(upstream);
}

function serveStatic(req, res) {
  const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
  let file = path.join(DIST, urlPath);
  if (!file.startsWith(DIST)) { res.writeHead(403); return res.end(); }
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(DIST, 'index.html');
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream' });
    res.end(data);
  });
}

http.createServer((req, res) => {
  const p = req.url || '/';
  const seoPath = p === '/store' || p.startsWith('/store?') || p.startsWith('/store/page/')
    || p.startsWith('/store/section/') || p === '/robots.txt' || p === '/sitemap.xml';
  const proxyPath = p.startsWith('/api/') || p.startsWith('/auth/') || p.startsWith('/uploads/')
    || p === '/health' || p === '/metrics' || seoPath;
  if (proxyPath) return proxy(req, res);
  return serveStatic(req, res);
}).listen(PUBLIC_PORT, () => {
  console.log('MEDNOVA Hostinger entry listening on', PUBLIC_PORT, '-> API on', API_PORT);
});
