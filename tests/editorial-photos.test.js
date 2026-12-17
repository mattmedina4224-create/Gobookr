'use strict';
// Homepage and search photography (Dec 2026 editorial refresh): every image the pages point at exists,
// each editorial slot has a credit row, and the AI-generated category images are no longer shown.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

test('every homepage and search image path exists, in WebP and AVIF where a <picture> offers both', () => {
  for (const file of ['routes/home.js', 'routes/public.js']) {
    const src = read(file);
    const paths = [...new Set(src.match(/\/images\/[A-Za-z0-9_./-]+\.(?:webp|avif|jpg|png)/g) || [])];
    assert.ok(paths.length >= 7, `${file} lists its images`);
    for (const p of paths) assert.ok(fs.existsSync(path.join(root, 'public', p)), `${file}: missing ${p}`);
  }
  const home = read('routes/home.js');
  // Tile srcsets are built from the 720px file plus the tile's larger size.
  for (const m of home.matchAll(/img: '(\/images\/editorial\/[a-z-]+)-720\.webp', hi: (\d+|null)/g)) {
    for (const ext of ['webp', 'avif']) {
      assert.ok(fs.existsSync(path.join(root, 'public', `${m[1]}-720.${ext}`)), `${m[1]}-720.${ext}`);
      if (m[2] !== 'null') assert.ok(fs.existsSync(path.join(root, 'public', `${m[1]}-${m[2]}.${ext}`)), `${m[1]}-${m[2]}.${ext}`);
    }
  }
});

test('AI-generated category images are not used in customer-facing sections', () => {
  for (const file of ['routes/home.js', 'routes/public.js']) {
    assert.doesNotMatch(read(file), /category-(barber|hair|massage|tattoos|brows-tint|lashes-ext|nails-art|nails-polish)-v1/);
  }
});

test('each editorial slot is credited and processed only from recorded masters', () => {
  const plan = JSON.parse(read('assets/editorial-masters/plan.json'));
  const credits = read('assets/editorial-masters/credits.csv');
  for (const [slot, p] of Object.entries(plan)) {
    assert.match(credits, new RegExp(`^${slot},.*,${p.id},.*https://www\\.pexels\\.com/photo/${p.id}/`, 'm'), slot);
    assert.ok(fs.readdirSync(path.join(root, 'assets', 'editorial-masters')).some((f) => f.endsWith(`-${p.id}.webp`)), `master for ${slot}`);
  }
  assert.match(read('docs/service-photo-credits.md'), /Editorial photo refresh/);
});

test('editorial images stay light enough to load fast', () => {
  const dir = path.join(root, 'public', 'images', 'editorial');
  for (const f of fs.readdirSync(dir)) {
    const kb = fs.statSync(path.join(dir, f)).size / 1024;
    const limit = /-thumb\./.test(f) ? 16 : /-(480|640|720)\./.test(f) ? 140 : 220;
    assert.ok(kb <= limit, `${f} is ${Math.round(kb)} KB (limit ${limit})`);
  }
});
