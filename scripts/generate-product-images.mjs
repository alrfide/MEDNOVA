// Generate three clean local SVG views per catalog product and set products.main_image.
// The extra views are derived from the same SKU/icon so the public gallery can
// show more than one image without any DB schema or seed data change.
// Usage: DATABASE_URL=... node scripts/generate-product-images.mjs
import pg from 'pg';
import fs from 'node:fs';
import path from 'node:path';

const { Pool } = pg;
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const OUT = path.join(process.cwd(), 'apps', 'web', 'public', 'images', 'products');
fs.mkdirSync(OUT, { recursive: true });

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const THEMES = [
  ['#e8f6f7', '#c7e6e6', '#2f8c88'],
  ['#eaf1fb', '#cbdff5', '#3f7cb5'],
  ['#fff1e6', '#f6d9bf', '#c07a3e'],
  ['#f0ecfb', '#d9d0f5', '#6b57ae'],
  ['#eaf7ef', '#ccebd7', '#3f9466'],
  ['#fdeef2', '#f5d3de', '#b65a78'],
];

// Simple, recognisable line icons drawn in a 64x64 box.
const ICONS = {
  gloves: '<path d="M20 30V14a4 4 0 0 1 8 0v12-16a4 4 0 0 1 8 0v16-12a4 4 0 0 1 8 0v22c0 10-6 16-16 16-8 0-12-4-16-10l-6-9a4 4 0 0 1 6-5l8 8z"/>',
  mask: '<path d="M12 24c8-6 32-6 40 0l-4 18c-10 8-22 8-32 0z"/><path d="M12 24l-6-4M52 24l6-4M20 42c8 4 16 4 24 0"/>',
  syringe: '<path d="M14 50l8-8M18 46l-6 6M22 42l20-20M36 18l10-10M42 16l8 8M28 36l8 8M20 28l8 8"/>',
  monitor: '<rect x="10" y="16" width="44" height="30" rx="5"/><path d="M20 46v8M44 46v8M16 30h8l4-8 6 16 4-8h10"/>',
  stethoscope: '<path d="M20 12v18a12 12 0 0 0 24 0V12"/><path d="M14 12h12M38 12h12"/><circle cx="44" cy="42" r="8"/>',
  medicine: '<rect x="10" y="24" width="44" height="20" rx="10"/><path d="M32 24v20M32 34h10"/>',
  lab: '<path d="M24 10h16M28 10v28l-6 14a5 5 0 0 0 9 4l6-14V10"/><path d="M24 34h16"/>',
  bottle: '<path d="M26 8h12v10l6 8v26a4 4 0 0 1-4 4H24a4 4 0 0 1-4-4V26l6-8z"/><path d="M20 34h24"/>',
  box: '<path d="M12 22l20-10 20 10v20L32 52 12 42z"/><path d="M12 22l20 10 20-10M32 32v20"/>',
  device: '<rect x="14" y="10" width="36" height="44" rx="6"/><path d="M22 22h20M22 30h20M22 38h12"/><circle cx="42" cy="46" r="2"/>',
};

const pickIcon = (name, category) => {
  const t = `${name} ${category}`.toLowerCase();
  if (/قفاز|glove/.test(t)) return 'gloves';
  if (/كمامة|ماسك|mask/.test(t)) return 'mask';
  if (/سرنجة|حقن|syringe|إبرة/.test(t)) return 'syringe';
  if (/ضغط|blood pressure|bp/.test(t)) return 'monitor';
  if (/سماعة|stethoscope/.test(t)) return 'stethoscope';
  if (/محلول|سائل|salne|saline|وريدي| infusion/.test(t)) return 'bottle';
  if (/حرارة|thermometer/.test(t)) return 'device';
  if (/شاش|ضماد|gauze|bandage/.test(t)) return 'box';
  if (/مختبر|lab|عينة|أنبوب/.test(t)) return 'lab';
  if (/دواء|قرص|كبسولة|medicine|tablet|أتورفا/.test(t)) return 'medicine';
  if (/جهاز|device|monitor/.test(t)) return 'device';
  return 'box';
};

const VIEWS = [
  { suffix: '', kind: 'hero', offset: 0 },
  { suffix: '-detail', kind: 'detail', offset: 1 },
  { suffix: '-package', kind: 'package', offset: 3 },
];

