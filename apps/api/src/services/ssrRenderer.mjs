// React SSR for public storefront pages. This renderer is intentionally free
// of browser globals: it receives published data as props and turns it into a
// static markup. The SPA still mounts afterwards and takes over interaction.
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import fs from 'node:fs';
import path from 'node:path';

const h = React.createElement;
const escapeJson = (value) => JSON.stringify(value).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');
const text = (value, fallback = '') => (value === null || value === undefined || value === '' ? fallback : String(value));
const money = (value, currency, locale) => {
  const amount = Number(value || 0);
  try { return new Intl.NumberFormat(locale === 'en' ? 'en-US' : 'ar-YE', { style: 'currency', currency }).format(amount); }
  catch { return `${amount.toFixed(2)} ${currency}`; }
};
const localized = (value, locale) => {
  if (value && typeof value === 'object') return text(value[locale] ?? value.ar ?? value.en);
  return text(value);
};

let cachedAssets = null;
function assetTags() {
  if (cachedAssets !== null) return cachedAssets;
  try {
    const candidates = [
      path.resolve(process.cwd(), 'apps/web/dist/index.html'),
      path.resolve(process.cwd(), 'dist/index.html'),
    ];
    const file = candidates.find((candidate) => fs.existsSync(candidate));
    if (!file) return (cachedAssets = '<script type="module" src="/src/main.tsx"></script>');
    const html = fs.readFileSync(file, 'utf8');
    const links = [...html.matchAll(/<link\b[^>]*>/gi)].map((match) => match[0]);
    const scripts = [...html.matchAll(/<script\b[^>]*><\/script>/gi)].map((match) => match[0]);
    const moduleScript = scripts.find((tag) => /type="module"/i.test(tag));
    cachedAssets = links.join('\n') + '\n' + (moduleScript || scripts[0] || '<script type="module" src="/src/main.tsx"></script>');
  } catch {
    cachedAssets = '<script type="module" src="/src/main.tsx"></script>';
  }
  return cachedAssets;
}

function Header({ channel, locale }) {
  return h('header', { className: 'ps-topbar' },
    h('div', { className: 'ps-topbar-inner' },
      h('a', { className: 'ps-brand', href: '/store' },
        h('span', { className: 'ps-brand-mark' }, 'M'),
        h('span', null, 'MEDNOVA')),
      h('span', { className: 'ps-channel' }, text(channel?.nameEn && locale === 'en' ? channel.nameEn : channel?.name, 'MEDNOVA Store')),
      h('nav', { className: 'ps-nav' },
        h('a', { href: '/store' }, locale === 'en' ? 'Home' : 'الرئيسية'),
        h('a', { href: '/' }, locale === 'en' ? 'Dashboard' : 'لوحة الحساب'),
        h('a', { href: '/store' }, locale === 'en' ? 'Cart' : 'السلة'))));
}

function Hero({ block, locale }) {
  const cfg = block.config && typeof block.config === 'object' ? block.config : {};
  return h('section', { className: 'ps-hero' },
    h('div', { className: 'ps-hero-copy' },
      h('h1', null, localized(cfg.title ?? block.title, locale)),
      h('p', null, localized(cfg.subtitle ?? cfg.description, locale)),
      cfg.ctaLabel ? h('a', { className: 'ps-button', href: text(cfg.ctaHref, '/store') }, localized(cfg.ctaLabel, locale)) : null));
}

function RichText({ block, locale }) {
  const cfg = block.config && typeof block.config === 'object' ? block.config : {};
  return h('section', { className: 'ps-rich' },
    h('h2', null, localized(cfg.title ?? block.title, locale)),
    h('p', null, localized(cfg.body ?? cfg.text ?? block.config, locale)));
}

