// Client-only product comparison. It never posts an order or writes to the DB.
export const COMPARE_KEY = 'mednova_store_compare';
const MAX_ITEMS = 4;

function normalizeCompare(raw) {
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

export function loadCompare() {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = JSON.parse(localStorage.getItem(COMPARE_KEY) || '[]');
    if (!Array.isArray(raw)) return [];
    return raw.map(normalizeCompare).filter(Boolean).slice(0, MAX_ITEMS);
  } catch {
    return [];
  }
}

export function saveCompare(items) {
  if (typeof localStorage === 'undefined') return [];
  const safe = (Array.isArray(items) ? items : []).map(normalizeCompare).filter(Boolean).slice(0, MAX_ITEMS);
  try { localStorage.setItem(COMPARE_KEY, JSON.stringify(safe)); } catch { /* storage disabled */ }
  return safe;
}

export function isComparing(items, productId) {
  const id = String(productId ?? '');
  return Boolean(id) && (Array.isArray(items) ? items : []).some((item) => item.productId === id);
}

export function toggleCompare(items, product) {
  const item = normalizeCompare(product);
  if (!item) return Array.isArray(items) ? items : [];
  const current = (Array.isArray(items) ? items : []).filter((entry) => entry.productId !== item.productId);
  if (current.length !== (Array.isArray(items) ? items : []).length
    || current.length + 1 > MAX_ITEMS) return saveCompare(current);
  return saveCompare([...current, item]);
}
