import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {ArrowLeft, ArrowRight, BadgeCheck, FileText, GitCompareArrows, Globe2, Headphones, Heart, Languages, LayoutDashboard, LayoutGrid, List, MapPin, Package, Phone, RotateCcw, Search, ShieldCheck, ShoppingCart, SlidersHorizontal, Sparkles, Star, ThumbsUp, Truck, X} from 'lucide-react';
import {apiRequest} from '../api/client.mjs';
import {categorySlug, findCategoryBySlug, sectionIdentity, sectionName, sectionTagline, SECTION_PALETTE} from './storeSections';
import {
  BUYER_CART_KEY, GUEST_CART_KEY, clampQuantity, loadGuestCart, saveGuestCart, loadBuyerCart, saveBuyerCart,
  addCartLine, normalizeLine, cartLineKey, updateCartLineByKey, removeCartLineByKey,
  consumeGuestCartIntoBuyerCart,
} from '../cart/guestCart.mjs';
import {isFavorite, loadFavorites, saveFavorites, toggleFavorite} from '../cart/favorites.mjs';
import {loadRecentlyViewed, rememberViewed, saveRecentlyViewed} from '../cart/recentlyViewed.mjs';
import {isComparing, loadCompare, saveCompare, toggleCompare} from '../cart/compare.mjs';
import type {CartLine} from '../cart/guestCart.mjs';
import type {Favorite} from '../cart/favorites.mjs';
import type {RecentlyViewed} from '../cart/recentlyViewed.mjs';
import type {CompareItem} from '../cart/compare.mjs';
import StoreCheckout from './StoreCheckout';
import StoreOrder from './StoreOrder';
import StoreAccount from './StoreAccount';
import StoreLogin from './StoreLogin';
import StoreRegister from './StoreRegister';
import './publicStorefront.css';

type AnyRecord = Record<string, any>;
type Route = {
  kind: 'root' | 'page' | 'preview' | 'section' | 'checkout' | 'order' | 'account' | 'login' | 'register' | 'about' | 'privacy' | 'unknown';
  slug?: string;
  token?: string;
  orderNo?: string;
};
type CatalogState = {
  q: string; categoryId: string; subcategoryId: string; profileCode: string; collectionId: string;
  filters: Record<string, string[]>; sort: string; limit: number; offset: number;
};
type CatalogResponse = {items: AnyRecord[]; total: number; limit: number; offset: number};

const DEFAULT_CHANNEL: AnyRecord = {code: 'WEB', name: 'متجر MEDNOVA', nameEn: 'MEDNOVA Store', currency: 'YER', locale: 'ar', settings: {}};
const TYPE_LABELS: Record<string, string> = {
  medicine: 'دواء', consumable: 'مستهلك طبي', device: 'جهاز طبي',
  asset: 'أصل ثابت', accessory: 'ملحق', measure: 'أداة قياس', service: 'خدمة',
};
const SORTS: [string, string, string][] = [
  ['name', 'الاسم', 'Name'], ['relevance', 'الأنسب', 'Relevance'], ['newest', 'الأحدث', 'Newest'],
  ['price_asc', 'السعر: الأقل أولاً', 'Price: low to high'],
  ['price_desc', 'السعر: الأعلى أولاً', 'Price: high to low'],
];

function asObject(value: any): AnyRecord {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function textOf(value: any, locale: string): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  if (Array.isArray(value)) return value.map((part) => textOf(part, locale)).filter(Boolean).join(' ');
  const obj = asObject(value);
  return textOf(obj[locale] ?? obj.en ?? obj.ar ?? obj.value ?? obj.label ?? obj.text ?? '', locale);
}

function configText(config: any, locale: string, keys: string[]): string {
  const cfg = asObject(config);
  const localized = asObject(cfg[locale]);
  for (const key of keys) {
    const candidates = [localized[key], cfg[key], localized[key.replace(/Ar$/, '')], cfg[`${key}${locale === 'en' ? 'En' : 'Ar'}`]];
    for (const candidate of candidates) {
      const text = textOf(candidate, locale).trim();
      if (text) return text;
    }
  }
  return '';
}

function configValue(config: any, locale: string, keys: string[]): any {
  const cfg = asObject(config);
  const localized = asObject(cfg[locale]);
  for (const key of keys) {
    if (localized[key] !== undefined) return localized[key];
    if (cfg[key] !== undefined) return cfg[key];
    const alt = locale === 'en' ? `${key}En` : `${key}Ar`;
    if (cfg[alt] !== undefined) return cfg[alt];
  }
  return undefined;
}

// Public SEO follows the same rule on SSR and in the SPA: localized objects win,
// then explicit language fields, then a locale-correct page title. A flat Arabic
// seo.title must not leak into the English document title.
function pageDocumentTitle(seo: any, page: any, locale: string, fallback: string): string {
  const data = asObject(seo);
  const local = locale === 'en' ? 'en' : 'ar';
  const localizedTitle = data.title && typeof data.title === 'object' ? textOf(data.title, local) : '';
  const explicitTitle = textOf(local === 'en' ? (data.titleEn ?? data.title_en) : (data.titleAr ?? data.title_ar), local);
  const englishPageTitle = local === 'en' ? textOf(asObject(page).title_en, 'en') : '';
  const flatTitle = typeof data.title === 'string' ? data.title : '';
  return localizedTitle
    || explicitTitle
    || (englishPageTitle ? `MEDNOVA | ${englishPageTitle}` : '')
    || flatTitle
    || textOf(asObject(page).title, local)
    || fallback;
}

function settingsMap(settings: any[]): AnyRecord {
  const out: AnyRecord = {};
  for (const item of Array.isArray(settings) ? settings : []) {
    if (item?.key) out[item.key] = item.value;
  }
  return out;
}

