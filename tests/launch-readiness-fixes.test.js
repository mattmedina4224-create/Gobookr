'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');

test('service searches map to the trade that normally offers them, and nothing else', () => {
  const { inferredCategories, buildSearch, explain } = require('../lib/specialty-search');
  assert.deepEqual(inferredCategories('balayage'), ['colorist']);
  assert.deepEqual(inferredCategories('skin fade'), ['barber']);
  assert.deepEqual(inferredCategories('Lash extensions'), ['eyelash_technician']);
  assert.deepEqual(inferredCategories('Novo Barbers'), []);
  assert.deepEqual(inferredCategories('Sarah'), []);
  assert.deepEqual(inferredCategories('a'), []);
  const s = buildSearch('balayage');
  assert.match(s.where, /ic\.category IN \(\?\)/);
  assert.ok(s.args.includes('colorist'));
  // The trade fallback never becomes a per-profile claim.
  assert.equal(explain({ bio: '', categories: ['colorist'] }, 'balayage'), '');
  const pub = fs.readFileSync(path.join(root, 'routes', 'public.js'), 'utf8');
  assert.match(pub, /No profiles mention/);
  assert.match(pub, /Confirm the service when you book/);
});

test('not-found pages are branded and lead back to search', () => {
  const { notFoundHtml } = require('../lib/not-found');
  const html = notFoundHtml('pro');
  assert.match(html, /Professional not found/);
  assert.match(html, /href="\/search"/);
  assert.match(html, /noindex/);
  const pub = fs.readFileSync(path.join(root, 'routes', 'public.js'), 'utf8');
  const shops = fs.readFileSync(path.join(root, 'routes', 'shops.js'), 'utf8');
  assert.doesNotMatch(pub, /<h1>404/);
  assert.doesNotMatch(shops, /<h1>404/);
});

test('sitemap is an index of bounded child sitemaps', () => {
  const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  assert.match(server, /sitemap\(\?:-\(core\|pros\|shops\)-\(\\d\+\)\)\?\\\.xml/);
  assert.match(server, /<sitemapindex/);
  assert.match(server, /ORDER BY p\.id LIMIT 5000 OFFSET/);
  assert.match(server, /ORDER BY id LIMIT 5000 OFFSET/);
  assert.equal(fs.existsSync(path.join(root, 'public', 'sitemap.xml')), false);
});

test('result summary names city listings instead of "0 results"', () => {
  const pub = fs.readFileSync(path.join(root, 'routes', 'public.js'), 'utf8');
  assert.match(pub, /!totalResults && cityOnlyGrandTotal \? `\$\{cityOnlyGrandTotal\} listed in/);
});
