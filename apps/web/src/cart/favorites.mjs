// Guest wishlist persistence, kept separate from the checkout cart so that
// favourites never become an order by accident.
export const FAVORITES_KEY = 'mednova_store_favorites';
const MAX_ITEMS = 100;

function normalizeFavorite(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const productId = String(raw.productId ?? raw.id ?? raw.sku ?? '').trim();
  if (!productId) return null;
  const price = Number(raw.price);
  return {
    productId,
    sku: String(raw.sku ?? '').trim(),
    name: String(raw.name ?? '').trim(),
    price: Number.isFinite(price) && price >= 0 ? price : 0,
    image: String(raw.image ?? '').trim(),
  };
}

export function loadFavorites() {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = JSON.parse(localStorage.getItem(FAVORITES_KEY) || '[]');
    if (!Array.isArray(raw)) return [];
    return raw.map(normalizeFavorite).filter(Boolean).slice(0, MAX_ITEMS);
  } catch {
    return [];
  }
}

export function saveFavorites(items) {
  if (typeof localStorage === 'undefined') return [];
  const safe = (Array.isArray(items) ? items : []).map(normalizeFavorite).filter(Boolean).slice(0, MAX_ITEMS);
  try { localStorage.setItem(FAVORITES_KEY, JSON.stringify(safe)); } catch { /* storage disabled */ }
  return safe;
}

export function isFavorite(items, productId) {
  const id = String(productId ?? '');
  return Boolean(id) && (Array.isArray(items) ? items : []).some((item) => item.productId === id);
}

export function toggleFavorite(items, product) {
  const item = normalizeFavorite(product);
  if (!item) return Array.isArray(items) ? items : [];
  const current = Array.isArray(items) ? items : [];
  return isFavorite(current, item.productId)
    ? saveFavorites(current.filter((entry) => entry.productId !== item.productId))
    : saveFavorites([item, ...current]);
}