function money(value: any, currency: string, locale: string): string {
  const amount = Number(value || 0);
  const code = currency || 'YER';
  try {
    return new Intl.NumberFormat(locale === 'en' ? 'en-US' : 'ar-YE', {
      style: 'currency', currency: code, maximumFractionDigits: 2,
    }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${code}`;
  }
}

function parseRoute(): Route {
  const parts = window.location.pathname.split('/').filter(Boolean);
  if (parts[0] !== 'store') return {kind: 'unknown'};
  if (parts[1] === 'preview' && parts[2]) return {kind: 'preview', token: decodeURIComponent(parts[2])};
  if (parts[1] === 'page' && parts[2]) return {kind: 'page', slug: decodeURIComponent(parts[2])};
  if (parts[1] === 'section' && parts[2]) return {kind: 'section', slug: decodeURIComponent(parts[2])};
  if (parts[1] === 'checkout') return {kind: 'checkout'};
  if (parts[1] === 'order' && parts[2]) {
    const params = new URLSearchParams(window.location.search);
    return {kind: 'order', orderNo: decodeURIComponent(parts[2]), token: params.get('token') || ''};
  }
  if (parts[1] === 'account') return {kind: 'account'};
  if (parts[1] === 'login') return {kind: 'login'};
  if (parts[1] === 'register') return {kind: 'register'};
  if (parts[1] === 'about') return {kind: 'about'};
  if (parts[1] === 'privacy') return {kind: 'privacy'};
  return {kind: 'root'};
}

function parseFilters(raw: string): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const pair of String(raw || '').split(',')) {
    const index = pair.indexOf(':');
    if (index <= 0 || index === pair.length - 1) continue;
    const code = pair.slice(0, index).trim();
    const value = pair.slice(index + 1).trim();
    if (!code || !value) continue;
    (out[code] ||= []).push(value);
  }
  return out;
}

function serializeFilters(filters: Record<string, string[]>): string {
  return Object.entries(filters).flatMap(([code, values]) => (Array.isArray(values) ? values : []).map((value) => `${code}:${value}`)).join(',');
}

function initialCatalog(): CatalogState {
  const params = new URLSearchParams(window.location.search);
  return {
    q: params.get('q') || '', categoryId: params.get('categoryId') || '',
    subcategoryId: params.get('subcategoryId') || '',
    profileCode: params.get('profileCode') || '', collectionId: params.get('collectionId') || '',
    filters: parseFilters(params.get('filters') || ''), sort: params.get('sort') || 'name',
    limit: Math.min(Math.max(Number(params.get('limit')) || 12, 1), 100),
    offset: Math.max(Number(params.get('offset')) || 0, 0),
  };
}

function emptyCatalog(limit = 12): CatalogState {
  return {q: '', categoryId: '', subcategoryId: '', profileCode: '', collectionId: '', filters: {}, sort: 'name', limit, offset: 0};
}

function pageKey(value: string): string {
  return value.replace(/^\/store\/page\//i, '').replace(/^\/+/, '').toLowerCase();
}

function productParams(source: AnyRecord): URLSearchParams {
  const params = new URLSearchParams();
  const put = (key: string, value: any) => {
    const text = textOf(value, 'ar').trim();
    if (text) params.set(key, text);
  };
  put('q', source.q ?? source.search ?? source.query);
  put('categoryId', source.categoryId ?? source.category_id);
  put('subcategoryId', source.subcategoryId ?? source.subcategory_id);
  put('profileCode', source.profileCode ?? source.profile_code);
  put('collectionId', source.collectionId ?? source.collection_id);
  put('sort', source.sort || 'name');
  put('limit', source.limit || 12);
  put('offset', source.offset || 0);
  const rawFilters = source.filters ?? source.fieldFilters;
  const filterString = typeof rawFilters === 'string' ? rawFilters
    : Object.entries(asObject(rawFilters)).flatMap(([code, values]) =>
      (Array.isArray(values) ? values : [values]).map((value) => `${code}:${textOf(value, 'ar')}`)).join(',');
  if (filterString) params.set('filters', filterString);
  params.set('channel', String(source.channel || DEFAULT_CHANNEL.code));
  return params;
}

function optionList(facet: AnyRecord, locale: string): {value: string; label: string}[] {
  const cfg = asObject(facet.config);
  const raw = cfg.options ?? cfg.values ?? cfg.items ?? facet.options ?? [];
  const values = Array.isArray(raw) ? raw : Object.entries(asObject(raw)).map(([value, label]) => ({value, label}));
  return values.map((item: any) => {
    if (typeof item === 'string' || typeof item === 'number') return {value: String(item), label: String(item)};
    if (Array.isArray(item)) return {value: String(item[0] ?? ''), label: textOf(item[1] ?? item[0], locale)};
    const obj = asObject(item);
    return {
      value: String(obj.value ?? obj.code ?? obj.id ?? ''),
      label: textOf(obj.label ?? obj.labelEn ?? obj.name ?? obj[locale] ?? obj.value ?? '', locale) || String(obj.value ?? ''),
    };
  }).filter((item: {value: string}) => item.value);
}

function normalizeImage(value: any): string {
  const url = textOf(Array.isArray(value) ? value[0] : value, 'ar').trim();
  return /^https?:\/\/[^\s<>"'\\]+$/i.test(url) || /^\/(?![\/\\])[^\s<>"'\\]*$/.test(url) ? url : '';
}

// Images, guides and document links share one narrow allowlist: absolute
// http(s) or a single-slash local path. Protocol-relative `//host`, backslash
// variants, data: URIs and markup are rejected before React sees them.
function safeDocumentHref(value: any): string {
  const url = textOf(value, 'ar').trim();
  return /^https?:\/\/[^\s<>"'\\]+$/i.test(url) || /^\/(?![\/\\])[^\s<>"'\\]*$/.test(url) ? url : '';
}

// Video embeds are only ever built server-side from a provider + id. Recheck
// the exact origin/path here so tampered payloads can never create a frame.
function safeVideoEmbed(value: any): string {
  const url = textOf(value, 'ar').trim();
  return /^https:\/\/(www\.youtube-nocookie\.com\/embed\/[A-Za-z0-9_-]{6,20}|player\.vimeo\.com\/video\/\d{1,12})$/.test(url) ? url : '';
}

// Published review counts for product cards. Read-only, bounded to 50 ids per
// request, and channel-scoped like the per-product review list.
function useReviewSummaries(items: AnyRecord[], channelCode: string): Record<string, AnyRecord> {
  const [summaries, setSummaries] = useState<Record<string, AnyRecord>>({});
  const ids = items.map((item) => String(item.id)).filter(Boolean).slice(0, 50);
  const key = ids.join(',');
  useEffect(() => {
    if (!key) { setSummaries({}); return; }
    let alive = true;
    const params = new URLSearchParams({productIds: key, channel: channelCode});
    apiRequest(`/api/store/reviews/summary?${params.toString()}`)
      .then((data: any) => {
        if (!alive) return;
        setSummaries(Object.fromEntries((data.items || []).map((row: AnyRecord) => [String(row.productId), row])));
      })
      .catch(() => { if (alive) setSummaries({}); });
    return () => { alive = false; };
  }, [key, channelCode]);
  return summaries;
}

function ProductCard({product, locale, currency, inCart, favorite, comparing, rating, onOpen, onAdd, onFavorite, onCompare, onQuote}: {
  product: AnyRecord; locale: string; currency: string; inCart: number; favorite: boolean; comparing: boolean;
  rating?: AnyRecord;
  onOpen: (id: string) => void; onAdd: (product: AnyRecord) => void;
  onFavorite: (product: AnyRecord) => void; onCompare: (product: AnyRecord) => void;
  onQuote?: (product: AnyRecord) => void;
}) {
  const name = locale === 'en' && textOf(product.name_en, 'en') ? textOf(product.name_en, 'en') : textOf(product.name, locale);
  const available = Number(product.available ?? 0);
  const image = normalizeImage(product.main_image ?? product.image);
  // Automatic spec line: only values that actually exist on the product, so
  // every card carries useful comparison data without inventing attributes.
  const specs = [
    product.brand ? `${locale === 'en' ? 'Brand' : 'الماركة'}: ${textOf(product.brand, locale)}` : '',
    product.origin_country ? `${locale === 'en' ? 'Origin' : 'المنشأ'}: ${textOf(product.origin_country, locale)}` : '',
    product.device_class ? `${locale === 'en' ? 'Class' : 'الفئة'}: ${textOf(product.device_class, locale)}` : '',
    product.size_label ? `${locale === 'en' ? 'Size' : 'المقاس'}: ${textOf(product.size_label, locale)}` : '',
  ].filter(Boolean).slice(0, 3);
  return <article className="ps-card">
    <button type="button" className="ps-card-media" onClick={() => onOpen(String(product.id))} aria-label={`${name} — ${locale === 'en' ? 'details' : 'تفاصيل'}`}>
      {image ? <img src={image} alt={name} loading="lazy" onError={(event) => { event.currentTarget.style.display = 'none'; }}/>
        : <span className="ps-card-icon"><Package size={28}/></span>}
      {available <= 0 && <span className="ps-out">{locale === 'en' ? 'Out of stock' : 'غير متاح'}</span>}
    </button>
    <button type="button" className="ps-fav-toggle" onClick={() => onFavorite(product)} aria-pressed={favorite}
      aria-label={`${favorite ? (locale === 'en' ? 'Remove from favourites' : 'إزالة من المفضلة') : (locale === 'en' ? 'Add to favourites' : 'إضافة للمفضلة')} — ${name}`}>
      <Heart size={16} fill={favorite ? 'currentColor' : 'none'}/>
    </button>
    <div className="ps-card-body">
      <span className="ps-card-badges">
        {textOf(product.category, locale) && <span className="ps-chip ps-chip-sm">{textOf(product.category, locale)}</span>}
        {product.rx_required && <span className="ps-chip ps-chip-sm ps-chip-rx">{locale === 'en' ? 'Rx' : 'بوصفة'}</span>}
        {String(product.controlled_schedule || 'none') !== 'none' && <span className="ps-chip ps-chip-sm ps-chip-controlled">{locale === 'en' ? 'Controlled' : 'مقيد'}</span>}
      </span>
      <h3><button type="button" onClick={() => onOpen(String(product.id))}>{name}</button></h3>
      <small dir="ltr">{textOf(product.sku, locale)}</small>
      {specs.length > 0 && <span className="ps-card-specs">{specs.join(' · ')}</span>}
      {Number(rating?.count || 0) > 0 && <span className="ps-card-rating ps-stars" aria-label={`${Number(rating.average).toFixed(1)} / 5, ${rating.count} ${locale === 'en' ? 'reviews' : 'تقييم'}`}>
        <Star size={13} fill="currentColor"/><b>{Number(rating.average).toFixed(1)}</b><span>({Number(rating.count)})</span>
      </span>}
      <div className="ps-card-bottom">
        <b>{money(product.price, currency, locale)}</b>
        <button type="button" className="ps-add" disabled={available <= 0} onClick={() => onAdd(product)}
          aria-label={`${locale === 'en' ? 'Add' : 'أضف'} ${name} ${inCart ? `(${inCart})` : ''}`}>
          <span>{locale === 'en' ? 'Add' : 'أضف'}</span><ShoppingCart size={14}/>
        </button>
      </div>
      <span className="ps-availability">{locale === 'en' ? 'Available' : 'متاح'}: {Number(available).toLocaleString(locale === 'en' ? 'en-US' : 'ar-YE')}</span>
      <button type="button" className="ps-compare-toggle" aria-pressed={comparing}
        onClick={() => onCompare(product)}
        aria-label={`${comparing ? (locale === 'en' ? 'Remove from compare' : 'إزالة من المقارنة') : (locale === 'en' ? 'Add to compare' : 'أضف للمقارنة')} — ${name}`}>
        <GitCompareArrows size={14}/>{comparing
          ? (locale === 'en' ? 'Comparing' : 'في المقارنة')
          : (locale === 'en' ? 'Compare' : 'قارن')}
      </button>
      {onQuote && <button type="button" className="ps-quote-btn" onClick={() => onQuote(product)}>
        <FileText size={13}/>{locale === 'en' ? 'Request a quote' : 'طلب سعر'}
      </button>}
    </div>
  </article>;
}

function ProductCollection({source, locale, currency, variant, cart, channelCode, favorites, compareIds, onOpen, onAdd, onFavorite, onCompare, onQuote}: {
  source: AnyRecord; locale: string; currency: string; variant: 'grid' | 'carousel';
  cart: CartLine[]; channelCode: string; favorites: string[]; compareIds: string[];
  onOpen: (id: string) => void; onAdd: (product: AnyRecord) => void;
  onFavorite: (product: AnyRecord) => void; onCompare: (product: AnyRecord) => void;
  onQuote?: (product: AnyRecord) => void;
}) {
  const [result, setResult] = useState<CatalogResponse>({items: [], total: 0, limit: 0, offset: 0});
  const [error, setError] = useState('');
  const ratings = useReviewSummaries(result.items, source.channel || channelCode);
  const key = JSON.stringify(source);
  useEffect(() => {
    let alive = true;
    setError('');
    const params = productParams({...source, channel: source.channel || channelCode});
    apiRequest(`/api/store/products?${params.toString()}`)
      .then((data: any) => { if (alive) setResult({items: data.items || [], total: Number(data.total || 0), limit: Number(data.limit || 0), offset: Number(data.offset || 0)}); })
      .catch(() => { if (alive) setError(locale === 'en' ? 'Could not load products.' : 'تعذر تحميل المنتجات.'); });
    return () => { alive = false; };
  }, [key, locale, channelCode]); // eslint-disable-line react-hooks/exhaustive-deps
  return <div className={variant === 'carousel' ? 'ps-carousel' : 'ps-product-grid'}>
    {error && <p role="status">{error}</p>}
    {!error && result.items.map((product) => <ProductCard key={product.id} product={product} locale={locale} currency={currency}
      inCart={cart.find((line) => line.productId === product.id)?.quantity || 0}
      favorite={favorites.includes(String(product.id))} comparing={compareIds.includes(String(product.id))}
      rating={ratings[String(product.id)]}
      onOpen={onOpen} onAdd={onAdd} onFavorite={onFavorite} onCompare={onCompare} onQuote={onQuote}/>)}
    {!error && !result.items.length && <p className="ps-empty" role="status">{locale === 'en' ? 'No products to show yet.' : 'لا توجد منتجات لعرضها حالياً.'}</p>}
  </div>;
}

// One anonymous impression per published promo block, counted only when the
// card actually enters the viewport. No identity, IP or URL is captured.
function PromoTracker({onImpress}: {onImpress: () => void}) {
  const ref = useRef<HTMLSpanElement>(null);
  const fired = useRef(false);
  useEffect(() => {
    const node = ref.current;
    if (!node || fired.current) return;
    // The visually hidden marker has no layout box; observe its section so the
    // impression fires only when the actual promotional card is visible.
    const target = node.parentElement || node;
    if (typeof IntersectionObserver === 'undefined') { fired.current = true; onImpress(); return; }
    const observer = new IntersectionObserver((entries) => {
      if (fired.current || !entries.some((entry) => entry.isIntersecting)) return;
      fired.current = true;
      onImpress();
      observer.disconnect();
    }, {threshold: 0.2});
    observer.observe(target);
    return () => observer.disconnect();
  }, [onImpress]);
  return <span ref={ref} className="ps-sr-only" aria-hidden="true"/>;
}

export default function PublicStorefront() {
  // Cookie presence only selects the return link; no session request is made here.
  // Guests keep the zero-session-probe storefront behaviour.
  const signedIn = typeof document !== 'undefined' && document.cookie.split(';').some((part) => part.trim().startsWith('mednova_csrf='));
  const cartKey = signedIn ? BUYER_CART_KEY : GUEST_CART_KEY;
  const [channelCode, setChannelCode] = useState(() => {
    try { return localStorage.getItem('mednova_store_channel') || DEFAULT_CHANNEL.code; } catch { return DEFAULT_CHANNEL.code; }
  });
  const [localeOverride, setLocaleOverride] = useState<'ar' | 'en' | ''>(() => {
    try {
      const saved = localStorage.getItem('mednova_store_locale');
      return saved === 'ar' || saved === 'en' ? saved : '';
    } catch { return ''; }
  });
  const [favorites, setFavorites] = useState<Favorite[]>(() => loadFavorites());
  const [recent, setRecent] = useState<RecentlyViewed[]>(() => loadRecentlyViewed());
  const [compare, setCompare] = useState<CompareItem[]>(() => loadCompare());
  const [compareOpen, setCompareOpen] = useState(false);
  const [shortcutHelp, setShortcutHelp] = useState(false);
  const [compareDetails, setCompareDetails] = useState<AnyRecord[]>([]);
  const [related, setRelated] = useState<AnyRecord[]>([]);
  const [favoritesOpen, setFavoritesOpen] = useState(false);
  const [route, setRoute] = useState<Route>(() => parseRoute());
  const [bootstrap, setBootstrap] = useState<any>(null);
  const [pageData, setPageData] = useState<any>(null);
  const [loadingBoot, setLoadingBoot] = useState(true);
  const [loadingPage, setLoadingPage] = useState(true);
  const [notice, setNotice] = useState('');
  const [catalog, setCatalog] = useState<CatalogResponse>({items: [], total: 0, limit: 12, offset: 0});
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [storeCategories, setStoreCategories] = useState<AnyRecord[]>([]);
  const [deliveryZones, setDeliveryZones] = useState<AnyRecord[]>([]);
  const [deliveryZoneCode, setDeliveryZoneCode] = useState(() => {
    try { return localStorage.getItem('mednova_store_zone') || ''; } catch { return ''; }
  });
  const [query, setQuery] = useState<CatalogState>(() => initialCatalog());
  const catalogRatings = useReviewSummaries(catalog.items, channelCode);
  const [searchDraft, setSearchDraft] = useState(() => initialCatalog().q);
  const [suggestions, setSuggestions] = useState<AnyRecord[]>([]);
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [detailId, setDetailId] = useState('');
  const [detail, setDetail] = useState<any>(null);
  const [detailError, setDetailError] = useState('');
  const [galleryIndex, setGalleryIndex] = useState(0);
  const [reviews, setReviews] = useState<AnyRecord[]>([]);
  const [reviewSummary, setReviewSummary] = useState<AnyRecord>({count: 0, average: 0, distribution: {}});
  const [reviewDraft, setReviewDraft] = useState({rating: 5, title: '', body: ''});
  const [reviewBusy, setReviewBusy] = useState(false);
  const [cart, setCart] = useState<CartLine[]>(() => signedIn ? loadBuyerCart() : loadGuestCart());
  const [cartOpen, setCartOpen] = useState(false);
  const [querySlug, setQuerySlug] = useState(() => new URLSearchParams(window.location.search).get('slug') || '');
  const [catalogView, setCatalogView] = useState<'grid' | 'list'>('grid');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [detailQty, setDetailQty] = useState(1);
  const [selectedOptionId, setSelectedOptionId] = useState('base');
  const [quoteProduct, setQuoteProduct] = useState<any>(null);
  const [quoteOption, setQuoteOption] = useState<any>(null);
  const openQuote = useCallback((product: AnyRecord, option: AnyRecord | null = null) => {
    setQuoteProduct(product);
    setQuoteOption(option);
  }, []);
  const [quoteQty, setQuoteQty] = useState('10');
  const [quoteNotes, setQuoteNotes] = useState('');
  const [quoteOrg, setQuoteOrg] = useState('');
  const [quoteOrgs, setQuoteOrgs] = useState<AnyRecord[]>([]);
  const [quoteBusy, setQuoteBusy] = useState(false);

  const channel = useMemo(() => asObject(pageData?.channel ?? bootstrap?.channel ?? DEFAULT_CHANNEL), [pageData, bootstrap]);
  const channelLocale = /^en(-|_|$)/i.test(String(channel.locale || '')) ? 'en' : 'ar';
  // Channel locale is the default; an explicit visitor choice persists across channels.
  const locale = localeOverride || channelLocale;
  // Loader inputs stay independent of the loaded page. Deriving them from pageData
  // makes each successful load retrigger the effect (preview tokens got consumed
  // repeatedly until the rate limit kicked in).
  const bootstrapChannel = useMemo(() => asObject(bootstrap?.channel ?? DEFAULT_CHANNEL), [bootstrap]);
  const channels = useMemo(() => {
    const seen = new Set<string>();
    return (Array.isArray(bootstrap?.channels) ? bootstrap.channels : [])
      .map((item: AnyRecord) => asObject(item))
      .filter((item: AnyRecord) => {
        const code = String(item.code || '').trim();
        if (!code || seen.has(code)) return false;
        seen.add(code);
        return true;
      });
  }, [bootstrap]);
  const bootstrapChannelCode = channelCode;
  const bootstrapLocale = /^en(-|_|$)/i.test(String(bootstrapChannel.locale || '')) ? 'en' : 'ar';
  const localeRef = useRef(locale);
  localeRef.current = locale;
  const lastChannelRef = useRef(channelCode);
  const dir = locale === 'en' ? 'ltr' : 'rtl';
  const currency = String(channel.currency || 'YER');
  const selectedZone = deliveryZones.find((zone: AnyRecord) => String(zone.code) === deliveryZoneCode) || null;
  const settings = useMemo(() => settingsMap(bootstrap?.settings), [bootstrap]);
  const storeName = configText(channel.settings, locale, ['store_name', 'name', 'title'])
    || textOf(settings.store_name, locale) || textOf(channel.name, locale);
  const slogan = configText(channel.settings, locale, ['store_slogan', 'slogan'])
    || textOf(settings.store_slogan, locale);
  const address = configText(channel.settings, locale, ['store_address', 'address'])
    || textOf(settings.store_address, locale);
  const phone = configText(channel.settings, locale, ['store_phone', 'phone'])
    || textOf(settings.store_phone, locale);
  // Configured fulfilment copy only — never a computed or promised server date.
  // The visitor's delivery zone adds ETA/fee context; checkout recalculates both.
  const zoneDelivery = selectedZone
    ? `${locale === 'en' ? (selectedZone.nameEn || selectedZone.name) : selectedZone.name} · ${Number(selectedZone.etaMinDays)}-${Number(selectedZone.etaMaxDays)} ${locale === 'en' ? 'days' : 'يوم'} · ${money(selectedZone.fee, currency, locale)}`
    : '';
  const deliveryText = [
    configText(channel.settings, locale, ['delivery_estimate', 'deliveryText', 'delivery'])
      || textOf(settings.delivery_estimate ?? settings.deliveryText, locale),
    zoneDelivery,
  ].filter(Boolean).join(' · ');

  // Published modules arrive on the product detail; draft modules only arrive
  // through an admin-issued preview token. Raw page blocks never qualify.
  const contentModules = useMemo(() => {
    const raw = detail?.contentModules ?? pageData?.contentModules;
    return (Array.isArray(raw) ? raw : []).filter((module: AnyRecord) => module
      && typeof module.moduleType === 'string' && module.config && typeof module.config === 'object');
  }, [detail, pageData]);

  // Anonymous, bounded interaction counters. No identity, IP, URL or free-form
  // data leaves the browser; preview drafts are never counted.
  const reportInteraction = useCallback((eventType: string, productId: string, module?: AnyRecord, target?: string) => {
    if (!productId || route.kind === 'preview') return;
    const body: AnyRecord = {eventType, productId, channelCode};
    if (module?.id) body.moduleId = String(module.id);
    if (target) body.target = target;
    void apiRequest('/api/store/telemetry', {method: 'POST', body}).catch(() => {});
  }, [channelCode, route.kind]);

  // Promo counters are anonymous like telemetry, but measure published blocks
  // instead of products. An unpublished code is rejected by the server.
  const reportPromo = useCallback((block: AnyRecord, eventType: 'impression' | 'click') => {
    if (route.kind === 'preview') return;
    const config = asObject(block.config);
    const promoCode = String(config.promoCode || block.code || '').trim();
    if (!/^[A-Za-z0-9_.:-]{1,60}$/.test(promoCode)) return;
    const body = {
      channelCode,
      pageSlug: String(pageData?.page?.slug || '').slice(0, 120),
      blockKey: String(block.id || block.code || promoCode).slice(0, 80),
      promoCode, eventType,
    };
    void apiRequest('/api/store/promo-events', {method: 'POST', body}).catch(() => {});
  }, [channelCode, pageData, route.kind]);

  useEffect(() => {
    let alive = true;
    apiRequest('/api/store/delivery-zones')
      .then((data: any) => {
        if (!alive) return;
        const zones = Array.isArray(data?.zones) ? data.zones : [];
        setDeliveryZones(zones);
        if (!zones.some((zone: AnyRecord) => String(zone.code) === deliveryZoneCode)) {
          setDeliveryZoneCode(String(zones[0]?.code || ''));
        }
      })
      .catch(() => { if (alive) setDeliveryZones([]); });
    return () => { alive = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    try { if (deliveryZoneCode) localStorage.setItem('mednova_store_zone', deliveryZoneCode); } catch { /* storage disabled */ }
  }, [deliveryZoneCode]);

  useEffect(() => {
    const onPop = () => {
      const next = parseRoute();
      setRoute(next);
      if (next.kind !== 'section') {
        setQuery((current) => (current.categoryId ? {...current, categoryId: '', offset: 0} : current));
      }
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  useEffect(() => {
    const term = searchDraft.trim();
    if (!suggestOpen || term.length < 2) { setSuggestions([]); return; }
    let alive = true;
    const timer = window.setTimeout(() => {
      apiRequest(`/api/store/suggest?q=${encodeURIComponent(term)}&limit=8`)
        .then((data: any) => { if (alive) setSuggestions(Array.isArray(data.items) ? data.items : []); })
        .catch(() => { if (alive) setSuggestions([]); });
    }, 220);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [searchDraft, suggestOpen, channelCode]);

  useEffect(() => {
    setGalleryIndex(0);
    const empty = {count: 0, average: 0, distribution: {}};
    if (!detailId) { setReviews([]); setReviewSummary(empty); return; }
    let alive = true;
    apiRequest(`/api/store/products/${encodeURIComponent(detailId)}/reviews?channel=${encodeURIComponent(channelCode)}&limit=10`)
      .then((data: any) => {
        if (!alive) return;
        setReviews(Array.isArray(data.items) ? data.items : []);
        setReviewSummary(data.summary || empty);
      })
      .catch(() => { if (alive) { setReviews([]); setReviewSummary(empty); } });
    return () => { alive = false; };
  }, [detailId, channelCode]);

  useEffect(() => {
    let alive = true;
    setLoadingBoot(true);
    Promise.allSettled([
      apiRequest(`/api/store/bootstrap?channel=${encodeURIComponent(channelCode)}`),
      apiRequest(`/api/store/categories?channel=${encodeURIComponent(channelCode)}`),
    ]).then(([boot, categories]) => {
      if (!alive) return;
      if (boot.status === 'fulfilled') setBootstrap(boot.value);
      else setNotice(localeRef.current === 'en' ? 'Some store settings could not be loaded.' : 'تعذر تحميل بعض إعدادات المتجر؛ يتم عرض الكتالوج المتاح.');
      setStoreCategories(categories.status === 'fulfilled' && Array.isArray((categories.value as any)?.categories)
        ? (categories.value as any).categories : []);
    }).finally(() => { if (alive) setLoadingBoot(false); });
    return () => { alive = false; };
  }, [channelCode]);

  // A section URL is the source of truth: when categories arrive (or the URL
  // changes) scope the catalog to that section without waiting for a click.
  useEffect(() => {
    if (route.kind !== 'section') return;
    const category = findCategoryBySlug(storeCategories, route.slug || '');
    if (!category) return;
    setQuery((current) => String(current.categoryId) === String(category.id)
      ? current : {...current, categoryId: String(category.id), offset: 0});
  }, [route.kind, route.slug, storeCategories]);

  useEffect(() => {
    let alive = true;
    if (!['root', 'page', 'preview'].includes(route.kind)) {
      setPageData(null);
      setLoadingPage(false);
      return () => { alive = false; };
    }
    setLoadingPage(true);
    setPageData(null);
    const fallback = async () => {
      const pages = bootstrap?.pages || [];
      return pages.find((page: AnyRecord) => page.page_type === 'home') || pages[0];
    };
    const load = async () => {
      if (route.kind === 'preview' && route.token) {
        const data: any = await apiRequest(`/api/store/preview/${encodeURIComponent(route.token)}`);
        return data;
      }
      const fallbackPage = await fallback();
      const slug = route.slug || (route.kind === 'root' ? querySlug : '') || fallbackPage?.slug;
      if (!slug) return null;
      return await apiRequest(`/api/store/pages/${encodeURIComponent(slug)}?channel=${encodeURIComponent(bootstrapChannelCode)}`);
    };
    load()
      .then((data: any) => { if (alive) setPageData(data || null); })
      .catch((error: any) => {
        if (!alive) return;
        setPageData(null);
        const messageLocale = localeRef.current;
        setNotice(route.kind === 'preview'
          ? (messageLocale === 'en' ? 'Preview link is invalid or expired.' : 'رابط المعاينة غير صالح أو منتهٍ.')
          : (error?.status === 404 ? '' : messageLocale === 'en' ? 'The page could not be loaded; showing the catalog.' : 'تعذر تحميل الصفحة؛ يتم عرض الكتالوج.'));
      })
      .finally(() => { if (alive) setLoadingPage(false); });
    return () => { alive = false; };
  }, [route.kind, route.slug, route.token, bootstrap, bootstrapChannelCode, querySlug, bootstrapLocale]);

  useEffect(() => {
    const params = productParams({...query, filters: serializeFilters(query.filters), channel: channelCode});
    let alive = true;
    setCatalogLoading(true);
    apiRequest(`/api/store/search?${params.toString()}`)
      .then((data: any) => {
        if (!alive) return;
        setCatalog({items: data.items || [], total: Number(data.total || 0), limit: Number(data.limit || 12), offset: Number(data.offset || 0)});
      })
      .catch(() => { if (alive) { setCatalog({items: [], total: 0, limit: query.limit, offset: query.offset}); setNotice(localeRef.current === 'en' ? 'Catalog is temporarily unavailable.' : 'الكتالوج غير متاح حالياً.'); } })
      .finally(() => { if (alive) setCatalogLoading(false); });
    return () => { alive = false; };
  }, [query.q, query.categoryId, query.subcategoryId, query.profileCode, query.collectionId, query.sort, query.limit, query.offset, serializeFilters(query.filters), channelCode, bootstrapLocale]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!['root', 'page'].includes(route.kind)) return;
    const params = new URLSearchParams();
    if (query.q) params.set('q', query.q);
    if (query.categoryId && route.kind !== 'section') params.set('categoryId', query.categoryId);
    if (query.subcategoryId) params.set('subcategoryId', query.subcategoryId);
    if (query.profileCode) params.set('profileCode', query.profileCode);
    if (query.collectionId) params.set('collectionId', query.collectionId);
    const filters = serializeFilters(query.filters);
    if (filters) params.set('filters', filters);
    if (query.sort !== 'name') params.set('sort', query.sort);
    if (query.limit !== 12) params.set('limit', String(query.limit));
    if (query.offset) params.set('offset', String(query.offset));
    if (route.kind === 'root' && querySlug) params.set('slug', querySlug);
    const search = params.toString();
    window.history.replaceState({}, '', `${window.location.pathname}${search ? `?${search}` : ''}`);
  }, [query, route.kind, querySlug]);

  useEffect(() => {
    if (route.kind !== 'section') return;
    const category = findCategoryBySlug(storeCategories, route.slug || '');
    if (!category) return;
    document.title = `${sectionName(category, locale)} | ${storeName || 'MEDNOVA'}`;
  }, [route.kind, route.slug, storeCategories, locale, storeName]);

  useEffect(() => {
    if (route.kind === 'checkout') document.title = `${locale === 'en' ? 'Checkout' : 'إتمام الطلب'} | ${storeName || 'MEDNOVA'}`;
    else if (route.kind === 'order') document.title = `${locale === 'en' ? 'Order' : 'الطلب'} ${route.orderNo || ''} | ${storeName || 'MEDNOVA'}`;
    else if (route.kind === 'account') document.title = `${locale === 'en' ? 'My orders' : 'طلباتي'} | ${storeName || 'MEDNOVA'}`;
    else if (route.kind === 'login') document.title = `${locale === 'en' ? 'Sign in' : 'تسجيل الدخول'} | ${storeName || 'MEDNOVA'}`;
    else if (route.kind === 'register') document.title = `${locale === 'en' ? 'Create account' : 'إنشاء حساب'} | ${storeName || 'MEDNOVA'}`;
    else if (route.kind === 'about') document.title = `${locale === 'en' ? 'About us' : 'من نحن'} | ${storeName || 'MEDNOVA'}`;
    else if (route.kind === 'privacy') document.title = `${locale === 'en' ? 'Privacy policy' : 'سياسة الخصوصية'} | ${storeName || 'MEDNOVA'}`;
  }, [route.kind, route.orderNo, locale, storeName]);

  useEffect(() => {
    if (!['root', 'page'].includes(route.kind)) return;
    const page = asObject(pageData?.page);
    document.title = pageDocumentTitle(page.seo, page, locale, storeName || 'MEDNOVA');
    const description = textOf(asObject(page.seo).description, locale);
    if (description) {
      let meta = document.querySelector('meta[name="description"]');
      if (!meta) { meta = document.createElement('meta'); meta.setAttribute('name', 'description'); document.head.appendChild(meta); }
      meta.setAttribute('content', description);
    }
  }, [pageData, storeName, locale, route.kind]);

  useEffect(() => {
    if (signedIn) saveBuyerCart(cart); else saveGuestCart(cart);
  }, [cart, signedIn]);
  useEffect(() => { saveFavorites(favorites); }, [favorites]);
  useEffect(() => { saveRecentlyViewed(recent); }, [recent]);
  useEffect(() => { saveCompare(compare); }, [compare]);
  useEffect(() => {
    if (!compareOpen || !compare.length) { setCompareDetails([]); return; }
    let alive = true;
    Promise.allSettled(compare.map((item) => apiRequest(`/api/store/products/${encodeURIComponent(item.productId)}?channel=${encodeURIComponent(channelCode)}`)))
      .then((results) => {
        if (!alive) return;
        setCompareDetails(results.map((result, index) => result.status === 'fulfilled'
          ? asObject(asObject(result.value).item ?? result.value) : asObject(compare[index])));
      });
    return () => { alive = false; };
  }, [compareOpen, compare, channelCode]);

  // Channel prices differ; refresh local snapshots so the drawer never shows a
  // stale price after the visitor switches channel. The server still confirms
  // prices when an order is finally placed.
  useEffect(() => {
    if (lastChannelRef.current === channelCode) return;
    lastChannelRef.current = channelCode;
    const ids = [...new Set([
      ...cart.map((line) => String(line.productId)),
      ...recent.map((item) => item.productId),
    ])].filter(Boolean);
    if (!ids.length) return;
    let alive = true;
    Promise.allSettled(ids.map((id) => apiRequest(`/api/store/products/${encodeURIComponent(id)}?channel=${encodeURIComponent(channelCode)}`)))
      .then((results) => {
        if (!alive) return;
        const prices = new Map<string, number>();
        const variantPrices = new Map<string, number>();
        for (const result of results) {
          if (result.status !== 'fulfilled') continue;
          const item = asObject(asObject(result.value).item ?? result.value);
          const id = String(item.id ?? '');
          const price = Number(item.price);
          if (id && Number.isFinite(price) && price >= 0) prices.set(id, price);
          for (const option of Array.isArray(item.purchaseOptions) ? item.purchaseOptions : []) {
            const variantId = String(asObject(option).variantId || '');
            const optionPrice = Number(asObject(option).price);
            if (variantId && Number.isFinite(optionPrice) && optionPrice >= 0) variantPrices.set(variantId, optionPrice);
          }
        }
        if (!prices.size) return;
        setCart((current) => current.map((line) => prices.has(String(line.productId))
          ? {...line, price: line.variantId && variantPrices.has(line.variantId)
            ? variantPrices.get(line.variantId) as number
            : line.variantId ? line.price : prices.get(String(line.productId)) as number} : line));
        setRecent((current) => current.map((item) => prices.has(item.productId)
          ? {...item, price: prices.get(item.productId) as number} : item));
        setNotice(localeRef.current === 'en'
          ? 'Prices were refreshed for the selected channel.'
          : 'تم تحديث الأسعار للقناة المختارة.');
      });
    return () => { alive = false; };
  }, [channelCode]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!detailId) { setDetail(null); return; }
    let alive = true;
    setDetail(null);
    setDetailError('');
    setDetailQty(1);
    setSelectedOptionId('base');
    setGalleryIndex(0);
    apiRequest(`/api/store/products/${encodeURIComponent(detailId)}?channel=${encodeURIComponent(channelCode)}`)
      .then((data: any) => {
        if (!alive) return;
        const item = data.item || data;
        setDetail(item);
        reportInteraction('product_view', String(item.id || ''));
        setRecent((current) => rememberViewed(current, {
          productId: String(item.id ?? ''),
          sku: textOf(item.sku, locale),
          name: textOf(item.name, locale),
          nameEn: textOf(item.name_en, 'en'),
          category: textOf(item.category, locale),
          price: Number(item.price || 0),
          image: normalizeImage(item.main_image ?? item.image),
          available: Number(item.available || 0),
        }));
      })
      .catch(() => { if (alive) setDetailError(locale === 'en' ? 'Product details are not available.' : 'تعذر تحميل تفاصيل المنتج.'); });
    return () => { alive = false; };
  }, [detailId, channelCode, locale, reportInteraction]);

  useEffect(() => {
    setRelated([]);
    const category = asObject(detail?.category);
    const categoryId = String(detail?.category_id ?? detail?.categoryId ?? category.id ?? '');
    if (!detail || !categoryId) return;
    let alive = true;
    const params = productParams({categoryId, limit: 5, channel: channelCode});
    apiRequest(`/api/store/products?${params.toString()}`)
      .then((data: any) => {
        if (!alive) return;
        setRelated((Array.isArray(data?.items) ? data.items : [])
          .filter((item: AnyRecord) => String(item.id) !== String(detail.id))
          .slice(0, 4));
      })
      .catch(() => { /* related products are optional */ });
    return () => { alive = false; };
  }, [detail, channelCode]);

  // Keyboard shortcuts are registered after the gallery helpers below so
  // Arrow keys can move between product images while the modal is open.

  const addToCart = useCallback((product: AnyRecord, qty: number = 1, option: AnyRecord | null = null) => {
    const amount = Math.max(1, Math.min(9999, Math.round(Number(qty) || 1)));
    const pack = option || {};
    setCart((current) => {
      let next = current;
      for (let i = 0; i < amount; i++) {
        next = addCartLine(next, {
          productId: product.id, sku: pack.sku || product.sku, name: pack.name || product.name,
          price: Number(pack.price ?? product.price ?? 0), quantity: 1,
          optionId: pack.optionId || 'base', variantId: pack.variantId || null,
          variantSku: pack.variantSku || pack.sku || null, variantName: pack.variantName || pack.name || null,
          unitId: pack.unitId || null, unitLabel: pack.unitLabel || null,
          packLabel: pack.label || pack.packLabel || null,
        }, cartKey);
      }
      return next;
    });
    const productName = locale === 'en' && textOf(product.name_en, 'en') ? textOf(product.name_en, 'en') : textOf(product.name, locale);
    setNotice(locale === 'en' ? `Added ${productName} to cart.` : `تمت إضافة ${productName} إلى السلة.`);
  }, [cartKey, locale]);
  const changeLineQuantity = useCallback((lineKey: string, quantity: number) => {
    setCart((current) => updateCartLineByKey(current, lineKey, clampQuantity(quantity), cartKey));
  }, [cartKey]);
  const removeLineByKey = useCallback((lineKey: string) => setCart((current) => removeCartLineByKey(current, lineKey, cartKey)), [cartKey]);
  const toggleProductFavorite = useCallback((product: AnyRecord) => setFavorites((current) => toggleFavorite(current, {
    productId: String(product.id ?? product.sku ?? ''),
    sku: textOf(product.sku, locale),
    name: locale === 'en' && textOf(product.name_en, 'en') ? textOf(product.name_en, 'en') : textOf(product.name, locale),
    price: Number(product.price || 0),
    image: normalizeImage(product.main_image ?? product.image),
  })), [locale]);
  const toggleProductCompare = useCallback((product: AnyRecord) => {
    const snapshot = {
      productId: String(product.id ?? product.sku ?? ''),
      sku: textOf(product.sku, locale),
      name: textOf(product.name, locale),
      nameEn: textOf(product.name_en, 'en'),
      category: textOf(product.category, locale),
      price: Number(product.price || 0),
      image: normalizeImage(product.main_image ?? product.image),
      available: Number(product.available || 0),
    };
    if (!isComparing(compare, snapshot.productId) && compare.length >= 4) {
      setNotice(locale === 'en' ? 'You can compare up to 4 products.' : 'يمكنك مقارنة 4 منتجات كحد أقصى.');
    }
    setCompare((current) => toggleCompare(current, snapshot));
  }, [compare, locale]);
  const refreshReviews = useCallback(async (id: string) => {
    const data: any = await apiRequest(`/api/store/products/${encodeURIComponent(id)}/reviews?channel=${encodeURIComponent(channelCode)}&limit=10`);
    setReviews(Array.isArray(data.items) ? data.items : []);
    setReviewSummary(data.summary || {count: 0, average: 0, distribution: {}});
  }, [channelCode]);
  const submitReview = useCallback(async () => {
    if (!detailId || !signedIn || reviewBusy) return;
    if (reviewDraft.body.trim().length < 2) {
      setNotice(locale === 'en' ? 'Please write a short review.' : 'اكتب مراجعة قصيرة من فضلك.');
      return;
    }
    setReviewBusy(true);
    try {
      await apiRequest('/api/store/reviews', {method: 'POST', body: {
        productId: detailId, rating: reviewDraft.rating, title: reviewDraft.title,
        body: reviewDraft.body, channelCode,
      }});
      setReviewDraft({rating: 5, title: '', body: ''});
      await refreshReviews(detailId);
      setNotice(locale === 'en' ? 'Review sent for moderation.' : 'تم إرسال المراجعة للمراجعة.');
    } catch (error: any) {
      setNotice(error?.code === 'DUPLICATE_REVIEW' || error?.code === '23505'
        ? (locale === 'en' ? 'You already reviewed this product.' : 'لقد راجعت هذا المنتج مسبقاً.')
        : (locale === 'en' ? 'The review could not be sent.' : 'تعذر إرسال المراجعة.'));
    } finally { setReviewBusy(false); }
  }, [channelCode, detailId, locale, refreshReviews, reviewBusy, reviewDraft, signedIn]);
  const markHelpful = useCallback(async (reviewId: string) => {
    if (!signedIn) return;
    try {
      const data: any = await apiRequest(`/api/store/reviews/${encodeURIComponent(reviewId)}/helpful`, {method: 'POST', body: {}});
      setReviews((current) => current.map((item) => item.id === reviewId ? {...item, helpful_count: data.helpfulCount} : item));
    } catch { /* keep the last known count */ }
  }, [signedIn]);
  useEffect(() => {
    apiRequest('/api/store/quote-organizations').then((d: any) => {
      setQuoteOrgs(d.items || []);
      setQuoteOrg((current) => current || (d.items || [])[0]?.id || '');
    }).catch(() => {});
  }, []);
  const submitQuote = async () => {
    if (!quoteProduct || !quoteOrg || !Number(quoteQty)) {
      setNotice(locale === 'en' ? 'Select an organisation and a quantity.' : 'اختر المنشأة وأدخل الكمية.');
      return;
    }
    setQuoteBusy(true);
    try {
      await apiRequest('/api/store/quotes', { method: 'POST', body: {
        organizationId: quoteOrg, notes: quoteNotes || undefined,
        lines: [{
          productId: quoteProduct.id, quantity: Number(quoteQty), notes: quoteNotes || undefined,
          variantId: quoteOption?.variantId || undefined, unitId: quoteOption?.unitId || undefined,
        }],
      }});
      setNotice(locale === 'en' ? 'Price request sent. Our sales team will reply shortly.' : 'تم إرسال طلب السعر — سيرد عليك فريق المبيعات قريباً.');
      setQuoteProduct(null); setQuoteOption(null); setQuoteNotes(''); setQuoteQty('10');
    } catch (e: any) { setNotice(locale === 'en' ? 'Could not send the request: ' + e.message : 'تعذر إرسال الطلب: ' + e.message); }
    finally { setQuoteBusy(false); }
  };
  const favoriteIds = useMemo(() => favorites.map((item) => item.productId), [favorites]);
  const compareIds = useMemo(() => compare.map((item) => item.productId), [compare]);
  // The detail API returns sanitized media objects (generated views, curated
  // images, variants and published image modules). Older/shareable payloads
  // with only `images` still work through the same narrow image allowlist.
  const galleryMedia = useMemo(() => {
    const productName = locale === 'en' && textOf(detail?.name_en, 'en')
      ? textOf(detail.name_en, 'en') : textOf(detail?.name, locale);
    const fromApi = Array.isArray(detail?.media) ? detail.media.map((entry: any) => {
      const src = normalizeImage(entry?.src ?? entry?.url ?? entry);
      if (!src) return null;
      return {
        src,
        alt: textOf(entry?.alt, locale) || productName,
        kind: String(entry?.kind || 'image'),
      };
    }).filter(Boolean) : [];
    if (fromApi.length) return fromApi.slice(0, 12);
    const raw = Array.isArray(detail?.images) ? detail.images : [];
    const extra = typeof detail?.images === 'string' ? (() => { try { return JSON.parse(detail.images); } catch { return []; } })() : [];
    const all = [...raw, ...(Array.isArray(extra) ? extra : []), detail?.main_image];
    return [...new Set(all.map((item: any) => normalizeImage(item)).filter(Boolean))]
      .slice(0, 12)
      .map((src) => ({ src, alt: productName, kind: 'image' }));
  }, [detail, locale]);
  const galleryImages = useMemo(() => galleryMedia.map((item) => item.src), [galleryMedia]);
  const activeGallery = galleryMedia[Math.min(galleryIndex, Math.max(galleryMedia.length - 1, 0))] || null;
  const selectGalleryImage = useCallback((index: number) => {
    if (!detailId || index < 0 || index >= galleryImages.length) return;
    setGalleryIndex(index);
    // Anonymous, bounded counter: no identity, URL or free-form data.
    reportInteraction('module_click', detailId, undefined, 'image');
  }, [detailId, galleryImages.length, reportInteraction]);

  // Keyboard shortcuts mirror the familiar storefront shell: / focuses search,
  // c/f open cart/favourites, ? shows hints, Escape closes any overlay, and the
  // arrow keys move through the product gallery. Typing fields are never
  // interrupted, so Arabic text entry stays untouched.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setDetailId(''); setCartOpen(false); setFavoritesOpen(false); setCompareOpen(false); setShortcutHelp(false);
        return;
      }
      const target = event.target as HTMLElement | null;
      const typing = target && (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable);
      if (typing) return;
      if (detailId && galleryImages.length > 1
        && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
        event.preventDefault();
        const step = event.key === 'ArrowRight' ? 1 : -1;
        selectGalleryImage((galleryIndex + step + galleryImages.length) % galleryImages.length);
        return;
      }
      if (event.metaKey || event.ctrlKey) {
        if (event.key.toLowerCase() === 'k') {
          event.preventDefault();
          document.getElementById('ps-search')?.focus();
        }
        return;
      }
      if (event.altKey) return;
      if (event.key === '/') { event.preventDefault(); document.getElementById('ps-search')?.focus(); }
      else if (event.key.toLowerCase() === 'c') setCartOpen(true);
      else if (event.key.toLowerCase() === 'f') setFavoritesOpen(true);
      else if (event.key === '?') setShortcutHelp((current) => !current);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [detailId, galleryIndex, galleryImages.length, selectGalleryImage]);
  const cartCount = cart.reduce((sum, line) => sum + line.quantity, 0);
  const subtotal = cart.reduce((sum, line) => sum + line.quantity * Number(line.price || 0), 0);
  // Real, counted values from the catalog itself — these drive the new
  // group/type/brand/material filters instead of hand-written test data.
  const filterOptions = useMemo(() => asObject(bootstrap?.filterOptions), [bootstrap]);
  const optionGroups: [string, string, any][] = [
    ['productType', locale === 'en' ? 'Product type' : 'نوع المنتج', Package],
    ['brand', locale === 'en' ? 'Brand' : 'العلامة التجارية', Heart],
    ['manufacturer', locale === 'en' ? 'Manufacturer' : 'الشركة المصنعة', Package],
    ['country', locale === 'en' ? 'Origin country' : 'بلد المنشأ', Globe2],
    ['color', locale === 'en' ? 'Colour' : 'اللون', Heart],
    ['size', locale === 'en' ? 'Size' : 'المقاس', Search],
    ['material', locale === 'en' ? 'Material' : 'مادة الصنع', Package],
  ];
  const displayItems = catalog.items || [];
  const specialFilterKeys = ['minPrice', 'maxPrice', 'inStock', ...optionGroups.map(([key]) => key)];
  const setServerFilter = (code: string, value: string, on: boolean) => setQuery((current) => {
    const filters = {...current.filters};
    const values = new Set(filters[code] || []);
    if (on) values.add(value); else values.delete(value);
    if (values.size) filters[code] = [...values]; else delete filters[code];
    return {...current, filters, offset: 0};
  });
  const clearExtraFilters = () => setQuery((current) => {
    const filters = {...current.filters};
    for (const key of specialFilterKeys) delete filters[key];
    return {...current, filters, offset: 0};
  });
  const removeActiveChip = (key: string) => {
    if (key === 'q') { setQuery((c) => ({...c, q: '', offset: 0})); setSearchDraft(''); return; }
    if (key === 'categoryId') {
      if (isSection) { goHome(); return; }
      setQuery((c) => ({...c, categoryId: '', subcategoryId: '', offset: 0}));
      return;
    }
    if (key === 'subcategoryId') { setQuery((c) => ({...c, subcategoryId: '', offset: 0})); return; }
    const sep = key.indexOf('::');
    if (sep > 0) setServerFilter(key.slice(0, sep), key.slice(sep + 2), false);
  };

  const scrollToCatalog = () => {
    window.setTimeout(() => document.getElementById('ps-catalog')?.scrollIntoView({behavior: 'smooth', block: 'start'}), 0);
  };
  const goHome = () => {
    window.history.pushState({}, '', '/store');
    setRoute(parseRoute());
    setQuery((current) => emptyCatalog(current.limit));
    setSearchDraft('');
    setQuerySlug('');
    setDetailId('');
    setNotice('');
    window.scrollTo({top: 0, behavior: 'smooth'});
  };
  const openSection = (category: AnyRecord) => {
    const slug = categorySlug(category);
    if (!slug) return;
    window.history.pushState({}, '', `/store/section/${encodeURIComponent(slug)}`);
    setRoute(parseRoute());
    setQuery((current) => ({...emptyCatalog(current.limit), categoryId: String(category.id || '')}));
    setSearchDraft('');
    setDetailId('');
    setNotice('');
    setFiltersOpen(false);
    window.scrollTo({top: 0, behavior: 'smooth'});
  };
  const openCheckout = () => {
    setCartOpen(false);
    if (!signedIn) {
      window.history.pushState({}, '', '/store/login?returnTo=%2Fstore%2Fcheckout');
      setRoute(parseRoute());
      setDetailId('');
      window.scrollTo({top: 0, behavior: 'smooth'});
      return;
    }
    window.history.pushState({}, '', '/store/checkout');
    setRoute(parseRoute());
    setDetailId('');
    window.scrollTo({top: 0, behavior: 'smooth'});
  };
  const openOrder = (orderNo: string, token: string) => {
    if (!orderNo) return;
    const query = token ? `?token=${encodeURIComponent(token)}` : '';
    window.history.pushState({}, '', `/store/order/${encodeURIComponent(orderNo)}${query}`);
    setRoute(parseRoute());
    setDetailId('');
    setCartOpen(false);
    window.scrollTo({top: 0, behavior: 'smooth'});
  };
  const openAccount = () => {
    window.history.pushState({}, '', '/store/account');
    setRoute(parseRoute());
    setDetailId('');
    setCartOpen(false);
    window.scrollTo({top: 0, behavior: 'smooth'});
  };
  const openLogin = (returnTo?: string) => {
    const target = returnTo ? `/store/login?returnTo=${encodeURIComponent(returnTo)}` : '/store/login';
    window.history.pushState({}, '', target);
    setRoute(parseRoute());
    setDetailId('');
    setCartOpen(false);
    window.scrollTo({top: 0, behavior: 'smooth'});
  };
  const openRegister = (returnTo?: string) => {
    const target = returnTo ? `/store/register?returnTo=${encodeURIComponent(returnTo)}` : '/store/register';
    window.history.pushState({}, '', target);
    setRoute(parseRoute());
    setDetailId('');
    setCartOpen(false);
    window.scrollTo({top: 0, behavior: 'smooth'});
  };
  const openAbout = () => {
    window.history.pushState({}, '', '/store/about');
    setRoute(parseRoute());
    setDetailId('');
    setCartOpen(false);
    window.scrollTo({top: 0, behavior: 'smooth'});
  };
  const openPrivacy = () => {
    window.history.pushState({}, '', '/store/privacy');
    setRoute(parseRoute());
    setDetailId('');
    setCartOpen(false);
    window.scrollTo({top: 0, behavior: 'smooth'});
  };
  const finishOrder = (orderNo: string, token: string) => {
    const empty: CartLine[] = [];
    setCart(empty);
    (signedIn ? saveBuyerCart : saveGuestCart)(empty);
    openOrder(orderNo, token);
  };
  const reorderLines = (lines: AnyRecord[]) => {
    const next = (Array.isArray(lines) ? lines : [])
      .map((line) => normalizeLine(line))
      .filter((line): line is CartLine => Boolean(line));
    if (!next.length) return;
    setCart(next);
    (signedIn ? saveBuyerCart : saveGuestCart)(next);
    openCheckout();
  };
  const navigateToPage = (slug: string) => {
    const normalized = slug.replace(/^\/store\/page\//i, '').replace(/^\/+/, '');
    if (!normalized) return goHome();
    window.history.pushState({}, '', `/store/page/${encodeURIComponent(normalized)}`);
    setRoute(parseRoute());
    setDetailId('');
    window.scrollTo({top: 0, behavior: 'smooth'});
  };
  const allPages = useMemo(() => {
    const pages = [...(bootstrap?.pages || []), ...(pageData?.page ? [pageData.page] : [])];
    const seen = new Set<string>();
    return pages.filter((page: AnyRecord) => {
      const code = String(page.code || '').toLowerCase();
      if (!code || seen.has(code)) return false;
      seen.add(code);
      return true;
    });
  }, [bootstrap, pageData]);
  const resolvePage = (value: string) => {
    const key = pageKey(value);
    return allPages.find((page: AnyRecord) => pageKey(String(page.code || '')) === key
      || pageKey(String(page.slug || '')) === key);
  };
  const handleMenu = (item: AnyRecord) => {
    const value = String(item.linkValue || '');
    const type = String(item.linkType || 'url');
    if (type === 'page' || (type === 'url' && /^\/store\/page\//i.test(value))) {
      const page = resolvePage(value);
      if (!page || !pageKey(String(page.slug || ''))) return goHome();
      return navigateToPage(String(page.slug));
    }
    if (type === 'catalog' || (type === 'url' && value === '/store')) return goHome();
    if (type === 'category') { setQuery((current) => ({...current, categoryId: value, offset: 0})); scrollToCatalog(); return; }
    if (type === 'collection') { setQuery((current) => ({...current, collectionId: value, offset: 0})); scrollToCatalog(); return; }
    if (type === 'profile') { setQuery((current) => ({...current, profileCode: value, offset: 0})); scrollToCatalog(); return; }
    if (type === 'product') { setDetailId(value); return; }
    const href = safeDocumentHref(value);
    if (href) { window.location.assign(href); return; }
    if (value) setQuery((current) => ({...current, q: value.slice(0, 120), offset: 0}));
  };
  const menuHref = (item: AnyRecord) => {
    const value = String(item.linkValue || '');
    const type = String(item.linkType || 'url');
    if (type === 'page') {
      const page = resolvePage(value);
      const slug = pageKey(String(page?.slug || '')) ? String(page.slug) : '';
      return slug ? (slug === '/' ? '/store' : `/store/page/${encodeURIComponent(slug)}`) : '/store';
    }
    if (type === 'catalog' || (type === 'url' && value === '/store')) return '#';
    if (type !== 'url') return '#';
    const href = safeDocumentHref(value);
    return href.startsWith('/store') || /^https?:\/\//i.test(href) ? href : '#';
  };

  const allMenus = useMemo(() => {
    const menus = [...(pageData?.menus || []), ...(bootstrap?.menus || [])];
    const seen = new Set<string>();
    return menus.filter((menu: AnyRecord) => {
      const key = String(menu.code || menu.name || '');
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, [pageData, bootstrap]);
  const menuFor = (location: string) => allMenus.filter((menu: AnyRecord) => String(menu.location || 'header') === location);

  const menuNode = (menu: AnyRecord, location: string) => {
    const children = (menu.items || []).filter((item: AnyRecord) => {
      if (item.parentId) return false;
      // The header already has an explicit Home button; never render a second.
      if (location === 'header' && String(item.linkType || 'url') === 'page') {
        const page = resolvePage(String(item.linkValue || ''));
        if (!page || !pageKey(String(page.slug || ''))) return false;
      }
      return true;
    });
    if (!children.length) return null;
    return <div className="ps-menu" key={String(menu.code || menu.name)}>
      <b>{locale === 'en' ? textOf(menu.name, 'en') : textOf(menu.name, 'ar')}</b>
      {children.map((item: AnyRecord, index: number) => {
        const label = locale === 'en' && textOf(item.labelEn, 'en') ? textOf(item.labelEn, 'en') : textOf(item.label, locale);
        const href = menuHref(item);
        const current = route.kind === 'page' && String(item.linkType || 'url') === 'page'
          && pageKey(String(resolvePage(String(item.linkValue || ''))?.slug || '')) === pageKey(String(route.slug || ''));
        return href === '#' || String(item.linkType || 'url') !== 'url'
          ? <button key={item.id || index} type="button" className={current ? 'on' : undefined}
              aria-current={current ? 'page' : undefined} onClick={() => handleMenu(item)}>{label}</button>
          : <a key={item.id || index} href={href} aria-current={current ? 'page' : undefined}
              target={item.target || undefined} rel={item.target === '_blank' ? 'noopener noreferrer' : undefined}>{label}</a>;
      })}
    </div>;
  };

  const renderCta = (config: any, onClick?: () => void) => {
    const raw = configValue(config, locale, ['cta', 'button', 'link']) ?? config;
    const cta = asObject(raw);
    const label = typeof raw === 'string' ? raw : textOf(cta.label ?? cta.text ?? cta.title, locale);
    const url = safeDocumentHref(typeof raw === 'string' ? '' : String(cta.url ?? cta.href ?? ''));
    if (!label || !url) return null;
    const external = /^https?:\/\//i.test(url);
    return <a className="ps-cta" href={url} onClick={onClick} target={cta.target === '_blank' ? '_blank' : undefined}
      rel={cta.target === '_blank' ? 'noopener noreferrer' : undefined}>{label}</a>;
  };

  const chips = useMemo(() => {
    const out: {key: string; value: string; label: string}[] = [];
    for (const collection of bootstrap?.collections || []) {
      const rules = asObject(collection.rules);
      const label = locale === 'en' && textOf(collection.name_en, 'en') ? textOf(collection.name_en, 'en') : textOf(collection.name, locale);
      if (!label) continue;
      if (rules.categoryId) out.push({key: 'categoryId', value: String(rules.categoryId), label});
      else if (rules.profileCode) out.push({key: 'profileCode', value: String(rules.profileCode), label});
      else out.push({key: 'collectionId', value: String(collection.id), label});
    }
    for (const page of bootstrap?.pages || []) {
      const label = locale === 'en' && textOf(page.title_en, 'en') ? textOf(page.title_en, 'en') : textOf(page.title, locale);
      if (label && page.slug) out.push({key: 'page', value: String(page.slug), label});
    }
    return out;
  }, [bootstrap, locale]);

  // Search scope reuses published collection/page rules; it never invents a
  // category filter. The value maps back to the same query keys used by chips.
  const searchScopes = useMemo(() => chips.filter((chip) => chip.key !== 'page'), [chips]);
  const activeChips = [
    ...(query.q ? [{ key: 'q', label: query.q }] : []),
    ...(query.categoryId ? [{ key: 'categoryId', label: (() => {
      const cat = storeCategories.find((item: AnyRecord) => String(item.id) === String(query.categoryId));
      return cat ? sectionName(cat, locale) : (chips.find((c) => c.key === 'categoryId' && c.value === query.categoryId)?.label || query.categoryId);
    })() }] : []),
    ...(query.subcategoryId ? [{ key: 'subcategoryId', label: (() => {
      const parent = storeCategories.find((item: AnyRecord) => Array.isArray(item.subcategories)
        && item.subcategories.some((child: AnyRecord) => String(child.id) === String(query.subcategoryId)));
      const child = parent?.subcategories?.find((item: AnyRecord) => String(item.id) === String(query.subcategoryId));
      return child ? sectionName(child, locale) : query.subcategoryId;
    })() }] : []),
    ...Object.entries(query.filters || {}).flatMap(([code, values]) => (values || []).map((value) => ({
      key: `${code}::${value}`,
      label: code === 'minPrice' ? `${locale === 'en' ? 'Min' : 'من'} ${value}`
        : code === 'maxPrice' ? `${locale === 'en' ? 'Max' : 'إلى'} ${value}`
        : code === 'inStock' ? (locale === 'en' ? 'In stock' : 'المتوفر فقط')
        : `${optionGroups.find(([key]) => key === code)?.[1] || code}: ${code === 'productType' && locale !== 'en' ? (TYPE_LABELS[value] || value) : value}`,
    }))),
  ];
  const activeScope = searchScopes.find((chip) => String(query[chip.key as keyof CatalogState]) === chip.value)?.value || '';

  const renderBlock = (block: AnyRecord, index: number) => {
    if (block.visible === false) return null;
    const type = String(block.block_type || block.blockType || '').toLowerCase();
    const config = asObject(block.config);
    const source = asObject(block.data_source ?? block.dataSource);
    const title = configText(config, locale, ['title', 'heading']) || textOf(block.title, locale);
    const body = configText(config, locale, ['text', 'description', 'subtitle', 'body', 'content']);
    const image = normalizeImage(configValue(config, locale, ['image', 'imageUrl', 'backgroundImage', 'src', 'image_url']));
    const itemsRaw = configValue(config, locale, ['items', 'slides', 'list', 'entries']) || [];
    const items = Array.isArray(itemsRaw) ? itemsRaw : [];
    const heading = title
      ? (index === 0 ? <h1 className="ps-block-title">{title}</h1> : <h3 className="ps-block-title">{title}</h3>)
      : null;
    const blockKey = block.id || `${type}-${index}`;
    // Only an explicit promoCode turns a published block into a measured card.
    // Drafts are never sent to the browser and previews are never measured.
    const promoCode = String(configText(config, locale, ['promoCode']) || '').trim();
    const measurablePromo = route.kind !== 'preview' && /^[A-Za-z0-9_.:-]{1,60}$/.test(promoCode);
    const trackPromoClick = measurablePromo ? () => reportPromo(block, 'click') : undefined;
    const promoTracker = measurablePromo ? <PromoTracker onImpress={() => reportPromo(block, 'impression')}/> : null;

    if (type === 'spacer') {
      return <div key={blockKey} className="ps-spacer" style={{height: `${Math.min(Math.max(Number(config.height || 24), 0), 240)}px`}} aria-hidden="true"/>;
    }
    if (type === 'product_grid' || type === 'product_carousel' || type === 'collection') {
      return <section key={blockKey} className={`ps-block ps-block-products ${measurablePromo ? 'ps-promo' : ''}`} aria-label={title || undefined}>
        {promoTracker}{heading}{body && <p className="ps-muted">{body}</p>}
        <ProductCollection source={source} locale={locale} currency={currency} variant={type === 'product_carousel' ? 'carousel' : 'grid'}
          cart={cart} channelCode={channelCode} favorites={favoriteIds} compareIds={compareIds}
          onOpen={setDetailId} onAdd={addToCart} onFavorite={toggleProductFavorite} onCompare={toggleProductCompare} onQuote={(product: AnyRecord) => openQuote(product)}/>
        {renderCta(config, trackPromoClick)}
      </section>;
    }
    if (type === 'category_grid') {
      // Published collection chips stay the source of tiles; a category that
      // has child categories also exposes them as independent section URLs.
      return <section key={blockKey} className="ps-block" aria-label={title || undefined}>
        {heading}{body && <p className="ps-muted">{body}</p>}
        <div className="ps-category-grid">{chips.map((chip) => {
          const category = chip.key === 'categoryId'
            ? storeCategories.find((item: AnyRecord) => String(item.id) === chip.value) : null;
          const children = Array.isArray(category?.subcategories) ? category.subcategories : [];
          return <div className="ps-category-tile" key={`${chip.key}-${chip.value}`}>
            <button type="button" className="ps-category"
              onClick={() => category ? openSection(category)
                : chip.key === 'page' ? navigateToPage(chip.value)
                : setQuery((current) => ({...current, [chip.key]: chip.value, offset: 0}))}>
              <span className="ps-cat-ico"><Package size={17}/></span>{chip.label}
            </button>
            {children.length > 0 && <div className="ps-subcategories">
              {children.map((child: AnyRecord) => <button type="button" key={String(child.id || child.code)}
                onClick={() => openSection(child)}>{sectionName(child, locale)}</button>)}
            </div>}
          </div>;
        })}</div>
      </section>;
    }
    if (type === 'hero' || type === 'banner') {
      const promoLabel = configText(config, locale, ['promoLabel', 'eyebrow', 'badge'])
        || (locale === 'en' ? 'Medical supplies · Wholesale & retail' : 'مستلزمات طبية · جملة وتجزئة');
      return <section key={blockKey} className={`ps-hero ${type === 'banner' ? 'ps-banner' : ''} ${measurablePromo ? 'ps-promo' : ''}`}
        style={image ? {backgroundImage: `linear-gradient(90deg,rgba(9,48,75,.88),rgba(9,48,75,.42)),url("${image.replace(/"/g, '%22')}")`} : undefined}>
        {promoTracker}
        <div className="ps-hero-content">
          <span className="ps-btn-promotion"><Sparkles size={13}/>{promoLabel}</span>
          {heading}{body && <p>{body}</p>}{renderCta(config, trackPromoClick)}
        </div>
      </section>;
    }
    if (type === 'rich_text') {
      return <section key={blockKey} className="ps-block ps-rich">{heading}
        {(Array.isArray(body) ? body : [body]).filter(Boolean).map((paragraph: any, i: number) => <p key={i}>{textOf(paragraph, locale)}</p>)}{renderCta(config, trackPromoClick)}</section>;
    }
    if (type === 'testimonials' || type === 'features') {
      return <section key={blockKey} className="ps-block" aria-label={title || undefined}>{heading}
        <div className="ps-item-grid">{items.map((item: any, i: number) => {
          const obj = asObject(item);
          return <article key={obj.id || i} className="ps-item">
            <h4>{configText(obj, locale, ['title', 'name', 'author']) || textOf(item, locale)}</h4>
            <p>{configText(obj, locale, ['text', 'description', 'body', 'quote', 'content'])}</p>
          </article>;
        })}</div>{renderCta(config, trackPromoClick)}</section>;
    }
    if (type === 'faq') {
      return <section key={blockKey} className="ps-block" aria-label={title || undefined}>{heading}
        <div className="ps-faq">{items.map((item: any, i: number) => {
          const obj = asObject(item);
          return <details key={obj.id || i}>
            <summary>{configText(obj, locale, ['question', 'title', 'label']) || textOf(item, locale)}</summary>
            <p>{configText(obj, locale, ['answer', 'text', 'description', 'body'])}</p>
          </details>;
        })}</div></section>;
    }
    if (type === 'newsletter') {
      return <section key={blockKey} className="ps-block ps-newsletter">{heading}{body && <p className="ps-muted">{body}</p>}
        <form onSubmit={(event) => { event.preventDefault(); setNotice(locale === 'en' ? 'Thanks! Sign in to receive updates.' : 'شكراً لك! سجّل الدخول لتصلك التحديثات.'); }}>
          <label className="ps-sr-only" htmlFor={`ps-news-${blockKey}`}>{locale === 'en' ? 'Email' : 'البريد الإلكتروني'}</label>
          <input id={`ps-news-${blockKey}`} type="email" required placeholder={locale === 'en' ? 'you@example.com' : 'بريدك الإلكتروني'}/>
          <button type="submit" className="ps-primary">{locale === 'en' ? 'Subscribe' : 'اشترك'}</button>
        </form></section>;
    }
    if (type === 'custom_html' || !type) {
      // Raw HTML is deliberately rendered as text; page config is never trusted markup.
      const html = configText(config, locale, ['html', 'content', 'text', 'body']);
      return <section key={blockKey} className="ps-block ps-custom">{heading}
        <pre>{html || textOf(block.title, locale)}</pre>{renderCta(config, trackPromoClick)}</section>;
    }
    // Unknown but safe generic block: render whatever config provides.
    return <section key={blockKey} className={`ps-block ps-generic ${measurablePromo ? 'ps-promo' : ''}`} data-block-type={type}>{promoTracker}{heading}
      {body && <p>{body}</p>}
      {image && <img className="ps-generic-image" src={image} alt={title || ''} loading="lazy"/>}
      {items.length > 0 && <ul>{items.map((item: any, i: number) => <li key={i}>{textOf(item, locale)}</li>)}</ul>}
      {renderCta(config, trackPromoClick)}</section>;
  };

  const blocks = (Array.isArray(pageData?.blocks) ? pageData.blocks : [])
    .filter((block: AnyRecord) => block && block.visible !== false && !block.moduleType)
    .slice()
    .sort((a: AnyRecord, b: AnyRecord) => Number(a.sort_order || 0) - Number(b.sort_order || 0));

  // A+ modules render as plain React nodes: no raw HTML injection, no
  // client-supplied iframe/src, and each interactive event is anonymous.
  const renderContentModule = (module: AnyRecord) => {
    const type = String(module.moduleType || '');
    const cfg = asObject(module.config);
    const key = String(module.id || module.code || type);
    const title = locale === 'en' && textOf(module.titleEn, 'en') ? textOf(module.titleEn, 'en') : textOf(module.title, locale);
    const heading = title ? <h4>{title}</h4> : null;
    const productId = String(detail?.id || pageData?.productId || '');
    const section = (children: React.ReactNode, className = '') => <section key={key} className={`ps-detail-section ps-content-module ${className}`}
      data-module-type={type} onClick={() => reportInteraction('module_click', productId, module, 'module')}>
      {heading}{children}
    </section>;
    if (type === 'rich_text' || type === 'safety') {
      const body = textOf(cfg.body ?? cfg.text, locale);
      return section(body.split(/\n+/).filter(Boolean).map((paragraph) => <p key={paragraph.slice(0, 30)}>{paragraph}</p>),
        type === 'safety' ? 'ps-content-safety' : '');
    }
    if (type === 'feature_grid') {
      const items = Array.isArray(cfg.items) ? cfg.items : [];
      return section(<div className="ps-content-features">{items.map((item: AnyRecord, index: number) => {
        const feature = asObject(item);
        const label = textOf(feature.label ?? feature.title, locale);
        const value = textOf(feature.value ?? feature.text, locale);
        return (label || value) ? <div key={index}><b>{label}</b><span>{value}</span></div> : null;
      })}</div>);
    }
    if (type === 'image') {
      const src = safeDocumentHref(cfg.src ?? cfg.url);
      if (!src) return null;
      return section(<img className="ps-content-image" src={src} alt={textOf(cfg.alt, locale)} loading="lazy"/>);
    }
    if (type === 'video') {
      const embed = safeVideoEmbed(cfg.embedUrl);
      if (!embed) return null;
      return section(<div className="ps-video-wrap" onClick={(event) => {
        event.stopPropagation();
        reportInteraction('video_play', productId, module, 'video');
      }}>
        <iframe src={embed} title={title || textOf(cfg.title, locale) || (locale === 'en' ? 'Product video' : 'فيديو المنتج')}
          loading="lazy" allow="accelerometer; autoplay; encrypted-media; picture-in-picture" allowFullScreen
          referrerPolicy="strict-origin-when-cross-origin"/>
      </div>);
    }
    if (type === 'guide') {
      const href = safeDocumentHref(cfg.href);
      if (!href) return null;
      return section(<a className="ps-content-guide" href={href} target="_blank" rel="noopener noreferrer"
        onClick={() => reportInteraction('guide_open', productId, module, 'guide')}>
        {textOf(cfg.label, locale) || (locale === 'en' ? 'Open guide' : 'فتح الدليل')}
      </a>);
    }
    return null;
  };

  const purchaseOptions = useMemo<AnyRecord[]>(() => {
    const options = Array.isArray(detail?.purchaseOptions) ? detail.purchaseOptions : [];
    return options.length ? options : [{
      optionId: 'base', kind: 'base', variantId: null, unitId: null,
      sku: detail?.sku || '', name: detail?.name || '', nameEn: detail?.name_en || '',
      label: detail?.unit || '', price: Number(detail?.price || 0),
      image: detail?.main_image || '', available: Number(detail?.available || 0),
    }];
  }, [detail]);
  const selectedOption = purchaseOptions.find((option) => option.optionId === selectedOptionId) || purchaseOptions[0];

  const displayGroups = useMemo(() => {
    const groups: Record<string, AnyRecord[]> = {};
    for (const row of detail?.display || []) {
      const section = textOf(row.display_section, locale) || (locale === 'en' ? 'Details' : 'تفاصيل');
      (groups[section] ||= []).push(row);
    }
    const extraSection = locale === 'en' ? 'Additional details' : 'خصائص إضافية';
    for (const attr of detail?.customAttributes || []) {
      (groups[extraSection] ||= []).push({
        field_code: attr.code,
        label: locale === 'en' ? (attr.label_en || attr.label) : attr.label,
        value: attr.value,
        value_label: attr.value_label ?? (typeof attr.value === 'object' ? JSON.stringify(attr.value) : String(attr.value ?? '')),
        display_section: extraSection,
        field_sort: 900,
      });
    }
    return groups;
  }, [detail, locale]);

  // One control per field code, and only facets that actually have values.
  // Duplicate per-profile seeds and empty configurations must not flood the
  // catalog with unusable selects.
  const filteredFacets = useMemo(() => {
    const seen = new Set<string>();
    return (Array.isArray(bootstrap?.facets) ? bootstrap.facets : [])
      .map((facet: AnyRecord) => asObject(facet))
      .filter((facet: AnyRecord) => {
        const code = String(facet.field_code || facet.fieldCode || '').toUpperCase();
        if (!code || seen.has(code) || !optionList(facet, locale).length) return false;
        seen.add(code);
        return true;
      })
      .sort((a: AnyRecord, b: AnyRecord) => Number(a.sort_order || a.sortOrder || 0) - Number(b.sort_order || b.sortOrder || 0));
  }, [bootstrap, locale]);

  const compareRows: {label: string; values: string[]}[] = [
    {label: locale === 'en' ? 'Price' : 'السعر', values: compareDetails.map((item) => money(item.price, currency, locale))},
    {label: locale === 'en' ? 'SKU' : 'رمز المنتج', values: compareDetails.map((item) => textOf(item.sku, locale) || '—')},
    {label: locale === 'en' ? 'Category' : 'التصنيف', values: compareDetails.map((item) => textOf(item.category, locale) || '—')},
    {label: locale === 'en' ? 'Available' : 'الكمية المتاحة', values: compareDetails.map((item) => Number(item.available || 0).toLocaleString(locale === 'en' ? 'en-US' : 'ar-YE'))},
  ];
  const compareCodes = [...new Set(compareDetails.flatMap((item) =>
    (Array.isArray(item.display) ? item.display : []).map((row: AnyRecord) => String(row.field_code || ''))))]
    .filter(Boolean).slice(0, 12);
  for (const code of compareCodes) {
    const sourceRow = compareDetails.flatMap((item) => Array.isArray(item.display) ? item.display : [])
      .find((row: AnyRecord) => String(row.field_code || '') === code) as AnyRecord | undefined;
    compareRows.push({
      label: textOf(sourceRow?.label, locale) || textOf(code, locale),
      values: compareDetails.map((item) => {
        const row = (Array.isArray(item.display) ? item.display : [])
          .find((entry: AnyRecord) => String(entry.field_code || '') === code) as AnyRecord | undefined;
        return textOf(row?.value_label ?? row?.value, locale) || '—';
      }),
    });
  }
  const customCodes = [...new Set(compareDetails.flatMap((item) =>
    (Array.isArray(item.customAttributes) ? item.customAttributes : []).map((attr: AnyRecord) => String(attr.code || ''))))]
    .filter(Boolean).slice(0, 12);
  for (const code of customCodes) {
    const sourceAttr = compareDetails.flatMap((item) => Array.isArray(item.customAttributes) ? item.customAttributes : [])
      .find((attr: AnyRecord) => String(attr.code || '') === code) as AnyRecord | undefined;
    compareRows.push({
      label: locale === 'en' ? (sourceAttr?.label_en || sourceAttr?.label || code) : (sourceAttr?.label || code),
      values: compareDetails.map((item) => {
        const attr = (Array.isArray(item.customAttributes) ? item.customAttributes : [])
          .find((entry: AnyRecord) => String(entry.code || '') === code) as AnyRecord | undefined;
        return textOf(attr?.value_label ?? attr?.value, locale) || '—';
      }),
    });
  }

  const toggleFilter = (code: string, value: string) => {
    setQuery((current) => {
      const values = current.filters[code] || [];
      const next = values.includes(value) ? values.filter((item) => item !== value) : [...values, value];
      const filters = {...current.filters};
      if (next.length) filters[code] = next; else delete filters[code];
      return {...current, filters, offset: 0};
    });
  };

  // ── Section page identity ─────────────────────────────────
  // Each category owns a real URL (/store/section/:code) and a full page,
  // instead of only narrowing the home catalog in place.
  const isSection = route.kind === 'section';
  const isStandalone = route.kind === 'checkout' || route.kind === 'order' || route.kind === 'account'
    || route.kind === 'login' || route.kind === 'register' || route.kind === 'about' || route.kind === 'privacy';
  const sectionCategory = isSection ? findCategoryBySlug(storeCategories, route.slug || '') : null;
  const sectionIndex = sectionCategory
    ? storeCategories.findIndex((item: AnyRecord) => String(item.id) === String(sectionCategory.id)) : -1;
  const sectionMeta = sectionCategory ? sectionIdentity(sectionCategory, Math.max(0, sectionIndex)) : null;
  const SectionIcon = sectionMeta?.icon || Package;
  const sectionColorValue = sectionMeta?.color || SECTION_PALETTE[0];
  const sectionTitle = sectionCategory ? sectionName(sectionCategory, locale) : '';
  const sectionDescription = sectionMeta
    ? (locale === 'en'
      ? `Browse ${sectionTitle} from licensed suppliers with clear specifications, live availability and wholesale support.`
      : (textOf(sectionCategory?.description, locale) || sectionMeta.description))
    : '';
  const sectionHighlights = sectionMeta
    ? (locale === 'en' ? ['Trusted sourcing', 'Fast delivery', 'Specialist support'] : sectionMeta.highlights)
    : [];
  const sectionProductCount = Number(sectionCategory?.productCount || 0);
  const sectionInStock = Number(sectionCategory?.inStockCount || 0);
  const sectionBrands = Number(sectionCategory?.brandCount || 0);
  const sectionMinPrice = Number(sectionCategory?.minPrice || 0);
  const sectionMaxPrice = Number(sectionCategory?.maxPrice || 0);
  const otherSections = sectionCategory
    ? storeCategories.filter((item: AnyRecord) => String(item.id) !== String(sectionCategory.id)) : [];
  const sectionPromises = [
    {icon: Truck, title: locale === 'en' ? 'Fast delivery' : 'توصيل سريع', text: locale === 'en' ? 'To all governorates' : 'إلى جميع المحافظات'},
    {icon: ShieldCheck, title: locale === 'en' ? 'Trusted source' : 'مصدر موثوق', text: locale === 'en' ? 'Licensed suppliers only' : 'من موردين معتمدين فقط'},
    {icon: RotateCcw, title: locale === 'en' ? 'Easy returns' : 'إرجاع سهل', text: locale === 'en' ? 'Within the policy window' : 'خلال فترة السياسة'},
    {icon: Headphones, title: locale === 'en' ? 'Specialist support' : 'دعم متخصص', text: locale === 'en' ? 'Help choosing the right item' : 'مساعدة في اختيار الأنسب'},
  ];

  return <div className="ps-store" dir={dir} lang={locale}>
    <a className="ps-skip-link" href="#ps-main">{locale === 'en' ? 'Skip to content' : 'تخطَّ إلى المحتوى'}</a>
    <header className="ps-header">
      <div className="ps-topbar">
        <button type="button" className="ps-brand" onClick={goHome} aria-label={locale === 'en' ? 'Store home' : 'العودة للمتجر'}>
          <span className="ps-brand-mark">M</span>
          <span><b>{storeName || 'MEDNOVA'}</b>{slogan && <small>{slogan}</small>}</span>
        </button>
        <div className="ps-contact">
          {address && <span><MapPin size={14}/>{address}</span>}
          {phone && <a href={`tel:${phone}`}><Phone size={14}/>{phone}</a>}
        </div>
        <div className="ps-header-actions">
          <button type="button" className="ps-shortcuts" onClick={() => setShortcutHelp((current) => !current)}
            aria-label={locale === 'en' ? 'Keyboard shortcuts' : 'اختصارات لوحة المفاتيح'}
            title={locale === 'en' ? 'Keyboard shortcuts (?)' : 'اختصارات لوحة المفاتيح (?)'}>?</button>
          <button type="button" className="ps-lang" onClick={() => {
            const next = locale === 'en' ? 'ar' : 'en';
            try { localStorage.setItem('mednova_store_locale', next); } catch { /* storage disabled */ }
            setLocaleOverride(next);
          }} aria-label={locale === 'en' ? 'Switch to Arabic' : 'التبديل إلى الإنجليزية'}
            title={locale === 'en' ? 'العربية' : 'English'}>
            <Languages size={16}/>{locale === 'en' ? 'العربية' : 'English'}
          </button>
          {/* Delivery zone selector moved to checkout (buyer-only) */}
          {channels.length > 0 && <label className="ps-channel">
            <span className="ps-sr-only">{locale === 'en' ? 'Sales channel' : 'قناة البيع'}</span>
            <Globe2 size={15}/>
            <select value={channelCode} onChange={(event) => {
              const next = event.target.value;
              try { localStorage.setItem('mednova_store_channel', next); } catch { /* storage disabled */ }
              setPageData(null); setDetailId(''); setChannelCode(next);
            }}>
              {channels.map((item: AnyRecord) => <option key={String(item.code)} value={String(item.code)}>
                {locale === 'en' ? textOf(item.name_en, 'en') || textOf(item.name, locale) : textOf(item.name, locale)} · {String(item.code)}
              </option>)}
            </select>
          </label>}
          {searchScopes.length > 0 && <label className="ps-scope">
            <span className="ps-sr-only">{locale === 'en' ? 'Search scope' : 'نطاق البحث'}</span>
            <select value={activeScope} aria-label={locale === 'en' ? 'Search scope' : 'نطاق البحث'} onChange={(event) => {
              const value = event.target.value;
              setSuggestOpen(false);
              if (isSection) {
                window.history.pushState({}, '', '/store');
                setRoute(parseRoute());
              }
              setQuery((current) => ({...current, categoryId: '', profileCode: '', collectionId: '',
                ...(value ? {[searchScopes.find((chip) => chip.value === value)!.key]: value} : {}), offset: 0}));
            }}>
              <option value="">{locale === 'en' ? 'All products' : 'كل المنتجات'}</option>
              {searchScopes.map((chip) => <option key={`${chip.key}-${chip.value}`} value={chip.value}>{chip.label}</option>)}
            </select>
          </label>}
          <form className="ps-search" role="search" onSubmit={(event) => {
            event.preventDefault(); setSuggestOpen(false);
            setQuery((current) => ({...current, q: searchDraft, offset: 0}));
          }}>
            <label className="ps-sr-only" htmlFor="ps-search">{locale === 'en' ? 'Search products' : 'ابحث عن منتجات'}</label>
            <input id="ps-search" value={searchDraft} autoComplete="off" role="combobox"
              aria-expanded={suggestOpen && suggestions.length > 0} aria-controls="ps-suggestions"
              onChange={(event) => { setSearchDraft(event.target.value); setSuggestOpen(true); }}
              onFocus={() => setSuggestOpen(true)} onBlur={() => window.setTimeout(() => setSuggestOpen(false), 140)}
              placeholder={locale === 'en' ? 'Search by name or SKU…' : 'ابحث بالاسم أو رمز المنتج…'}/>
            <button type="submit" aria-label={locale === 'en' ? 'Search' : 'بحث'}><Search size={17}/></button>
            {suggestOpen && suggestions.length > 0 && <ul className="ps-suggestions" id="ps-suggestions" role="listbox">
              {suggestions.map((item) => <li key={String(item.id)} role="option" aria-selected="false">
                <button type="button" onMouseDown={(event) => event.preventDefault()} onClick={() => {
                  setSuggestOpen(false); setSearchDraft(''); setDetailId(String(item.id));
                }}>
                  {normalizeImage(item.image) && <img src={normalizeImage(item.image)} alt="" loading="lazy"/>}
                  <span>{locale === 'en' && textOf(item.name_en, 'en') ? textOf(item.name_en, 'en') : textOf(item.name, locale)}</span>
                  <small dir="ltr">{textOf(item.sku, locale)}</small>
                </button>
              </li>)}
            </ul>}
          </form>
          {signedIn && <button type="button" className="ps-fav-btn" onClick={() => setFavoritesOpen(true)} aria-label={`${locale === 'en' ? 'Favourites' : 'المفضلة'} (${favorites.length})`}>
            <Heart size={19}/><span>{favorites.length}</span>
          </button>}
          <button type="button" className="ps-cart-btn" onClick={() => setCartOpen(true)} aria-label={`${locale === 'en' ? 'Cart' : 'السلة'} (${cartCount})`}>
            <ShoppingCart size={19}/><span>{cartCount}</span>
          </button>
          {signedIn
            ? <a className="ps-login ps-dashboard-link" href="/" title={locale === 'en' ? 'Back to your account dashboard' : 'العودة إلى لوحة حسابك'}>
                <LayoutDashboard size={15}/>{locale === 'en' ? 'Dashboard' : 'لوحة الحساب'}
              </a>
            : <button type="button" className="ps-login" onClick={() => openLogin()}>
                {locale === 'en' ? 'Sign in' : 'تسجيل الدخول'}
              </button>}
        </div>
      </div>
      <nav className="ps-nav" aria-label={locale === 'en' ? 'Main navigation' : 'التنقل الرئيسي'}>
        <button type="button" className={route.kind === 'root' ? 'on' : undefined}
          aria-current={route.kind === 'root' ? 'page' : undefined} onClick={goHome}>
          {locale === 'en' ? 'Home' : 'الرئيسية'}
        </button>
        <button type="button" className={isSection ? 'on' : undefined}
          aria-current={isSection ? 'page' : undefined} onClick={() => {
            if (isSection) { goHome(); return; }
            document.getElementById('ps-sections')?.scrollIntoView({behavior: 'smooth', block: 'start'});
          }}>
          {locale === 'en' ? 'Sections' : 'الأقسام'}
        </button>
        {signedIn && <button type="button" className={route.kind === 'account' ? 'on' : undefined}
          aria-current={route.kind === 'account' ? 'page' : undefined} onClick={openAccount}>
          {locale === 'en' ? 'My orders' : 'طلباتي'}
        </button>}
        {menuFor('header').map((menu) => menuNode(menu, 'header'))}
      </nav>
    </header>

    {!isSection && <div className="ps-trust" aria-label={locale === 'en' ? 'Our promises' : 'التزاماتنا'}>
      <div className="ps-trust-item"><span className="ps-trust-icon"><Truck size={20}/></span><div><b>{locale === 'en' ? 'Fast delivery' : 'توصيل سريع'}</b><small>{locale === 'en' ? 'Across all governorates' : 'إلى جميع المحافظات'}</small></div></div>
      <div className="ps-trust-item"><span className="ps-trust-icon"><ShieldCheck size={20}/></span><div><b>{locale === 'en' ? 'Licensed products' : 'منتجات مرخصة'}</b><small>{locale === 'en' ? 'Approved medical suppliers' : 'من موردين معتمدين'}</small></div></div>
      <div className="ps-trust-item"><span className="ps-trust-icon"><RotateCcw size={20}/></span><div><b>{locale === 'en' ? 'Easy returns' : 'مرتجعات سهلة'}</b><small>{locale === 'en' ? 'Within the policy window' : 'خلال فترة السياسة'}</small></div></div>
      <div className="ps-trust-item"><span className="ps-trust-icon"><Headphones size={20}/></span><div><b>{locale === 'en' ? 'Wholesale support' : 'دعم الجملة'}</b><small>{locale === 'en' ? 'Dedicated account team' : 'فريق حسابات مخصص'}</small></div></div>
    </div>}
    {(loadingBoot || loadingPage) && <p className="ps-status" role="status">{locale === 'en' ? 'Loading store…' : 'جارٍ تحميل المتجر…'}</p>}
    {notice && <p className="ps-status ps-status-warn" role="status">{notice}</p>}
    {shortcutHelp && <div className="ps-shortcut-help" role="status">
      <b>{locale === 'en' ? 'Keyboard shortcuts' : 'اختصارات لوحة المفاتيح'}</b>
      <span><kbd>/</kbd> {locale === 'en' ? 'Search' : 'البحث'} · <kbd>Ctrl/⌘ K</kbd> {locale === 'en' ? 'Search' : 'البحث'} · <kbd>c</kbd> {locale === 'en' ? 'Cart' : 'السلة'} · <kbd>f</kbd> {locale === 'en' ? 'Favourites' : 'المفضلة'} · <kbd>Esc</kbd> {locale === 'en' ? 'Close' : 'إغلاق'}</span>
    </div>}
    {route.kind === 'preview' && <div className="ps-preview-banner">
      <strong>{locale === 'en' ? 'Draft preview' : 'معاينة مسودة'}</strong>
      <span>{locale === 'en' ? 'Expires' : 'تنتهي'} {pageData?.expiresAt ? new Date(pageData.expiresAt).toLocaleString(locale === 'en' ? 'en-US' : 'ar-YE') : (locale === 'en' ? 'soon' : 'قريباً')}</span>
    </div>}

    <main className="ps-main" id="ps-main">
      {isStandalone && (route.kind === 'checkout'
        ? (signedIn
            ? <StoreCheckout locale={locale} currency={currency} channelCode={channelCode} cart={cart} signedIn={signedIn}
                onBack={goHome} onPlaced={finishOrder} onOpenAccount={openAccount}/>
            : <section className="ps-auth-gate" aria-label={locale === 'en' ? 'Sign in required' : 'تسجيل الدخول مطلوب'}>
                <h1>{locale === 'en' ? 'Sign in to place your order' : 'سجّل الدخول لإتمام طلبك'}</h1>
                <p>{locale === 'en' ? 'Create an account or sign in to complete checkout. Your cart is saved.' : 'أنشئ حساباً أو سجّل الدخول لإتمام الطلب. سلتك محفوظة.'}</p>
                <div className="ps-auth-gate-actions">
                  <button type="button" className="ps-button" onClick={() => openLogin('/store/checkout')}>{locale === 'en' ? 'Sign in' : 'تسجيل الدخول'}</button>
                  <button type="button" className="ps-button ps-button-secondary" onClick={() => openRegister('/store/checkout')}>{locale === 'en' ? 'Create account' : 'إنشاء حساب'}</button>
                </div>
                <button type="button" className="ps-link" onClick={goHome}>{locale === 'en' ? 'Back to store' : 'العودة للمتجر'}</button>
              </section>)
        : route.kind === 'order'
          ? <StoreOrder locale={locale} currency={currency} orderNo={route.orderNo || ''} token={route.token || ''}
              onBack={goHome} onOpenAccount={openAccount}/>
          : route.kind === 'login'
            ? <StoreLogin locale={locale} onBack={goHome} onSuccess={() => {
                try { consumeGuestCartIntoBuyerCart(); } catch { /* ignore */ }
                const params = new URLSearchParams(window.location.search);
                const returnTo = params.get('returnTo') || '/store';
                window.history.pushState({}, '', returnTo);
                setRoute(parseRoute());
                setCart(loadBuyerCart());
                window.scrollTo({top: 0, behavior: 'smooth'});
              }}/>
            : route.kind === 'register'
              ? <StoreRegister locale={locale} onBack={goHome} onSuccess={() => {
                  try { consumeGuestCartIntoBuyerCart(); } catch { /* ignore */ }
                  const params = new URLSearchParams(window.location.search);
                  const returnTo = params.get('returnTo') || '/store';
                  window.history.pushState({}, '', returnTo);
                  setRoute(parseRoute());
                  setCart(loadBuyerCart());
                  window.scrollTo({top: 0, behavior: 'smooth'});
                }}/>
              : route.kind === 'about'
                ? <section className="ps-static-page" aria-label={locale === 'en' ? 'About us' : 'من نحن'}>
                    <nav className="ps-breadcrumb"><button type="button" onClick={goHome}>{locale === 'en' ? 'Store' : 'المتجر'}</button><span aria-hidden="true">/</span><span aria-current="page">{locale === 'en' ? 'About us' : 'من نحن'}</span></nav>
                    <h1>{locale === 'en' ? 'About MEDNOVA' : 'من نحن — MEDNOVA'}</h1>
                    <p>{locale === 'en'
                      ? 'MEDNOVA is a wholesale medical commerce platform serving pharmacies, hospitals, clinics and medical centres across Yemen. We connect licensed suppliers with healthcare providers, offering genuine products with clear specifications, live availability and specialist support.'
                      : 'MEDNOVA منصة تجارة طبية بالجملة تخدم الصيدليات والمستشفيات والعيادات والمراكز الطبية في جميع أنحاء اليمن. نربط الموردين المعتمدين بمقدمي الرعاية الصحية، ونوفر منتجات أصلية بمواصفات واضحة، وتوفر لحظي، ودعم متخصص.'}</p>
                    <h2>{locale === 'en' ? 'Our mission' : 'مهمتنا'}</h2>
                    <p>{locale === 'en'
                      ? 'To make medical supplies accessible, affordable and traceable — from supplier to patient — with full compliance to Yemeni health regulations.'
                      : 'جعل المستلزمات الطبية متاحة ومتكلفة ومعقّبة — من المورد إلى المريض — مع الامتثال الكامل للأنظمة الصحية اليمنية.'}</p>
                    <h2>{locale === 'en' ? 'Contact' : 'التواصل'}</h2>
                    <p>{locale === 'en' ? 'Phone' : 'الهاتف'}: {phone || '—'} · {locale === 'en' ? 'Address' : 'العنوان'}: {address || '—'}</p>
                    <button type="button" className="ps-link" onClick={goHome}>{locale === 'en' ? 'Back to store' : 'العودة للمتجر'}</button>
                  </section>
                : route.kind === 'privacy'
                  ? <section className="ps-static-page" aria-label={locale === 'en' ? 'Privacy policy' : 'سياسة الخصوصية'}>
                      <nav className="ps-breadcrumb"><button type="button" onClick={goHome}>{locale === 'en' ? 'Store' : 'المتجر'}</button><span aria-hidden="true">/</span><span aria-current="page">{locale === 'en' ? 'Privacy policy' : 'سياسة الخصوصية'}</span></nav>
                      <h1>{locale === 'en' ? 'Privacy policy' : 'سياسة الخصوصية'}</h1>
                      <p>{locale === 'en'
                        ? 'We collect only the data needed to process your orders: name, phone, email, delivery address and order history. We never sell your data to third parties.'
                        : 'نجمع فقط البيانات الضرورية لمعالجة طلباتك: الاسم، الهاتف، البريد الإلكتروني، عنوان التوصيل، وسجل الطلبات. لا نبيع بياناتك لأطراف ثالثة.'}</p>
                      <h2>{locale === 'en' ? 'Data security' : 'أمان البيانات'}</h2>
                      <p>{locale === 'en'
                        ? 'Sessions use HttpOnly cookies with CSRF protection. Passwords are hashed with scrypt. All traffic must use HTTPS in production.'
                        : 'الجلسات تستخدم كوكيز HttpOnly مع حماية CSRF. كلمات المرور مُعمّاة بـ scrypt. يجب استخدام HTTPS في الإنتاج.'}</p>
                      <h2>{locale === 'en' ? 'Your rights' : 'حقوقك'}</h2>
                      <p>{locale === 'en'
                        ? 'You may request deletion of your account and order history by contacting support. Guest orders are tracked via order number and phone only.'
                        : 'يمكنك طلب حذف حسابك وسجل طلباتك عبر التواصل مع الدعم. طلبات الضيوف تُتتبّع عبر رقم الطلب والهاتف فقط.'}</p>
                      <button type="button" className="ps-link" onClick={goHome}>{locale === 'en' ? 'Back to store' : 'العودة للمتجر'}</button>
                    </section>
                  : <StoreAccount locale={locale} currency={currency} signedIn={signedIn} onBack={goHome}
                      onOpenOrder={openOrder} onReorder={reorderLines}/>)}
      {!isStandalone && <>
      {!isSection && blocks.length > 0 && <div className="ps-blocks">{blocks.map(renderBlock)}</div>}
      {route.kind === 'preview' && pageData?.productId && !detailId && contentModules.length > 0
        && <div className="ps-blocks ps-content-modules" aria-label={locale === 'en' ? 'Draft product content' : 'محتوى المنتج المسود'}>
          {contentModules.map(renderContentModule)}
        </div>}
      {!isSection && !loadingPage && blocks.length === 0 && <section className="ps-intro">
        <h1>{pageData?.page ? (locale === 'en' && textOf(pageData.page.title_en, 'en') ? textOf(pageData.page.title_en, 'en') : textOf(pageData.page.title, locale)) : (locale === 'en' ? 'Medical supplies catalog' : 'كتالوج المستلزمات الطبية')}</h1>
        <p>{locale === 'en' ? 'Browse available products. Sign in to place your order.' : 'تصفح المنتجات المتاحة، ثم سجّل الدخول لإتمام طلبك.'}</p>
      </section>}

      {!isSection && recent.length > 0 && <section className="ps-block ps-recent" aria-label={locale === 'en' ? 'Recently viewed' : 'شوهدت مؤخراً'}>
        <div className="ps-recent-head">
          <h2>{locale === 'en' ? 'Recently viewed' : 'شوهدت مؤخراً'}</h2>
          <button type="button" className="ps-clear" onClick={() => setRecent([])}>
            {locale === 'en' ? 'Clear history' : 'مسح السجل'}
          </button>
        </div>
        <div className="ps-carousel">{recent.map((item) => <ProductCard key={item.productId}
          product={{...item, id: item.productId, name_en: item.nameEn, main_image: item.image}}
          locale={locale} currency={currency} favorite={isFavorite(favorites, item.productId)}
          comparing={isComparing(compare, item.productId)}
          inCart={cart.find((line) => line.productId === item.productId)?.quantity || 0}
          onOpen={setDetailId} onAdd={addToCart} onFavorite={toggleProductFavorite} onCompare={toggleProductCompare} onQuote={(product: AnyRecord) => openQuote(product)}/>)}</div>
      </section>}

      {!isSection && storeCategories.length > 0 && <section className="ps-block ps-categories" id="ps-sections" aria-label={locale === 'en' ? 'Categories' : 'الأقسام'} style={{ margin: '0 0 24px' }}>
        <div className="ps-recent-head">
          <h2>{locale === 'en' ? 'Shop by category' : 'تسوق حسب القسم'}</h2>
          <span className="ps-muted">{storeCategories.length} {locale === 'en' ? 'categories' : 'قسم'}</span>
        </div>
        <div className="ps-section-strip">
          {storeCategories.map((cat: AnyRecord, i: number) => {
            const meta = sectionIdentity(cat, i);
            const Icon = meta.icon;
            const active = query.categoryId === String(cat.id);
            return <button key={String(cat.id)} type="button" className={'ps-section-tile' + (active ? ' on' : '')}
              onClick={() => openSection(cat)} style={{'--sec': meta.color} as React.CSSProperties}>
              <span className="ps-section-tile-icon"><Icon size={22}/></span>
              <span className="ps-section-tile-name">{sectionName(cat, locale)}</span>
              <span className="ps-section-tile-count">{cat.productCount} {locale === 'en' ? 'products' : 'صنف'}</span>
              <ArrowLeft size={14} className="ps-section-tile-arrow"/>
            </button>;
          })}
        </div>
      </section>}

      {isSection && (sectionCategory ? (
        <div className="ps-section-page">
          <nav className="ps-breadcrumb" aria-label={locale === 'en' ? 'Breadcrumb' : 'مسار التنقل'}>
            <button type="button" onClick={goHome}>{locale === 'en' ? 'Home' : 'الرئيسية'}</button>
            <span aria-hidden="true">/</span>
            <button type="button" onClick={goHome}>{locale === 'en' ? 'Sections' : 'الأقسام'}</button>
            <span aria-hidden="true">/</span>
            <span aria-current="page">{sectionTitle}</span>
          </nav>

          <section className="ps-section-hero" style={{'--sec': sectionColorValue} as React.CSSProperties}
            aria-label={sectionTitle}>
            <div className="ps-section-hero-copy">
              <div className="ps-section-icon"><SectionIcon size={38}/></div>
              <div className="ps-section-hero-text">
                <span className="ps-section-eyebrow"><Sparkles size={13}/>
                  {locale === 'en' ? 'MEDNOVA section' : 'قسم MEDNOVA'}{sectionCategory.code ? ` · ${sectionCategory.code}` : ''}
                </span>
                <h1>{sectionTitle}</h1>
                <p className="ps-section-tagline">{sectionTagline(sectionCategory, locale, Math.max(0, sectionIndex))}</p>
                <p className="ps-section-desc">{sectionDescription}</p>
                <div className="ps-section-highlights">
                  {sectionHighlights.map((highlight) => <span key={highlight}><BadgeCheck size={14}/>{highlight}</span>)}
                </div>
                <div className="ps-section-actions">
                  <button type="button" className="ps-cta" onClick={scrollToCatalog}>
                    <ShoppingCart size={16}/>{locale === 'en' ? 'Shop this section' : 'تسوق هذا القسم'}
                  </button>
                  <button type="button" className="ps-section-ghost" onClick={goHome}>
                    <ArrowRight size={15}/>{locale === 'en' ? 'All sections' : 'كل الأقسام'}
                  </button>
                </div>
              </div>
            </div>
            <div className="ps-section-stats">
              <div><b>{sectionProductCount.toLocaleString(locale === 'en' ? 'en-US' : 'ar-YE')}</b><span>{locale === 'en' ? 'products' : 'منتج'}</span></div>
              <div><b>{sectionInStock.toLocaleString(locale === 'en' ? 'en-US' : 'ar-YE')}</b><span>{locale === 'en' ? 'in stock' : 'متوفر الآن'}</span></div>
              {sectionBrands > 0 && <div><b>{sectionBrands.toLocaleString(locale === 'en' ? 'en-US' : 'ar-YE')}</b><span>{locale === 'en' ? 'brands' : 'ماركة'}</span></div>}
              {sectionMinPrice > 0 && <div className="ps-section-price"><b>{money(sectionMinPrice, currency, locale)}</b><span>{locale === 'en' ? 'starting from' : 'يبدأ من'}</span></div>}
              {sectionMaxPrice > 0 && sectionMaxPrice !== sectionMinPrice && <div className="ps-section-price"><b>{money(sectionMaxPrice, currency, locale)}</b><span>{locale === 'en' ? 'up to' : 'حتى'}</span></div>}
            </div>
          </section>

          <section className="ps-section-promises" aria-label={locale === 'en' ? 'Section promises' : 'التزامات القسم'}>
            {sectionPromises.map(({icon: Icon, title, text}) => <div key={title}>
              <span className="ps-section-promise-icon"><Icon size={19}/></span>
              <div><b>{title}</b><small>{text}</small></div>
            </div>)}
          </section>

          <section className="ps-section-deals" aria-label={locale === 'en' ? 'Section offers and services' : 'عروض ومزايا القسم'}>
            <article className="ps-section-deal">
              <span className="ps-section-deal-icon"><Sparkles size={19}/></span>
              <div>
                <b>{locale === 'en' ? 'Best value' : 'أفضل قيمة'}</b>
                <small>{sectionMinPrice > 0
                  ? (locale === 'en' ? `Prices start at ${money(sectionMinPrice, currency, locale)}` : `أسعار القسم تبدأ من ${money(sectionMinPrice, currency, locale)}`)
                  : (locale === 'en' ? 'Competitive wholesale pricing' : 'أسعار جملة تنافسية')}</small>
              </div>
            </article>
            <article className="ps-section-deal">
              <span className="ps-section-deal-icon"><Truck size={19}/></span>
              <div>
                <b>{locale === 'en' ? 'Ready to ship' : 'جاهز للشحن'}</b>
                <small>{sectionInStock > 0
                  ? (locale === 'en' ? `${sectionInStock} items in stock now` : `${sectionInStock} صنفاً متوفراً الآن`)
                  : (locale === 'en' ? 'Live availability on every item' : 'توفر محدث لكل صنف')}</small>
              </div>
            </article>
            <article className="ps-section-deal">
              <span className="ps-section-deal-icon"><FileText size={19}/></span>
              <div>
                <b>{locale === 'en' ? 'Wholesale quote' : 'عرض سعر بالجملة'}</b>
                <small>{locale === 'en' ? 'Custom pricing for larger quantities' : 'أسعار مخصصة للكميات الكبيرة'}</small>
                {phone && <a href={`tel:${phone}`}>{locale === 'en' ? 'Call sales' : 'اتصل بالمبيعات'} · {phone}</a>}
              </div>
            </article>
          </section>
        </div>
      ) : (
        <div className="ps-section-missing">
          <Package size={30}/>
          <b>{loadingBoot ? (locale === 'en' ? 'Loading section…' : 'جارٍ تحميل القسم…') : (locale === 'en' ? 'Section not found' : 'القسم غير موجود')}</b>
          <button type="button" className="ps-primary" onClick={goHome}>{locale === 'en' ? 'Back to store' : 'العودة إلى المتجر'}</button>
        </div>
      ))}

      <div className="ps-catalog-layout">
        <aside className={'ps-filters' + (filtersOpen ? ' open' : '')} aria-label={locale === 'en' ? 'Product filters' : 'تصفية المنتجات'}>
          <div className="ps-filters-head"><h2><SlidersHorizontal size={16}/>{locale === 'en' ? 'Filters' : 'التصفية'}</h2>
            <button type="button" className="ps-clear" style={{ width: 'auto', margin: 0 }} onClick={() => { setQuery((c) => ({...c, q: '', categoryId: isSection ? c.categoryId : '', subcategoryId: '', profileCode: '', collectionId: '', filters: {}, offset: 0})); setSearchDraft(''); clearExtraFilters(); }}>
              {locale === 'en' ? 'Reset' : 'إعادة تعيين'}
            </button>
          </div>
          <details className="ps-filter-section" open>
            <summary>{locale === 'en' ? 'Price range' : 'نطاق السعر'}</summary>
            <div className="ps-price-row">
              <label className="ps-field"><span>{locale === 'en' ? 'From' : 'من'}</span><input type="number" min="0" value={query.filters.minPrice?.[0] || ''} placeholder="0" onChange={(e) => setServerFilter('minPrice', e.target.value, e.target.value !== '')}/></label>
              <label className="ps-field"><span>{locale === 'en' ? 'To' : 'إلى'}</span><input type="number" min="0" value={query.filters.maxPrice?.[0] || ''} placeholder="—" onChange={(e) => setServerFilter('maxPrice', e.target.value, e.target.value !== '')}/></label>
            </div>
          </details>
          <details className="ps-filter-section" open>
            <summary>{locale === 'en' ? 'Availability' : 'التوفر'}</summary>
            <label className="ps-check"><input type="checkbox" checked={(query.filters.inStock || []).includes('1')} onChange={(e) => setServerFilter('inStock', '1', e.target.checked)}/><span>{locale === 'en' ? 'In stock only' : 'المتوفر فقط'}</span></label>
          </details>
          {optionGroups.map(([key, label, Icon]) => {
            const options = (filterOptions[key] || []) as AnyRecord[];
            if (!options.length) return null;
            return <details className="ps-filter-section" key={key}>
              <summary><span className="ps-summary-label"><Icon size={14}/>{label}</span></summary>
              {options.slice(0, 24).map((opt) => <label className="ps-check" key={String(opt.value)}>
                <input type="checkbox" checked={(query.filters[key] || []).includes(String(opt.value))}
                  onChange={(e) => setServerFilter(key, String(opt.value), e.target.checked)}/>
                <span>{key === 'productType' && locale !== 'en' ? (TYPE_LABELS[String(opt.value)] || String(opt.value)) : String(opt.value)}</span><span className="ps-count">{Number(opt.count || 0)}</span>
              </label>)}
            </details>;
          })}
          <details className="ps-filter-section" open>
            <summary>{locale === 'en' ? 'Categories' : 'التصنيفات'}</summary>
          <label className="ps-field"><span>{locale === 'en' ? 'Section' : 'القسم'}</span>
            <select value={query.categoryId} onChange={(event) => {
              const next = storeCategories.find((cat: AnyRecord) => String(cat.id) === event.target.value);
              if (next) { openSection(next); return; }
              if (isSection) { goHome(); return; }
              setQuery((current) => ({...current, categoryId: '', subcategoryId: '', offset: 0}));
            }}>
              <option value="">{locale === 'en' ? 'All sections' : 'كل الأقسام'}</option>
              {storeCategories.map((cat: AnyRecord) => <option key={String(cat.id)} value={String(cat.id)}>
                {sectionName(cat, locale)} ({cat.productCount})
              </option>)}
            </select>
          </label>
          <label className="ps-field"><span>{locale === 'en' ? 'Subsection' : 'القسم الفرعي'}</span>
            <select value={query.subcategoryId} onChange={(event) => setQuery((current) => ({...current, subcategoryId: event.target.value, offset: 0}))}>
              <option value="">{locale === 'en' ? 'All subsections' : 'كل الأقسام الفرعية'}</option>
              {(storeCategories.find((cat: AnyRecord) => String(cat.id) === String(query.categoryId))?.subcategories || []).map((child: AnyRecord) =>
                <option key={String(child.id)} value={String(child.id)}>{sectionName(child, locale)}</option>)}
            </select>
          </label>
          <label className="ps-field"><span>{locale === 'en' ? 'Product profile' : 'ملف المنتج'}</span>
            <select value={query.profileCode} onChange={(event) => setQuery((current) => ({...current, profileCode: event.target.value, offset: 0}))}>
              <option value="">{locale === 'en' ? 'All profiles' : 'كل الملفات'}</option>
              {chips.filter((chip) => chip.key === 'profileCode').map((chip) => <option key={chip.value} value={chip.value}>{chip.label}</option>)}
            </select>
          </label>
          <label className="ps-field"><span>{locale === 'en' ? 'Collection' : 'المجموعة'}</span>
            <select value={query.collectionId} onChange={(event) => setQuery((current) => ({...current, collectionId: event.target.value, offset: 0}))}>
              <option value="">{locale === 'en' ? 'All collections' : 'كل المجموعات'}</option>
              {chips.filter((chip) => chip.key === 'collectionId').map((chip) => <option key={chip.value} value={chip.value}>{chip.label}</option>)}
            </select>
          </label>
          </details>
          {filteredFacets.map((facet: AnyRecord) => {
            const code = String(facet.field_code || '');
            if (!code) return null;
            const label = textOf(facet.label, locale) || code;
            const options = optionList(facet, locale);
            const selected = query.filters[code] || [];
            if (String(facet.input_type || '').toLowerCase().includes('select')) {
              return <label className="ps-field" key={code}><span>{label}</span>
                <select value={selected[0] || ''} onChange={(event) => setQuery((current) => {
                  const filters = {...current.filters};
                  if (event.target.value) filters[code] = [event.target.value]; else delete filters[code];
                  return {...current, filters, offset: 0};
                })}>
                  <option value="">{locale === 'en' ? 'Any' : 'الكل'}</option>
                  {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                </select>
              </label>;
            }
            return <fieldset className="ps-facet" key={code}>
              <legend>{label}</legend>
              {options.length ? options.map((option) => <label key={option.value} className="ps-check">
                <input type="checkbox" checked={selected.includes(option.value)} onChange={() => toggleFilter(code, option.value)}/>
                <span>{option.label}</span>
              </label>) : <small className="ps-muted">—</small>}
            </fieldset>;
          })}
        </aside>

        {!isSection && query.categoryId && (() => {
          const cat = storeCategories.find((c: AnyRecord) => String(c.id) === String(query.categoryId));
          if (!cat) return null;
          const palette = ['#0ea5e9', '#10b981', '#f59e0b', '#8b5cf6', '#ef4444', '#06b6d4', '#ec4899', '#84cc16'];
          const color = palette[storeCategories.indexOf(cat) % palette.length];
          return <div style={{ background: `linear-gradient(135deg, ${color}, ${color}cc)`, color: '#fff', borderRadius: 16, padding: '24px 28px', marginBottom: 16, display: 'flex', alignItems: 'center', gap: 18, boxShadow: `0 8px 24px ${color}44` }}>
            <span style={{ width: 64, height: 64, borderRadius: 16, background: 'rgba(255,255,255,.25)', display: 'grid', placeItems: 'center', fontSize: 28, fontWeight: 700 }}>{String(cat.name || '?').charAt(0)}</span>
            <div style={{ flex: 1 }}>
              <h2 style={{ margin: 0, fontSize: 22, fontWeight: 700 }}>{sectionName(cat, locale)}</h2>
              <p style={{ margin: '4px 0 0', opacity: .9, fontSize: 13 }}>{cat.description || (locale === 'en' ? 'Browse products in this category' : 'تصفح منتجات هذا القسم')}</p>
              <p style={{ margin: '6px 0 0', opacity: .85, fontSize: 12 }}>{cat.productCount} {locale === 'en' ? 'products' : 'صنف'}</p>
            </div>
            <button type="button" onClick={() => { setQuery((c) => ({...c, categoryId: '', offset: 0})); }} style={{ background: 'rgba(255,255,255,.2)', color: '#fff', border: '1px solid rgba(255,255,255,.4)', borderRadius: 10, padding: '8px 14px', cursor: 'pointer', fontWeight: 600 }}>
              {locale === 'en' ? 'All categories' : 'كل الأقسام'}
            </button>
          </div>;
        })()}

        <section className="ps-catalog" id="ps-catalog" aria-label={locale === 'en' ? 'Products' : 'المنتجات'}>
          <div className="ps-catalog-head">
            <div><h2>{isSection && sectionTitle ? sectionTitle : (locale === 'en' ? 'Products' : 'المنتجات')}</h2>
              <p role="status">{catalogLoading ? (locale === 'en' ? 'Loading…' : 'جارٍ التحميل…') : `${catalog.total} ${locale === 'en' ? 'products' : 'منتج'}`}</p></div>
            <div className="ps-toolbar">
              <button type="button" className="ps-filters-toggle ps-cart-btn" onClick={() => setFiltersOpen((v) => !v)} aria-expanded={filtersOpen}><SlidersHorizontal size={16}/>{locale === 'en' ? 'Filters' : 'تصفية'}</button>
              <label className="ps-field ps-sort"><span>{locale === 'en' ? 'Sort by' : 'الترتيب'}</span>
                <select value={query.sort} onChange={(event) => setQuery((current) => ({...current, sort: event.target.value, offset: 0}))}>
                  {SORTS.map(([value, ar, en]) => <option key={value} value={value}>{locale === 'en' ? en : ar}</option>)}
                </select>
              </label>
              <div className="ps-view" aria-label={locale === 'en' ? 'View' : 'العرض'}>
                <button type="button" className={catalogView === 'grid' ? 'on' : ''} title={locale === 'en' ? 'Grid' : 'شبكة'} onClick={() => setCatalogView('grid')}><LayoutGrid size={15}/></button>
                <button type="button" className={catalogView === 'list' ? 'on' : ''} title={locale === 'en' ? 'List' : 'قائمة'} onClick={() => setCatalogView('list')}><List size={15}/></button>
              </div>
            </div>
          </div>
          {activeChips.length > 0 && <div className="ps-active-filters">
            {activeChips.map((chip) => <span className="ps-active-filter" key={chip.key}>{chip.label}<button type="button" onClick={() => removeActiveChip(chip.key)} aria-label="remove"><X size={12}/></button></span>)}
            <button type="button" className="ps-active-filter" onClick={() => { clearExtraFilters(); setQuery((c) => ({...c, q: '', offset: 0})); setSearchDraft(''); }}>{locale === 'en' ? 'Clear all' : 'مسح الكل'}</button>
          </div>}
          <div className="ps-chips">
            {chips.map((chip) => {
              const active = chip.key === 'page' ? route.slug === chip.value : String(query[chip.key as keyof CatalogState]) === chip.value;
              return <button type="button" key={`${chip.key}-${chip.value}`} className={`ps-chip ${active ? 'on' : ''}`}
                onClick={() => {
                  if (chip.key === 'page') return navigateToPage(chip.value);
                  if (chip.key === 'categoryId') {
                    const category = storeCategories.find((item: AnyRecord) => String(item.id) === chip.value);
                    if (category) return openSection(category);
                  }
                  setQuery((current) => ({...current, [chip.key]: active ? '' : chip.value, offset: 0}));
                }}>{chip.label}</button>;
            })}
          </div>
          {catalogLoading ? <p className="ps-status" role="status">{locale === 'en' ? 'Loading products…' : 'جارٍ تحميل المنتجات…'}</p>
            : displayItems.length ? <div className={'ps-product-grid' + (catalogView === 'list' ? ' list-view' : '')}>
              {displayItems.map((product) => <ProductCard key={product.id} product={product} locale={locale} currency={currency}
                inCart={cart.find((line) => line.productId === product.id)?.quantity || 0}
                favorite={isFavorite(favorites, String(product.id))} comparing={isComparing(compare, String(product.id))}
                rating={catalogRatings[String(product.id)]}
                onOpen={setDetailId} onAdd={addToCart} onFavorite={toggleProductFavorite} onCompare={toggleProductCompare} onQuote={(product: AnyRecord) => openQuote(product)}/>)}
            </div>
              : <p className="ps-empty" role="status">{locale === 'en' ? 'No products match your filters.' : 'لا توجد منتجات تطابق التصفية المحددة.'}</p>}
          {catalog.total > query.limit && <div className="ps-pagination">
            <button type="button" disabled={query.offset === 0} onClick={() => setQuery((current) => ({...current, offset: Math.max(0, current.offset - current.limit)}))} aria-label={locale === 'en' ? 'Previous' : 'السابق'}>‹</button>
            {Array.from({ length: Math.min(7, Math.ceil(catalog.total / query.limit)) }).map((_, i) => {
              const pages = Math.ceil(catalog.total / query.limit);
              const start = Math.max(1, Math.min(pages - 6, Math.floor(query.offset / query.limit) - 3)) + i;
              if (start > pages) return null;
              return <button type="button" key={start} className={'ps-page' + (Math.floor(query.offset / query.limit) + 1 === start ? ' on' : '')}
                onClick={() => setQuery((current) => ({...current, offset: (start - 1) * current.limit}))}>{start}</button>;
            })}
            <button type="button" disabled={query.offset + query.limit >= catalog.total}
              onClick={() => setQuery((current) => ({...current, offset: current.offset + current.limit}))} aria-label={locale === 'en' ? 'Next' : 'التالي'}>›</button>
            <label className="ps-field"><span>{locale === 'en' ? 'Per page' : 'لكل صفحة'}</span>
              <select value={query.limit} onChange={(event) => setQuery((current) => ({...current, limit: Number(event.target.value), offset: 0}))}>
                {[12, 24, 48, 96].map((size) => <option key={size} value={size}>{size}</option>)}
              </select>
            </label>
          </div>}
        </section>
      </div>

      {isSection && otherSections.length > 0 && <section className="ps-section-others" aria-label={locale === 'en' ? 'Other sections' : 'أقسام أخرى'}>
        <div className="ps-recent-head">
          <h2>{locale === 'en' ? 'Explore other sections' : 'استكشف أقساماً أخرى'}</h2>
          <button type="button" className="ps-clear" style={{width: 'auto', margin: 0}} onClick={goHome}>
            {locale === 'en' ? 'All sections' : 'كل الأقسام'}
          </button>
        </div>
        <div className="ps-section-others-grid">
          {otherSections.map((cat: AnyRecord, index: number) => {
            const meta = sectionIdentity(cat, index);
            const Icon = meta.icon;
            return <button key={String(cat.id)} type="button" className="ps-other-section"
              style={{'--sec': meta.color} as React.CSSProperties} onClick={() => openSection(cat)}>
              <span className="ps-other-icon"><Icon size={20}/></span>
              <span className="ps-other-copy">
                <b>{sectionName(cat, locale)}</b>
                <small>{cat.productCount} {locale === 'en' ? 'products' : 'صنف'}</small>
              </span>
              <ArrowLeft size={16} className="ps-other-arrow"/>
            </button>;
          })}
        </div>
      </section>}
      </>}
    </main>

    <footer className="ps-footer">
      <div><b>{storeName || 'MEDNOVA'}</b>{slogan && <p>{slogan}</p>}</div>
      <div>{address && <span><MapPin size={13}/>{address}</span>}{phone && <a href={`tel:${phone}`}><Phone size={13}/>{phone}</a>}</div>
      <nav>{menuFor('footer').map((menu) => menuNode(menu, 'footer'))}</nav>
      <nav className="ps-footer-links">
        <button type="button" onClick={openAbout}>{locale === 'en' ? 'About us' : 'من نحن'}</button>
        <button type="button" onClick={openPrivacy}>{locale === 'en' ? 'Privacy policy' : 'سياسة الخصوصية'}</button>
      </nav>
      <small>© {new Date().getFullYear()} MEDNOVA</small>
    </footer>

    {detailId && <div className="ps-overlay" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setDetailId(''); }}>
      <section className="ps-modal" role="dialog" aria-modal="true" aria-label={locale === 'en' ? 'Product details' : 'تفاصيل المنتج'}>
        <button type="button" className="ps-close" onClick={() => setDetailId('')} aria-label={locale === 'en' ? 'Close details' : 'إغلاق التفاصيل'}><X size={19}/></button>
        {detailError && <p role="status">{detailError}</p>}
        {!detail && !detailError && <p role="status">{locale === 'en' ? 'Loading details…' : 'جارٍ تحميل التفاصيل…'}</p>}
        {detail && <>
          <h2>{locale === 'en' && textOf(detail.name_en, 'en') ? textOf(detail.name_en, 'en') : textOf(detail.name, locale)}</h2>
          <div className="ps-detail-meta">
            <div className="ps-gallery">
              {activeGallery
                ? <img id="ps-gallery-image" src={activeGallery.src} alt={activeGallery.alt || textOf(detail.name, locale)}/>
                : <span className="ps-card-icon"><Package size={32}/></span>}
              {galleryImages.length > 1 && <div className="ps-gallery-thumbs" role="tablist"
                aria-controls="ps-gallery-image"
                aria-label={locale === 'en' ? 'Product images' : 'صور المنتج'}>
                {galleryMedia.map((item, index: number) => <button type="button" role="tab"
                  aria-selected={index === galleryIndex} aria-controls="ps-gallery-image"
                  tabIndex={index === galleryIndex ? 0 : -1} key={item.src}
                  aria-label={`${locale === 'en' ? 'Image' : 'صورة'} ${index + 1}: ${item.alt}`}
                  onClick={() => selectGalleryImage(index)}>
                  <img src={item.src} alt="" loading="lazy"/>
                </button>)}
              </div>}
              {galleryImages.length > 1 && <span className="ps-gallery-caption" aria-live="polite">
                {activeGallery?.alt} · {galleryIndex + 1}/{galleryImages.length}
              </span>}
            </div>
            <div><span className="ps-chip">{textOf(detail.category, locale)}</span><small dir="ltr">{textOf(selectedOption?.sku || detail.sku, locale)}</small>
              {(detail.rx_required || String(detail.controlled_schedule || 'none') !== 'none') && <span className="ps-compliance-badge">
                {detail.rx_required ? (locale === 'en' ? 'Prescription required' : 'يتطلب وصفة طبية') : (locale === 'en' ? 'Controlled product' : 'منتج مقيد')}
              </span>}
              <b>{money(selectedOption?.price ?? detail.price, currency, locale)}</b>
              <span>{locale === 'en' ? 'Available' : 'متاح'}: {Number(detail.available || 0).toLocaleString(locale === 'en' ? 'en-US' : 'ar-YE')}</span>
              {deliveryText && <span className="ps-delivery"><Package size={14}/>{deliveryText}</span>}
              {purchaseOptions.length > 1
                ? <div className="ps-detail-options" role="radiogroup"
                    aria-label={locale === 'en' ? 'Pack or variant' : 'العبوة أو النسخة'}>
                    {purchaseOptions.map((option: AnyRecord, index: number) => <button type="button" role="radio"
                      aria-checked={option.optionId === selectedOption?.optionId} key={option.optionId || `option-${index}`}
                      className={option.optionId === selectedOption?.optionId ? 'is-active' : ''}
                      onClick={() => setSelectedOptionId(String(option.optionId || 'base'))}>
                      <b>{textOf(option.label || option.name, locale) || textOf(detail.name, locale)}</b>
                      <small dir="ltr">{textOf(option.sku, locale)}</small>
                      <span>{money(option.price, currency, locale)}</span>
                    </button>)}
                  </div>
                : <p className="ps-detail-pack">{locale === 'en' ? 'Pack' : 'العبوة'}: {textOf(selectedOption?.label, locale) || textOf(detail.unit, locale) || '—'}</p>}
              <div className="ps-detail-actions">
                <div className="ps-detail-qty">
                  <button type="button" aria-label="-" onClick={() => setDetailQty((q) => Math.max(1, q - 1))}>−</button>
                  <input type="number" min="1" max="9999" value={detailQty} onChange={(e) => setDetailQty(Math.max(1, Math.min(9999, Number(e.target.value) || 1)))} aria-label={locale === 'en' ? 'Quantity' : 'الكمية'}/>
                  <button type="button" aria-label="+" onClick={() => setDetailQty((q) => Math.min(9999, q + 1))}>+</button>
                </div>
                <button type="button" className="ps-primary" disabled={Number(detail.available || 0) <= 0 || (detail.rx_required || String(detail.controlled_schedule || 'none') !== 'none')} onClick={() => addToCart(detail, detailQty, selectedOption)}>
                  <ShoppingCart size={15}/>{locale === 'en' ? 'Add to cart' : 'أضف إلى السلة'}
                </button>
                <button type="button" className="ps-detail-quote" onClick={() => openQuote(detail, selectedOption)}>
                  <FileText size={15}/>{locale === 'en' ? 'Request a quote' : 'طلب سعر'}
                </button>
              </div>
              {(detail.rx_required || String(detail.controlled_schedule || 'none') !== 'none') && <span className="ps-rx-note">
                {locale === 'en' ? 'Add to cart is disabled: an approved dispensing authorisation is required before ordering.' : 'إضافة المنتج للسلة متوقفة؛ يلزم تفويض صرف معتمد قبل طلبه.'}
              </span>}
              <button type="button" className="ps-detail-fav" aria-pressed={isFavorite(favorites, String(detail.id))} onClick={() => toggleProductFavorite(detail)}>
                <Heart size={15} fill={isFavorite(favorites, String(detail.id)) ? 'currentColor' : 'none'}/>
                {isFavorite(favorites, String(detail.id)) ? (locale === 'en' ? 'Saved' : 'في المفضلة') : (locale === 'en' ? 'Save' : 'أضف للمفضلة')}
              </button>
              <button type="button" className="ps-detail-compare" aria-pressed={isComparing(compare, String(detail.id))}
                onClick={() => toggleProductCompare(detail)}>
                <GitCompareArrows size={15}/>
                {isComparing(compare, String(detail.id)) ? (locale === 'en' ? 'Comparing' : 'في المقارنة') : (locale === 'en' ? 'Compare' : 'قارن')}
              </button>
            </div>
          </div>
          {Object.entries(displayGroups).map(([section, rows]) => <section className="ps-detail-section" key={section}>
            <h3>{section}</h3>
            <dl>{rows.map((row: AnyRecord, index: number) => <React.Fragment key={`${row.field_code}-${index}`}>
              <dt>{textOf(row.label, locale) || textOf(row.field_code, locale)}</dt>
              <dd dir={String(row.value ?? '').startsWith('http') ? 'ltr' : undefined}>{textOf(row.value_label ?? row.value, locale) || '—'}</dd>
            </React.Fragment>)}</dl>
          </section>)}
          {(detail.registration_no || detail.warnings || detail.device_class || detail.udi_di || (detail.documents || []).length > 0)
            && <section className="ps-detail-section ps-compliance" aria-label={locale === 'en' ? 'Regulatory information' : 'معلومات تنظيمية'}>
            <h3>{locale === 'en' ? 'Regulatory information' : 'المعلومات التنظيمية'}</h3>
            <dl>
              {detail.registration_no && <React.Fragment>
                <dt>{locale === 'en' ? 'Registration' : 'رقم التسجيل'}</dt>
                <dd dir="ltr">{textOf(detail.registration_no, locale)}</dd>
              </React.Fragment>}
              {detail.device_class && <React.Fragment>
                <dt>{locale === 'en' ? 'Device class' : 'فئة الجهاز'}</dt>
                <dd>{textOf(detail.device_class, locale)}</dd>
              </React.Fragment>}
              {detail.udi_di && <React.Fragment>
                <dt>{locale === 'en' ? 'UDI-DI' : 'معرّف الجهاز'}</dt>
                <dd dir="ltr">{textOf(detail.udi_di, locale)}</dd>
              </React.Fragment>}
            </dl>
            {detail.warnings && <p className="ps-warning"><b>{locale === 'en' ? 'Warnings' : 'تحذيرات'}:</b> {textOf(detail.warnings, locale)}</p>}
            {(detail.documents || []).length > 0 && <ul className="ps-documents">
              {(detail.documents || []).map((doc: AnyRecord, index: number) => {
                const href = safeDocumentHref(doc.url);
                if (!href) return null;
                return <li key={`${doc.doc_type}-${doc.language}-${doc.version}-${index}`}>
                  <a href={href} target="_blank" rel="noopener noreferrer">
                    {textOf(doc.title, locale) || String(doc.doc_type || '').toUpperCase()} · {textOf(doc.language, locale)} · v{textOf(doc.version, locale)}
                  </a>
                </li>;
              })}
            </ul>}
          </section>}
          {contentModules.length > 0 && <div className="ps-content-modules" aria-label={locale === 'en' ? 'Product information' : 'معلومات المنتج'}>
            {contentModules.map(renderContentModule)}
          </div>}
          <section className="ps-detail-section ps-reviews" aria-label={locale === 'en' ? 'Customer reviews' : 'مراجعات العملاء'}>
            <h3>{locale === 'en' ? 'Customer reviews' : 'مراجعات العملاء'}</h3>
            <div className="ps-rating-summary">
              <span className="ps-stars" aria-label={`${Number(reviewSummary.average || 0).toFixed(1)} / 5`}>
                {[1, 2, 3, 4, 5].map((star) => <Star key={star} size={15}
                  fill={star <= Math.round(Number(reviewSummary.average || 0)) ? 'currentColor' : 'none'}/>)}
              </span>
              <b>{Number(reviewSummary.average || 0).toFixed(1)}</b>
              <small>({Number(reviewSummary.count || 0)})</small>
            </div>
            {reviews.length === 0
              ? <p className="ps-muted">{locale === 'en' ? 'No published reviews yet.' : 'لا توجد مراجعات منشورة بعد.'}</p>
              : <ul className="ps-review-list">{reviews.map((review) => <li key={String(review.id)}>
                <div className="ps-review-head">
                  <span className="ps-stars" aria-label={`${Number(review.rating).toFixed(1)} / 5`}>
                    {[1, 2, 3, 4, 5].map((star) => <Star key={star} size={12}
                      fill={star <= Number(review.rating) ? 'currentColor' : 'none'}/>)}
                  </span>
                  <b>{textOf(review.title, locale) || textOf(review.author_name, locale)}</b>
                  {review.verified_purchase && <span className="ps-verified">{locale === 'en' ? 'Verified purchase' : 'شراء موثّق'}</span>}
                </div>
                <p>{textOf(review.body, locale)}</p>
                <div className="ps-review-foot">
                  <small>{new Date(review.created_at).toLocaleDateString(locale === 'en' ? 'en-US' : 'ar-YE')}</small>
                  <button type="button" disabled={!signedIn} onClick={() => markHelpful(String(review.id))}>
                    <ThumbsUp size={12}/>{locale === 'en' ? 'Helpful' : 'مفيد'} ({Number(review.helpful_count || 0)})
                  </button>
                </div>
              </li>)}</ul>}
            {signedIn ? <form className="ps-review-form" onSubmit={(event) => { event.preventDefault(); void submitReview(); }}>
              <label>{locale === 'en' ? 'Your rating' : 'تقييمك'}
                <select value={reviewDraft.rating} onChange={(event) => setReviewDraft((current) => ({...current, rating: Number(event.target.value)}))}>
                  {[5, 4, 3, 2, 1].map((rating) => <option key={rating} value={rating}>{rating} {locale === 'en' ? 'stars' : 'نجوم'}</option>)}
                </select>
              </label>
              <label>{locale === 'en' ? 'Title' : 'العنوان'}
                <input maxLength={160} value={reviewDraft.title} onChange={(event) => setReviewDraft((current) => ({...current, title: event.target.value}))}/>
              </label>
              <label>{locale === 'en' ? 'Review' : 'المراجعة'}
                <textarea maxLength={2000} rows={3} value={reviewDraft.body} onChange={(event) => setReviewDraft((current) => ({...current, body: event.target.value}))}/>
              </label>
              <button type="submit" className="ps-primary" disabled={reviewBusy}>
                {reviewBusy ? (locale === 'en' ? 'Sending…' : 'جارٍ الإرسال…') : (locale === 'en' ? 'Submit review' : 'إرسال المراجعة')}
              </button>
              <small>{locale === 'en' ? 'Reviews are published after moderation.' : 'تُنشر المراجعات بعد المراجعة.'}</small>
            </form> : <p className="ps-muted">
              {locale === 'en' ? 'Sign in to add a review.' : 'سجّل الدخول لإضافة مراجعة.'}
            </p>}
          </section>
          {related.length > 0 && <section className="ps-detail-section" aria-label={locale === 'en' ? 'Related products' : 'منتجات ذات صلة'}>
            <h3>{locale === 'en' ? 'Related products' : 'منتجات ذات صلة'}</h3>
            <div className="ps-related">{related.map((item: AnyRecord) => {
              const relatedName = locale === 'en' && textOf(item.name_en, 'en') ? textOf(item.name_en, 'en') : textOf(item.name, locale);
              return <button type="button" key={String(item.id)} onClick={() => setDetailId(String(item.id))}>
                {normalizeImage(item.main_image) && <img src={normalizeImage(item.main_image)} alt="" loading="lazy"/>}
                <span>{relatedName}</span><small>{money(item.price, currency, locale)}</small>
              </button>;
            })}</div>
          </section>}
        </>}
      </section>
    </div>}

    {compare.length > 0 && !compareOpen && <div className="ps-compare-bar" role="region" aria-label={locale === 'en' ? 'Product comparison' : 'مقارنة المنتجات'}>
      <span>{locale === 'en' ? 'Compare' : 'المقارنة'} ({compare.length}/4)</span>
      <div className="ps-compare-thumbs">{compare.map((item) => <button type="button" key={item.productId}
        onClick={() => setCompare((current) => toggleCompare(current, item))}
        aria-label={`${locale === 'en' ? 'Remove' : 'إزالة'} ${item.name || item.sku || item.productId}`}>
        {item.image && <img src={item.image} alt=""/>}<span>{item.name || item.sku || item.productId}</span><X size={13}/>
      </button>)}</div>
      <button type="button" className="ps-primary" onClick={() => setCompareOpen(true)}>
        {locale === 'en' ? 'Compare now' : 'قارن الآن'}
      </button>
      <button type="button" className="ps-clear" onClick={() => setCompare([])}>{locale === 'en' ? 'Clear' : 'مسح'}</button>
    </div>}

    {compareOpen && <div className="ps-overlay" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setCompareOpen(false); }}>
      <section className="ps-modal ps-compare-modal" role="dialog" aria-modal="true" aria-label={locale === 'en' ? 'Product comparison' : 'مقارنة المنتجات'}>
        <button type="button" className="ps-close" onClick={() => setCompareOpen(false)} aria-label={locale === 'en' ? 'Close comparison' : 'إغلاق المقارنة'}><X size={19}/></button>
        <h2>{locale === 'en' ? 'Product comparison' : 'مقارنة المنتجات'}</h2>
        <div className="ps-compare-table" role="table">
          <div className="ps-compare-row ps-compare-head" role="row">
            <span role="columnheader">{locale === 'en' ? 'Attribute' : 'الخاصية'}</span>
            {compareDetails.map((item, index) => <span role="columnheader" key={item.id ?? compare[index]?.productId ?? index}>
              {locale === 'en' && textOf(item.name_en, 'en') ? textOf(item.name_en, 'en') : textOf(item.name, locale) || compare[index]?.name}
            </span>)}
          </div>
          {compareRows.map((row) => <div className="ps-compare-row" role="row" key={row.label}>
            <span role="rowheader">{row.label}</span>
            {row.values.map((value, index) => <span role="cell" key={index}>{value}</span>)}
          </div>)}
        </div>
        <p className="ps-muted">{locale === 'en'
          ? 'Compare uses published product data only; it never creates an order.'
          : 'تستخدم المقارنة بيانات المنتجات المنشورة فقط، ولا تنشأ طلباً.'}</p>
      </section>
    </div>}

    {favoritesOpen && <div className="ps-overlay" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setFavoritesOpen(false); }}>
      <aside className="ps-drawer" role="dialog" aria-modal="true" aria-label={locale === 'en' ? 'Favourites' : 'المفضلة'}>
        <div className="ps-drawer-head"><h2>{locale === 'en' ? 'Saved products' : 'المنتجات المفضلة'} ({favorites.length})</h2>
          <button type="button" className="ps-close" onClick={() => setFavoritesOpen(false)} aria-label={locale === 'en' ? 'Close favourites' : 'إغلاق المفضلة'}><X size={19}/></button></div>
        {favorites.length === 0 && <p className="ps-empty" role="status">{locale === 'en' ? 'Nothing saved yet.' : 'لم تحفظ أي منتج بعد.'}</p>}
        <div className="ps-drawer-lines">{favorites.map((item) => <div className="ps-drawer-line" key={item.productId}>
          <div><b>{item.name || item.sku || item.productId}</b>
            <small dir="ltr">{item.sku || item.productId}</small><span>{money(item.price, currency, locale)}</span></div>
          <div className="ps-qty">
            <button type="button" onClick={() => { setDetailId(item.productId); setFavoritesOpen(false); }} aria-label={`${locale === 'en' ? 'View' : 'عرض'} ${item.name || item.sku || item.productId}`}><Package size={14}/></button>
            <button type="button" className="ps-remove" onClick={() => setFavorites((current) => toggleFavorite(current, item))} aria-label={locale === 'en' ? 'Remove from favourites' : 'إزالة من المفضلة'}><X size={14}/></button>
          </div>
        </div>)}</div>
        <div className="ps-drawer-foot">
          <button type="button" className="ps-checkout" disabled={!favorites.length} onClick={() => {
            setCart((current) => favorites.reduce((acc, item) => addCartLine(acc, {...item, quantity: 1}, cartKey), current));
            setFavoritesOpen(false); setCartOpen(true);
          }}>{locale === 'en' ? 'Add all to cart' : 'أضف الكل إلى السلة'}</button>
          <p className="ps-muted">{locale === 'en' ? 'Favourites stay on this device until you save an order.' : 'تبقى المفضلة على هذا الجهاز حتى تحفظ طلباً.'}</p>
        </div>
      </aside>
    </div>}

    {cartOpen && <div className="ps-overlay" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setCartOpen(false); }}>
      <aside className="ps-drawer" role="dialog" aria-modal="true" aria-label={locale === 'en' ? 'Shopping cart' : 'سلة التسوق'}>
        <div className="ps-drawer-head"><h2>{locale === 'en' ? 'Your cart' : 'سلتك'} ({cartCount})</h2>
          <button type="button" className="ps-close" onClick={() => setCartOpen(false)} aria-label={locale === 'en' ? 'Close cart' : 'إغلاق السلة'}><X size={19}/></button></div>
        {cart.length === 0 && <p className="ps-empty" role="status">{locale === 'en' ? 'Your cart is empty.' : 'سلتك فارغة.'}</p>}
        <div className="ps-drawer-lines">{cart.map((line) => {
          const lineKey = cartLineKey(line);
          return <div className="ps-drawer-line" key={lineKey}>
            <div><b>{locale === 'en' && line.name?.length && /[a-zA-Z]/.test(line.name) ? line.name : line.name || line.sku || line.productId}</b>
              <small dir="ltr">{line.sku || line.productId}</small>
              {(line.packLabel || line.unitLabel) && <em className="ps-line-pack">{line.packLabel || line.unitLabel}</em>}
              <span>{money(line.price * line.quantity, currency, locale)}</span></div>
            <div className="ps-qty">
              <button type="button" onClick={() => changeLineQuantity(lineKey, line.quantity - 1)} aria-label={locale === 'en' ? 'Decrease quantity' : 'تقليل الكمية'}>−</button>
              <input aria-label={locale === 'en' ? 'Quantity' : 'الكمية'} type="number" min={1} max={9999} value={line.quantity}
                onChange={(event) => changeLineQuantity(lineKey, Number(event.target.value))}/>
              <button type="button" onClick={() => changeLineQuantity(lineKey, line.quantity + 1)} aria-label={locale === 'en' ? 'Increase quantity' : 'زيادة الكمية'}>+</button>
              <button type="button" className="ps-remove" onClick={() => removeLineByKey(lineKey)} aria-label={locale === 'en' ? 'Remove item' : 'حذف الصنف'}><X size={14}/></button>
            </div>
          </div>;
        })}</div>
        <div className="ps-drawer-foot">
          <div className="ps-subtotal"><span>{locale === 'en' ? 'Subtotal' : 'المجموع'}</span><b>{money(subtotal, currency, locale)}</b></div>
          <button type="button" className="ps-checkout" disabled={!cart.length} onClick={() => { (signedIn ? saveBuyerCart : saveGuestCart)(cart); openCheckout(); }}>
            {locale === 'en' ? 'Proceed to checkout' : 'إتمام الطلب'}
          </button>
          <p className="ps-muted">{locale === 'en'
            ? 'Prices, stock and delivery are confirmed by the server at checkout. Guest checkout is available.'
            : 'تُؤكد الأسعار والمخزون والتوصيل من الخادم عند إتمام الطلب، ويمكن الشراء كضيف.'}</p>
        </div>
      </aside>
    </div>}

    {quoteProduct && <div className="ps-overlay" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) { setQuoteProduct(null); setQuoteOption(null); } }}>
      <section className="ps-modal ps-quote-modal" role="dialog" aria-modal="true" aria-label={locale === 'en' ? 'Request a quote' : 'طلب سعر'}>
        <button type="button" className="ps-close" onClick={() => { setQuoteProduct(null); setQuoteOption(null); }} aria-label={locale === 'en' ? 'Close' : 'إغلاق'}><X size={19}/></button>
        <h2><FileText size={18}/>{locale === 'en' ? 'Request a quotation' : 'طلب عرض سعر'}</h2>
        <div className="ps-quote-product">
          {normalizeImage(quoteProduct.main_image) && <img src={normalizeImage(quoteProduct.main_image)} alt=""/>}
          <div><b>{locale === 'en' ? textOf(quoteProduct.name_en, 'en') || textOf(quoteProduct.name, locale) : textOf(quoteProduct.name, locale)}</b>
            <small dir="ltr">{textOf(quoteOption?.sku || quoteProduct.sku, locale)}</small>
            {(quoteOption?.label || quoteOption?.unitLabel) && <em className="ps-quote-pack">{textOf(quoteOption.label || quoteOption.unitLabel, locale)}</em>}
          </div>
        </div>
        <div className="ps-quote-form">
          <label><span>{locale === 'en' ? 'Customer organisation' : 'المنشأة الطالبة'}</span>
            <select value={quoteOrg} onChange={(e) => setQuoteOrg(e.target.value)}>
              <option value="">{locale === 'en' ? 'Select…' : 'اختر المنشأة…'}</option>
              {quoteOrgs.map((o) => <option key={o.id} value={o.id}>{textOf(o.name, locale)}</option>)}
            </select></label>
          <label><span>{locale === 'en' ? 'Quantity' : 'الكمية المطلوبة'}</span>
            <input type="number" min="1" value={quoteQty} onChange={(e) => setQuoteQty(e.target.value)}/></label>
          <label><span>{locale === 'en' ? 'Notes' : 'ملاحظات'}</span>
            <textarea rows={3} value={quoteNotes} placeholder={locale === 'en' ? 'Delivery date, packaging, registration…' : 'موعد التسليم، التعبئة، التسجيل…'} onChange={(e) => setQuoteNotes(e.target.value)}/></label>
          <button type="button" className="ps-primary" disabled={quoteBusy} onClick={() => void submitQuote()}>
            {quoteBusy ? (locale === 'en' ? 'Sending…' : 'جارٍ الإرسال…') : (locale === 'en' ? 'Send request' : 'إرسال الطلب')}
          </button>
          <p className="ps-muted">{locale === 'en' ? 'Our sales team will reply with a formal quotation.' : 'سيرد عليك فريق المبيعات بعرض سعر رسمي.'}</p>
        </div>
      </section>
    </div>}
  </div>;
}
