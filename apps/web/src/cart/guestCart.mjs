// Guest and buyer cart persistence. Plain .mjs so it can be shared without a
// bundler-specific import path; TypeScript declarations live in guestCart.d.mts.
export const GUEST_CART_KEY = 'mednova_guest_cart';
export const BUYER_CART_KEY = 'mednova_buyer_cart';
const MIN_QTY = 1;
const MAX_QTY = 9999;

export function clampQuantity(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return MIN_QTY;
  return Math.min(MAX_QTY, Math.max(MIN_QTY, Math.trunc(numeric)));
}

function readKey(key) {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = JSON.parse(localStorage.getItem(key) || '[]');
    if (!Array.isArray(raw)) return [];
    return raw.map(normalizeLine).filter(Boolean);
  } catch {
    return [];
  }
}

function writeKey(key, lines) {
  if (typeof localStorage === 'undefined') return [];
  const safe = (Array.isArray(lines) ? lines : []).map(normalizeLine).filter(Boolean);
  try { localStorage.setItem(key, JSON.stringify(safe)); } catch { /* storage disabled */ }
  return safe;
}

export function normalizeLine(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const productId = String(raw.productId ?? raw.id ?? raw.sku ?? '').trim();
  if (!productId) return null;
  const price = Number(raw.price);
  return {
    productId,
    sku: String(raw.sku ?? '').trim(),
    name: String(raw.name ?? '').trim(),
    price: Number.isFinite(price) && price >= 0 ? price : 0,
    quantity: clampQuantity(raw.quantity ?? 1),
  };
}

export function loadGuestCart() { return readKey(GUEST_CART_KEY); }
export function saveGuestCart(lines) { return writeKey(GUEST_CART_KEY, lines); }
export function clearGuestCart() { if (typeof localStorage !== 'undefined') { try { localStorage.removeItem(GUEST_CART_KEY); } catch { /* storage disabled */ } } return []; }
export function loadBuyerCart() { return readKey(BUYER_CART_KEY); }
export function saveBuyerCart(lines) { return writeKey(BUYER_CART_KEY, lines); }

// Merge by productId, never creating duplicates and keeping quantities bounded.
export function mergeCartLines(...groups) {
  const merged = new Map();
  for (const group of groups) {
    for (const line of Array.isArray(group) ? group : []) {
      const item = normalizeLine(line);
      if (!item) continue;
      const current = merged.get(item.productId);
      if (!current) {
        merged.set(item.productId, item);
        continue;
      }
      current.quantity = clampQuantity(current.quantity + item.quantity);
      if (!current.sku && item.sku) current.sku = item.sku;
      if (!current.name && item.name) current.name = item.name;
      if (!current.price && item.price) current.price = item.price;
    }
  }
  return [...merged.values()];
}

export function addCartLine(lines, nextLine, key = GUEST_CART_KEY) {
  return writeKey(key, mergeCartLines(lines, [nextLine]));
}

export function updateCartQuantity(lines, productId, quantity, key = GUEST_CART_KEY) {
  const next = (Array.isArray(lines) ? lines : [])
    .map((line) => line.productId === productId ? { ...line, quantity: clampQuantity(quantity) } : line)
    .filter((line) => clampQuantity(line.quantity) >= MIN_QTY);
  return writeKey(key, next);
}

export function removeCartLine(lines, productId, key = GUEST_CART_KEY) {
  return writeKey(key, (Array.isArray(lines) ? lines : []).filter((line) => line.productId !== productId));
}

// Called after login (auth callback and buyer workspace mount). Idempotent.
export function consumeGuestCartIntoBuyerCart() {
  const guest = loadGuestCart();
  const buyer = loadBuyerCart();
  const merged = mergeCartLines(buyer, guest);
  saveBuyerCart(merged);
  clearGuestCart();
  return merged;
}
