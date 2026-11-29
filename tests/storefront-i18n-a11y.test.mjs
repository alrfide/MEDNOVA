import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const ui = readFileSync(new URL('../apps/web/src/features/PublicStorefront.tsx', import.meta.url), 'utf8');
const css = readFileSync(new URL('../apps/web/src/features/publicStorefront.css', import.meta.url), 'utf8');

test('stage 3.2 block renderer resolves localized config for the active channel', () => {
  assert.match(ui, /String\(channel\.locale \|\| ''\)/);
  assert.match(ui, /const localized = asObject\(cfg\[locale\]\)/);
  assert.match(ui, /configText\(config, locale, \['title', 'heading'\]\)/);
  assert.match(ui, /configText\(config, locale, \['text', 'description', 'subtitle', 'body', 'content'\]\)/);
  assert.match(ui, /configValue\(config, locale, \['items', 'slides', 'list', 'entries'\]\)/);
  assert.match(ui, /configText\(obj, locale, \['question', 'title', 'label'\]\)/);
  assert.match(ui, /configText\(obj, locale, \['answer', 'text', 'description', 'body'\]\)/);
  assert.match(ui, /configText\(config, locale, \['html', 'content', 'text', 'body'\]\)/);
  assert.match(ui, /textOf\(cta\.label \?\? cta\.text \?\? cta\.title, locale\)/);
});

test('stage 3.3-3.4 storefront exposes keyboard, screen-reader and metadata affordances', () => {
  assert.match(ui, /className="ps-skip-link" href="#ps-main"/);
  assert.match(ui, /<main className="ps-main" id="ps-main">/);
  assert.match(ui, /index === 0 \? <h1 className="ps-block-title">/);
  assert.match(ui, /role="search"/);
  assert.match(ui, /className="ps-sr-only" htmlFor="ps-search"/);
  assert.ok(ui.includes("aria-label={`${locale === 'en' ? 'Cart' : 'السلة'} (${cartCount})`}"));
  assert.match(ui, /role="status"/);
  assert.match(ui, /meta\[name="description"\]/);
  assert.match(css, /\.ps-store :focus-visible\s*\{\s*outline:/);
  assert.match(css, /\.ps-skip-link:focus\s*\{\s*top:\s*0/);
});
