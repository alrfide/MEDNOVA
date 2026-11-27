// Client-only "recently viewed" rail. It never submits anything to the API;
// prices shown here are refreshed from the active channel when it changes.
export const RECENTLY_VIEWED_KEY = 'mednova_store_recently_viewed';
const MAX_ITEMS = 12;

function normalizeRecent(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const productId = String(raw.productId ?? raw.id ?? raw.sku ?? '').trim();
  if (!productId) return null;
  const price = Number(raw.price);
  const available = Number(raw.available);
  return {
    productId,
    sku: String(raw.sku ?? '').trim(),
    name: String(raw.name ?? '').trim(),
    nameEn: String(raw.nameEn ?? '').trim(),
    category: String(raw.category ?? '').trim(),
    price: Number.isFinite(price) && price >= 0 ? price : 0,
    image: String(raw.image ?? '').trim(),
    available: Number.isFinite(available) && available >= 0 ? available : 0,
  };
}

export function loadRecentlyViewed() {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = JSON.parse(localStorage.getItem(RECENTLY_VIEWED_KEY) || '[]');
    if (!Array.isArray(raw)) return [];
    return raw.map(normalizeRecent).filter(Boolean).slice(0, MAX_ITEMS);
  } catch {
    return [];
  }
}

export function saveRecentlyViewed(items) {
  if (typeof localStorage === 'undefined') return [];
  const safe = (Array.isArray(items) ? items : []).map(normalizeRecent).filter(Boolean).slice(0, MAX_ITEMS);
  try { localStorage.setItem(RECENTLY_VIEWED_KEY, JSON.stringify(safe)); } catch { /* storage disabled */ }
  return safe;
}

export function rememberViewed(items, product) {
  const item = normalizeRecent(product);
  if (!item) return Array.isArray(items) ? items : [];
  const current = (Array.isArray(items) ? items : []).filter((entry) => entry.productId !== item.productId);
  return saveRecentlyViewed([item, ...current]);
}
