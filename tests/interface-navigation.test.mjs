import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const app = readFileSync(new URL('apps/web/src/main.tsx', root), 'utf8');
const store = readFileSync(new URL('apps/web/src/features/PublicStorefront.tsx', root), 'utf8');
const storeCss = readFileSync(new URL('apps/web/src/features/publicStorefront.css', root), 'utf8');
const appCss = readFileSync(new URL('apps/web/src/styles.css', root), 'utf8');

test('every authenticated role gets a storefront switch in the sidebar', () => {
  assert.ok(app.includes("<span>المتجر العام</span>"), 'storefront switch label is missing');
  assert.ok(app.includes("className=\"nav-item nav-surface\""), 'storefront switch is not styled as a nav item');
  assert.ok(app.includes("onClick={()=>window.location.assign('/store')}"), 'storefront switch does not open /store');
  assert.ok(app.includes('<div className="nav-label">الواجهات</div>'), 'interfaces section label is missing');

  const navItemsEnd = app.indexOf('</button>)}<div className="nav-label">الواجهات</div>');
  const sidebarBottom = app.indexOf('<div className="sidebar-bottom">');
  const switchAt = app.indexOf('className="nav-item nav-surface"');
  assert.ok(navItemsEnd > 0 && switchAt > navItemsEnd && sidebarBottom > switchAt,
    'storefront switch must be rendered after role nav items and before the logout area, with no role gate');
  assert.ok(appCss.includes('.nav-surface{'), 'storefront switch styling is missing');
});

test('storefront returns any signed-in role to its dashboard without an auth probe', () => {
  assert.ok(store.includes("part.trim().startsWith('mednova_csrf=')"), 'cookie presence check is missing');
  assert.ok(store.includes('className="ps-login ps-dashboard-link" href="/"'), 'dashboard return link is missing');
  assert.ok(store.includes("'لوحة الحساب'"), 'Arabic dashboard label is missing');
  assert.ok(storeCss.includes('.ps-dashboard-link {'), 'dashboard link styling is missing');
  assert.ok(!store.includes('/auth/me'), 'storefront must not probe the session endpoint');
});
