// Guest and buyer cart persistence. Plain .mjs so it can be shared without a
// bundler-specific import path; TypeScript declarations live in guestCart.d.mts.
export const GUEST_CART_KEY = 'mednova_guest_cart';
export const BUYER_CART_KEY = 'mednova_buyer_cart';
const MIN_QTY = 1;
const MAX_QTY = 9999;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function clampQuantity(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return MIN_QTY;
  return Math.min(MAX_QTY, Math.max(MIN_QTY, Math.trunc(numeric)));
}

function optionalUuid(value) {
  const raw = String(value ?? '').trim();
  return UUID.test(raw) ? raw : '';
}

function optionalText(value, max = 160) {
  return String(value ?? '').trim().slice(0, max);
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
  const line = {
    productId,
    sku: optionalText(raw.sku, 120),
    name: optionalText(raw.name, 250),
    price: Number.isFinite(price) && price >= 0 ? price : 0,
    quantity: clampQuantity(raw.quantity ?? 1),
  };
  // Pack/variant identity is additive. Old product-only carts keep working,
  // while two presentations of the same product remain separate lines.
  const variantId = optionalUuid(raw.variantId);
  const unitId = optionalUuid(raw.unitId);
  if (variantId) {
    line.variantId = variantId;
    line.variantSku = optionalText(raw.variantSku, 120);
    line.variantName = optionalText(raw.variantName, 250);
  }
  if (unitId) {
    line.unitId = unitId;
    line.unitLabel = optionalText(raw.unitLabel, 160);
  }
  const packLabel = optionalText(raw.packLabel, 160);
  if (packLabel) line.packLabel = packLabel;
  const optionId = optionalText(raw.optionId, 120);
  if (optionId) line.optionId = optionId;
  return line;
}

// Stable identity for a cart line. `productId` alone is not enough once a
// buyer adds two packs of the same product.
export function cartLineKey(raw) {
  const line = normalizeLine(raw);
  if (!line) return '';
  return [line.productId, line.variantId || '', line.unitId || '', line.packLabel || ''].join('|');
}

export function loadGuestCart() { return readKey(GUEST_CART_KEY); }
export function saveGuestCart(lines) { return writeKey(GUEST_CART_KEY, lines); }
export function clearGuestCart() { if (typeof localStorage !== 'undefined') { try { localStorage.removeItem(GUEST_CART_KEY); } catch { /* storage disabled */ } } return []; }
export function loadBuyerCart() { return readKey(BUYER_CART_KEY); }
export function saveBuyerCart(lines) { return writeKey(BUYER_CART_KEY, lines); }

// Merge by full option identity, never creating duplicates and keeping
// quantities bounded. Legacy product-only lines merge with each other as before.
export function mergeCartLines(...groups) {
  const merged = new Map();
  for (const group of groups) {
    for (const line of Array.isArray(group) ? group : []) {
      const item = normalizeLine(line);
      if (!item) continue;
      const key = cartLineKey(item);
      const current = merged.get(key);
      if (!current) {
        merged.set(key, item);
        continue;
      }
      current.quantity = clampQuantity(current.quantity + item.quantity);
      if (!current.sku && item.sku) current.sku = item.sku;
      if (!current.name && item.name) current.name = item.name;
      if (!current.price && item.price) current.price = item.price;
      if (!current.variantId && item.variantId) {
        current.variantId = item.variantId;
        current.variantSku = item.variantSku;
        current.variantName = item.variantName;
      }
      if (!current.unitId && item.unitId) {
        current.unitId = item.unitId;
        current.unitLabel = item.unitLabel;
      }
      if (!current.packLabel && item.packLabel) current.packLabel = item.packLabel;
      if (!current.optionId && item.optionId) current.optionId = item.optionId;
    }
  }
  return [...merged.values()];
}

export function addCartLine(lines, nextLine, key = GUEST_CART_KEY) {
  return writeKey(key, mergeCartLines(lines, [nextLine]));
}

// Legacy product-id helpers remain for existing callers; option-aware callers
// should use the *ByKey variants below.
export function updateCartQuantity(lines, productId, quantity, key = GUEST_CART_KEY) {
  const next = (Array.isArray(lines) ? lines : [])
    .map((line) => line.productId === productId ? { ...line, quantity: clampQuantity(quantity) } : line)
    .filter((line) => clampQuantity(line.quantity) >= MIN_QTY);
  return writeKey(key, next);
}

export function removeCartLine(lines, productId, key = GUEST_CART_KEY) {
  return writeKey(key, (Array.isArray(lines) ? lines : []).filter((line) => line.productId !== productId));
}

export function updateCartLineByKey(lines, lineKey, quantity, key = GUEST_CART_KEY) {
  const next = (Array.isArray(lines) ? lines : [])
    .map((line) => cartLineKey(line) === lineKey ? { ...line, quantity: clampQuantity(quantity) } : line)
    .filter((line) => clampQuantity(line.quantity) >= MIN_QTY);
  return writeKey(key, next);
}

export function removeCartLineByKey(lines, lineKey, key = GUEST_CART_KEY) {
  return writeKey(key, (Array.isArray(lines) ? lines : []).filter((line) => cartLineKey(line) !== lineKey));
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