const svgFor = (p, index, view) => {
  const [bg1, bg2, ink] = THEMES[(index + view.offset) % THEMES.length];
  const iconKey = pickIcon(p.name, p.category);
  const label = String(p.name || '').trim().slice(0, 34);
  const sku = esc(p.sku);
  const name = esc(p.name);
  const icon = ICONS[iconKey];

  if (view.kind === 'detail') {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="480" viewBox="0 0 480 480" role="img" aria-label="${name} — تفاصيل">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${bg1}"/><stop offset="1" stop-color="${bg2}"/></linearGradient></defs>
<rect width="480" height="480" rx="28" fill="url(#g)"/>
<circle cx="240" cy="196" r="158" fill="#ffffff" opacity="0.55"/>
<circle cx="240" cy="196" r="112" fill="none" stroke="${ink}" stroke-width="1" opacity="0.18"/>
<g transform="translate(116,72) scale(5.0)" fill="none" stroke="${ink}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${icon}</g>
<text x="240" y="386" text-anchor="middle" font-family="Cairo, Arial, sans-serif" font-size="22" font-weight="700" fill="${ink}">${esc(label)}</text>
<text x="240" y="420" text-anchor="middle" font-family="Cairo, Arial, sans-serif" font-size="15" fill="${ink}" opacity="0.85">تفاصيل المنتج · ${sku}</text>
</svg>`;
  }

  if (view.kind === 'package') {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="480" viewBox="0 0 480 480" role="img" aria-label="${name} — العبوة">
<defs><linearGradient id="g" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="${bg1}"/><stop offset="1" stop-color="${bg2}"/></linearGradient></defs>
<rect width="480" height="480" rx="28" fill="url(#g)"/>
<rect x="104" y="62" width="272" height="330" rx="22" fill="#ffffff" opacity="0.74"/>
<rect x="104" y="62" width="272" height="62" rx="22" fill="${ink}" opacity="0.12"/>
<text x="240" y="102" text-anchor="middle" font-family="Arial, sans-serif" font-size="19" font-weight="800" letter-spacing="2" fill="${ink}">MEDNOVA</text>
<g transform="translate(184,142) scale(1.75)" fill="none" stroke="${ink}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${icon}</g>
<text x="240" y="300" text-anchor="middle" font-family="Cairo, Arial, sans-serif" font-size="20" font-weight="700" fill="${ink}">${esc(label)}</text>
<line x1="150" y1="326" x2="330" y2="326" stroke="${ink}" stroke-width="1" opacity="0.35"/>
<text x="240" y="360" text-anchor="middle" font-family="monospace" font-size="17" fill="${ink}">${sku}</text>
</svg>`;
  }

  // Hero view keeps the original stable filename and appearance.
  return `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="480" viewBox="0 0 480 480" role="img" aria-label="${name}">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${bg1}"/><stop offset="1" stop-color="${bg2}"/></linearGradient></defs>
<rect width="480" height="480" rx="28" fill="url(#g)"/>
<circle cx="240" cy="200" r="145" fill="#ffffff" opacity="0.45"/>
<g transform="translate(120,90) scale(3.6)" fill="none" stroke="${ink}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${icon}</g>
<text x="240" y="370" text-anchor="middle" font-family="Cairo, Arial, sans-serif" font-size="24" font-weight="700" fill="${ink}">${esc(label)}</text>
<text x="240" y="404" text-anchor="middle" font-family="monospace" font-size="18" fill="${ink}" opacity="0.85">${sku}</text>
</svg>`;
};

const { rows } = await pool.query(`SELECT p.id, p.sku, p.name, COALESCE(c.name,'') AS category
  FROM products p LEFT JOIN categories c ON c.id=p.category_id ORDER BY p.sku`);
let count = 0;
for (const [i, p] of rows.entries()) {
  for (const view of VIEWS) {
    const file = path.join(OUT, `${p.sku}${view.suffix}.svg`);
    fs.writeFileSync(file, svgFor(p, i, view), 'utf8');
  }
  // Only link the hero. Same-value updates are skipped so regeneration is a
  // no-op for the database and the restorable seed snapshot stays unchanged.
  await pool.query('UPDATE products SET main_image=$1 WHERE id=$2 AND (main_image IS DISTINCT FROM $1)',
    [`/images/products/${p.sku}.svg`, p.id]);
  count++;
}
console.log(`Generated ${count * VIEWS.length} product images (${count} products × ${VIEWS.length} views) and linked the heroes in the database.`);
await pool.end();
