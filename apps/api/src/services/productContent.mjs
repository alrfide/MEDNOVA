// Shared helpers for per-product rich content. Admin routes validate draft
// input here; public storefront reads only published snapshots mapped here.
// Nothing in this module renders or accepts raw HTML.
import { z } from 'zod';

export const MODULE_TYPES = ['rich_text', 'feature_grid', 'image', 'video', 'guide', 'safety'];
export const EVENT_TYPES = ['product_view', 'video_play', 'guide_open', 'module_click'];
const uuid = z.string().uuid();

const bad = (code, status = 400) => Object.assign(new Error(code), { code, status });
const parseJ = (value) => {
  if (value === null || value === undefined) return {};
  if (typeof value === 'object') return value;
  try { return JSON.parse(value); } catch { return {}; }
};
const scalar = (value) => (value === null || value === undefined ? '' : String(value));

// Localized authoring values are flattened to plain text. React escapes them.
function localizedText(value, max = 8000) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string' || typeof value === 'number') return String(value).slice(0, max);
  if (Array.isArray(value)) return value.map((part) => localizedText(part, max)).filter(Boolean).join(' ').slice(0, max);
  if (typeof value === 'object') {
    return localizedText(value.ar ?? value.en ?? value.value ?? value.text ?? value.label ?? '', max);
  }
  return '';
}

// Only absolute http(s) URLs or single-slash local paths. Protocol-relative
// `//host`, backslash variants and data: URIs must never become an image src
// or a guide link: they can silently redirect a guest to an external host.
function safeUrl(value) {
  const url = localizedText(value, 2000).trim();
  if (/^https?:\/\/[^\s<>"'\\]+$/i.test(url)) return url;
  if (/^\/(?![\/\\])[^\s<>"'\\]*$/.test(url)) return url;
  return '';
}

// Public gallery sources use the same narrow allowlist as rich-content images:
// absolute http(s) or one leading slash, never data:, //host or backslashes.
export const safeMediaUrl = (value) => safeUrl(value);

// Embed URLs are constructed here from a provider + validated id. The client
// never supplies markup, scripts, or arbitrary URLs.
export function embedUrlFor(provider, videoId) {
  const id = encodeURIComponent(String(videoId || ''));
  return provider === 'vimeo' ? `https://player.vimeo.com/video/${id}` : `https://www.youtube-nocookie.com/embed/${id}`;
}

// Returns a sanitized config or throws an explicit coded error. Unknown keys
// are dropped so authoring JSON cannot smuggle markup or arbitrary URLs.
export function validateConfig(moduleType, raw, documentIds = []) {
  const cfg = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const allowed = new Set(documentIds.map(String));
  switch (moduleType) {
    case 'rich_text':
    case 'safety': {
      const body = localizedText(cfg.body ?? cfg.text ?? '', 8000);
      if (!body) throw bad('MODULE_BODY_REQUIRED');
      return { body, heading: localizedText(cfg.heading, 200) };
    }
    case 'feature_grid': {
      const items = Array.isArray(cfg.items) ? cfg.items.slice(0, 12) : [];
      const clean = items.map((item) => ({
        label: localizedText(item?.label ?? item?.title, 120),
        value: localizedText(item?.value ?? item?.text, 120),
      })).filter((item) => item.label || item.value);
      if (!clean.length) throw bad('FEATURE_ITEMS_REQUIRED');
      return { items: clean };
    }
    case 'image': {
      const src = safeUrl(cfg.src ?? cfg.url);
      if (!src) throw bad('INVALID_IMAGE_URL');
      return { src, alt: localizedText(cfg.alt, 200) };
    }
    case 'video': {
      const provider = cfg.provider === 'vimeo' ? 'vimeo' : cfg.provider === 'youtube' ? 'youtube' : '';
      const videoId = scalar(cfg.videoId ?? cfg.id).trim();
      const validId = provider === 'youtube' ? /^[A-Za-z0-9_-]{6,20}$/.test(videoId)
        : provider === 'vimeo' ? /^\d{1,12}$/.test(videoId) : false;
      if (!validId) throw bad('INVALID_VIDEO_REFERENCE');
      return { provider, videoId, title: localizedText(cfg.title, 200) };
    }
    case 'guide': {
      const documentId = scalar(cfg.documentId).trim();
      if (!uuid.safeParse(documentId).success || !allowed.has(documentId)) throw bad('INVALID_GUIDE_DOCUMENT');
      return { documentId, label: localizedText(cfg.label, 200) };
    }
    default:
      throw bad('INVALID_MODULE_TYPE');
  }
}

async function documentMap(query, productId, approvedOnly) {
  const filter = approvedOnly
    ? `AND approval_status='approved' AND public_visible=true
       AND (effective_from IS NULL OR effective_from <= CURRENT_DATE)
       AND (effective_to IS NULL OR effective_to >= CURRENT_DATE)`
    : '';
  const rows = (await query(`SELECT id::text AS id,url FROM product_documents WHERE product_id=$1
    ${filter} ORDER BY created_at DESC LIMIT 100`, [productId])).rows;
  return Object.fromEntries(rows.map((row) => [row.id, row.url]));
}

// Public/public-preview payload. Drafts are mapped only for admin-issued
// preview tokens, never from the ordinary published endpoint.
export function mapModules(rows, documents = {}, options = {}) {
  const items = [];
  for (const row of rows) {
    const config = parseJ(row.config);
    const base = {
      id: row.id, moduleType: row.module_type, code: row.code,
      channelId: row.channel_id ? scalar(row.channel_id) : null,
      title: scalar(row.title), titleEn: scalar(row.title_en),
      sortOrder: Number(row.sort_order || 0), publishedVersion: Number(row.published_version || 0),
    };
    if (row.module_type === 'video') {
      items.push({ ...base, config: { ...config, embedUrl: embedUrlFor(config.provider, config.videoId) } });
    } else if (row.module_type === 'guide') {
      const href = documents[String(config.documentId)] || '';
      if (!href && !options.preview) continue;
      items.push({ ...base, config: { ...config, href } });
    } else {
      items.push({ ...base, config });
    }
  }
  return items;
}

export async function publishedModules(query, productId, channelId) {
  const rows = (await query(`SELECT * FROM vw_published_product_content WHERE product_id=$1
    AND (channel_id IS NULL OR channel_id=$2)
    ORDER BY (channel_id IS NOT NULL) DESC, sort_order, code LIMIT 100`, [productId, channelId || null])).rows;
  // A channel-specific module wins over the general module with the same code.
  const seen = new Set();
  const unique = rows.filter((row) => (seen.has(row.code) ? false : (seen.add(row.code), true)));
  return mapModules(unique, await documentMap(query, productId, true));
}

export async function draftModules(query, productId, moduleId) {
  const params = [productId];
  let scope = '';
  if (moduleId) { params.push(moduleId); scope = ` AND id=$${params.length}`; }
  const rows = (await query(`SELECT id,product_id,channel_id,module_type,code,title,title_en,config,visible,
    sort_order,status,published_version FROM product_content_modules WHERE product_id=$1
    AND visible=true${scope} ORDER BY sort_order,code LIMIT 100`, params)).rows;
  return mapModules(rows, await documentMap(query, productId, false), { preview: true });
}

export async function allProductDocuments(query, productId) {
  return documentMap(query, productId, false);
}

export async function approvedProductDocuments(query, productId) {
  return documentMap(query, productId, true);
}
