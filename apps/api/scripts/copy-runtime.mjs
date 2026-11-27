// Copies the plain-ESM (.mjs) runtime modules next to the TypeScript sources
// into dist/, mirroring the src/ layout. tsc does not copy .mjs files, and the
// compiled output imports them at runtime (e.g. dist/index.js -> ./services/*.mjs).
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const srcDir = path.resolve(here, '../src');
const distDir = path.resolve(here, '../dist');

async function copyTree(dir) {
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const from = path.join(dir, entry.name);
    if (entry.isDirectory()) { await copyTree(from); continue; }
    if (!entry.name.endsWith('.mjs')) continue;
    const to = path.join(distDir, path.relative(srcDir, from));
    await fs.mkdir(path.dirname(to), { recursive: true });
    await fs.copyFile(from, to);
  }
}
await copyTree(srcDir);
console.log('MEDNOVA API runtime .mjs modules copied to dist/');
