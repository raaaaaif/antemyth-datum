#!/usr/bin/env node
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';

const MAX_JS_GZIP_BYTES = 500 * 1024;
const MAX_DATA_GZIP_BYTES = 1536 * 1024;

const appDir = resolve(import.meta.dirname, '..');
const distAssetsDir = join(appDir, 'dist', 'assets');
const publicDataDir = join(appDir, 'public', 'data');

function measureDir(dirPath, filterFn) {
  const entries = readdirSync(dirPath).filter(filterFn).sort();
  let rawTotal = 0;
  let gzTotal = 0;
  const items = [];
  for (const name of entries) {
    const full = join(dirPath, name);
    if (!statSync(full).isFile()) continue;
    const buf = readFileSync(full);
    const gz = gzipSync(buf, { level: 9 });
    rawTotal += buf.length;
    gzTotal += gz.length;
    items.push({ name, raw: buf.length, gz: gz.length });
  }
  return { items, rawTotal, gzTotal };
}

const jsStats = measureDir(distAssetsDir, (f) => f.endsWith('.js') || f.endsWith('.mjs'));
const dataStats = measureDir(publicDataDir, (f) => f.endsWith('.json') || f.endsWith('.geojson'));

console.log('=== ANTEMYTH // DATUM: BUNDLE & DATA BUDGET REPORT ===');
console.log('\n[JS Assets (dist/assets/*.js, *.mjs)]');
for (const item of jsStats.items) {
  console.log(`  ${item.name.padEnd(36)} raw ${(item.raw / 1024).toFixed(1).padStart(7)} KB | gz ${(item.gz / 1024).toFixed(1).padStart(6)} KB`);
}
console.log(`  TOTAL JS GZIPPED: ${(jsStats.gzTotal / 1024).toFixed(1)} KB / ${(MAX_JS_GZIP_BYTES / 1024).toFixed(0)} KB budget`);

console.log('\n[Static Corridor Data (public/data/*)]');
for (const item of dataStats.items) {
  console.log(`  ${item.name.padEnd(36)} raw ${(item.raw / 1024).toFixed(1).padStart(7)} KB | gz ${(item.gz / 1024).toFixed(1).padStart(6)} KB`);
}
console.log(`  TOTAL DATA GZIPPED: ${(dataStats.gzTotal / 1024).toFixed(1)} KB / ${(MAX_DATA_GZIP_BYTES / 1024).toFixed(0)} KB budget`);

let failed = false;
if (jsStats.gzTotal >= MAX_JS_GZIP_BYTES) {
  console.error(`\nFAIL: JS gzipped total (${jsStats.gzTotal} B) exceeds ${MAX_JS_GZIP_BYTES} B ceiling!`);
  failed = true;
}
if (dataStats.gzTotal >= MAX_DATA_GZIP_BYTES) {
  console.error(`\nFAIL: Data gzipped total (${dataStats.gzTotal} B) exceeds ${MAX_DATA_GZIP_BYTES} B ceiling!`);
  failed = true;
}

if (failed) {
  process.exit(1);
}
console.log('\nPASS: All edge bundle and static data budgets cleared.');
