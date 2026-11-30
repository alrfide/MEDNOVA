import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relative) => readFileSync(path.join(root, relative), 'utf8');

test('Phase 6.1 in-store auth and registration are wired', () => {
  const ui = read('apps/web/src/features/PublicStorefront.tsx');
  const login = read('apps/web/src/features/StoreLogin.tsx');
  const register = read('apps/web/src/features/StoreRegister.tsx');
  const index = read('apps/api/src/index.ts');

  // Route kinds include login and register
  assert.ok(ui.includes("'login' | 'register'"), 'Route type must include login and register');
  assert.ok(ui.includes("parts[1] === 'login'"), 'parseRoute must handle /store/login');
  assert.ok(ui.includes("parts[1] === 'register'"), 'parseRoute must handle /store/register');

  // Components imported and rendered
  assert.ok(ui.includes("import StoreLogin from './StoreLogin'"), 'StoreLogin must be imported');
  assert.ok(ui.includes("import StoreRegister from './StoreRegister'"), 'StoreRegister must be imported');
  assert.ok(ui.includes("route.kind === 'login'"), 'login route must be rendered');
  assert.ok(ui.includes("route.kind === 'register'"), 'register route must be rendered');

  // Navigation links point to in-store auth (not /)
  assert.ok(ui.includes("openLogin('/store/checkout')"), 'checkout auth gate must link to login with returnTo');
  assert.ok(ui.includes("openRegister('/store/checkout')"), 'checkout auth gate must link to register with returnTo');

  // Backend registration endpoint exists
  assert.ok(index.includes("app.post('/auth/register'"), 'backend must expose /auth/register');
  assert.ok(index.includes("role:'buyer'"), 'registration must create buyer users');
  assert.ok(index.includes("ALREADY_AUTHENTICATED"), 'registration must reject duplicate sessions');

  // CSRF exemption for registration
  assert.ok(index.includes("req.path==='/auth/register'"), 'register must be CSRF-exempt (no session yet)');
});

test('Phase 6.2 checkout requires authentication', () => {
  const checkout = read('apps/api/src/checkoutRoutes.mjs');
  const ui = read('apps/web/src/features/PublicStorefront.tsx');

  // Backend: checkout is auth-required (not optionalAuth)
  assert.ok(checkout.includes("app.post('/api/store/checkout', auth, allow('buyer', 'admin')"), 'checkout must require buyer/admin auth');
  assert.ok(!checkout.includes("app.post('/api/store/checkout', optionalAuth"), 'checkout must not allow anonymous placement');

  // Frontend: checkout page shows auth gate for guests
  assert.ok(ui.includes("signedIn\n            ? <StoreCheckout") || ui.includes("signedIn ?"), 'checkout must show auth gate for guests');
  assert.ok(ui.includes("ps-auth-gate"), 'checkout must show auth gate for guests');
  assert.ok(ui.includes("openLogin('/store/checkout')"), 'guest checkout must redirect to login');
});

test('Phase 6 payment methods and delivery zones are wired', () => {
  const checkout = read('apps/api/src/checkoutRoutes.mjs');
  const storeCheckout = read('apps/web/src/features/StoreCheckout.tsx');

  // Payment methods: COD + bank transfer
  assert.ok(checkout.includes("code: 'cash_on_delivery'"), 'COD payment method must exist');
  assert.ok(checkout.includes("code: 'bank_transfer'"), 'bank transfer payment method must exist');

  // Bank details from admin settings
  assert.ok(checkout.includes("bank_name"), 'bank details must be admin-configurable');
  assert.ok(storeCheckout.includes("ps-co-bank"), 'bank details must be displayed in checkout');

  // Delivery zones
  assert.ok(checkout.includes("store_delivery_zones"), 'delivery zones must be queried');
  assert.ok(storeCheckout.includes("zoneCode"), 'delivery zones must be used in checkout');
});

test('Phase 6.3 storefront organization and static pages are wired', () => {
  const ui = read('apps/web/src/features/PublicStorefront.tsx');

  // Static About/Privacy routes and footer entry points
  assert.ok(ui.includes("'about' | 'privacy'"), 'route type must include about and privacy');
  assert.ok(ui.includes("parts[1] === 'about'"), 'parseRoute must handle /store/about');
  assert.ok(ui.includes("parts[1] === 'privacy'"), 'parseRoute must handle /store/privacy');
  assert.ok(ui.includes('onClick={openAbout}'), 'footer must open the About page');
  assert.ok(ui.includes('onClick={openPrivacy}'), 'footer must open the Privacy page');

  // Guest gating: favourites and My orders are buyer-only
  assert.ok(ui.includes('{signedIn && <button type="button" className="ps-fav-btn"'), 'favourites must be hidden from guests');
  assert.ok(ui.includes("{signedIn && <button type=\"button\" className={route.kind === 'account'"), 'My orders must be hidden from guests');

  // Delivery zone selector moved out of the storefront header into checkout
  assert.ok(!ui.includes('className="ps-zone"'), 'delivery zone selector must not be in the storefront header');

  // Add-to-cart notice in both locales
  assert.ok(ui.includes('`Added ${productName} to cart.`'), 'English add-to-cart notice must exist');
  assert.ok(ui.includes('`تمت إضافة ${productName} إلى السلة.`'), 'Arabic add-to-cart notice must exist');
});