function ProductCard({ product, currency, locale }) {
  return h('article', { className: 'ps-product-card' },
    product.image ? h('img', { src: product.image, alt: '', loading: 'lazy' }) : null,
    h('h3', null, text(locale === 'en' ? product.nameEn : product.name, product.name)),
    h('p', { className: 'ps-sku' }, text(product.sku)),
    h('strong', { className: 'ps-price' }, money(product.price, currency, locale)),
    h('span', { className: 'ps-availability' },
      `${locale === 'en' ? 'Available' : 'متاح'}: ${Number(product.available || 0).toLocaleString(locale === 'en' ? 'en-US' : 'ar-YE')}`));
}

function ProductGrid({ products, title, currency, locale }) {
  return h('section', { className: 'ps-section' },
    h('h2', null, title),
    h('div', { className: 'ps-product-grid' }, products.map((product) =>
      h(ProductCard, { key: product.id, product, currency, locale }))));
}

function Storefront({ data }) {
  const { channel, locale, page, blocks = [], products = [] } = data;
  const currency = text(channel?.currency, 'YER');
  const hero = blocks.find((block) => block.block_type === 'hero');
  const rich = blocks.filter((block) => ['rich_text', 'faq', 'features', 'testimonials'].includes(block.block_type));
  const showProducts = page?.page_type !== 'content';
  return h('div', { className: 'ps-app', dir: locale === 'en' ? 'ltr' : 'rtl', lang: locale },
    h(Header, { channel, locale }),
    h('main', { id: 'main' },
      hero ? h(Hero, { block: hero, locale }) : h('section', { className: 'ps-hero' },
        h('h1', null, locale === 'en' ? 'Trusted medical supplies' : 'مستلزمات طبية موثوقة'),
        h('p', null, locale === 'en' ? 'Published catalog, verified stock and transparent pricing.' : 'كتالوج منشور ومخزون موثوق وأسعار واضحة.')),
      !hero && page?.title ? h('h2', { className: 'ps-page-title' }, localized(page.title, locale)) : null,
      showProducts && products.length ? h(ProductGrid, {
        products, currency, locale,
        title: locale === 'en' ? 'Featured products' : 'منتجات مميزة',
      }) : null,
      rich.map((block, index) => h(RichText, { key: block.id || index, block, locale }))),
    h('footer', { className: 'ps-footer' },
      h('span', null, `© ${new Date().getFullYear()} MEDNOVA`),
      h('span', null, locale === 'en' ? 'Published storefront' : 'متجر منشور')));
}

export function renderStorefrontDocument(data) {
  const { seo = {}, canonical, locale, title, description } = data;
  const documentTitle = text(seo.title ?? title, 'MEDNOVA | التجارة الطبية الذكية');
  const metaDescription = text(seo.description ?? description,
    locale === 'en' ? 'MEDNOVA published medical storefront.' : 'متجر MEDNOVA الطبي المنشور.');
  const jsonLd = escapeJson({
    '@context': 'https://schema.org',
    '@type': 'Store',
    name: 'MEDNOVA',
    url: canonical,
    description: metaDescription,
    image: Array.isArray(seo.images) ? seo.images[0] : undefined,
    potentialAction: {
      '@type': 'SearchAction',
      target: `${canonical}/store?q={search_term_string}`,
      'query-input': 'required name=search_term_string',
    },
  });
  const body = renderToStaticMarkup(h(Storefront, { data }));
  return `<!doctype html>
<html lang="${locale === 'en' ? 'en' : 'ar'}" dir="${locale === 'en' ? 'ltr' : 'rtl'}">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<title>${documentTitle.replace(/</g, '&lt;')}</title>
<meta name="description" content="${metaDescription.replace(/"/g, '&quot;').replace(/</g, '&lt;')}"/>
<link rel="canonical" href="${canonical}"/>
<meta property="og:title" content="${documentTitle.replace(/"/g, '&quot;')}"/>
<meta property="og:description" content="${metaDescription.replace(/"/g, '&quot;')}"/>
<meta property="og:type" content="website"/>
<meta property="og:url" content="${canonical}"/>
<meta name="robots" content="index,follow"/>
<script type="application/ld+json">${jsonLd}</script>
${assetTags()}
</head>
<body><div id="root">${body}</div></body>
</html>`;
}
