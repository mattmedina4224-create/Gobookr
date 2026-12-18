'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('search bounds database candidates before hydration', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'search-engine.js'), 'utf8');
  // Indexable location prefilter (state, then pin box / ZIP list / city list) and a LIMITed, counted page.
  assert.match(src, /UPPER\(\$\{table\}\.state\) IN \(/);
  assert.match(src, /latitude BETWEEN \? AND \? AND \$\{table\}\.longitude BETWEEN \? AND \?/);
  assert.match(src, /COUNT\(\*\) OVER \(\) AS total_count/);
  assert.match(src, /LIMIT \$\{Number\(limit\)\} OFFSET \$\{Number\(offset\)\}/);
  const page = fs.readFileSync(path.join(__dirname, '..', 'lib', 'search-page.js'), 'utf8');
  assert.match(page, /const PAGE_SIZE = 24;/);
  assert.match(page, /const MAX_PAGE = 40;/);
});

test('bounding box encloses a Denver radius search', () => {
  const { boundingBox } = require('../lib/geo-search');
  const box = boundingBox(39.7392, -104.9903, 5);
  assert.ok(box.minLat < 39.7392 && box.maxLat > 39.7392);
  assert.ok(box.minLon < -104.9903 && box.maxLon > -104.9903);
});
