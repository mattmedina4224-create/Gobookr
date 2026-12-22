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
  const pub = fs.readFileSync(path.join(root, 'lib', 'search-page.js'), 'utf8');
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

test('result summary counts professionals and businesses, including listings filed under the searched city', () => {
  const pub = fs.readFileSync(path.join(root, 'lib', 'search-page.js'), 'utf8');
  assert.match(pub, /professional\$\{result\.proTotal === 1 \? '' : 's'\}/);
  assert.match(pub, /business\$\{result\.shopTotal === 1 \? '' : 'es'\}/);
  assert.match(pub, /in or ' : ''\}within/);
});

test('"City, ST" searches without a map center match the city and state, not the whole string', () => {
  const src = fs.readFileSync(path.join(root, 'routes', 'public.js'), 'utf8');
  const fn = src.slice(src.indexOf('function textLocationFilter'), src.indexOf('function likeValue'));
  const likeSrc = src.slice(src.indexOf('function likeValue'), src.indexOf('\n', src.indexOf('function likeValue')));
  const textLocationFilter = new Function(`${likeSrc}\n${fn}\nreturn textLocationFilter;`)();
  assert.deepEqual(textLocationFilter('Lakewood, CO').args, ['Lakewood', 'CO']);
  assert.match(textLocationFilter('Lakewood, CO').sql, /LOWER\(city\) = LOWER\(\?\) AND UPPER\(state\) = \?/);
  assert.deepEqual(textLocationFilter('Highlands Ranch, co', 'p.').args, ['Highlands Ranch', 'CO']);
  assert.match(textLocationFilter('Highlands Ranch, co', 'p.').sql, /p\.city/);
  assert.deepEqual(textLocationFilter('Lakewood').args, ['%Lakewood%', '%Lakewood%', '%Lakewood%']);
  assert.equal((src.match(/textLocationFilter\(city/g) || []).length, 1, 'openings page');
  // Search uses the same rule, table-qualified, when a place cannot be mapped.
  const engine = require('../lib/search-engine');
  assert.deepEqual(engine.textLocationFilter('Lakewood, CO', 'shops').args, ['Lakewood', 'CO']);
  assert.match(engine.textLocationFilter('Lakewood, CO', 'shops').sql, /LOWER\(shops\.city\) = LOWER\(\?\) AND UPPER\(shops\.state\) = \?/);
  for (const file of ['pro-entry.js', 'business-team.js', 'pro.js']) assert.doesNotMatch(fs.readFileSync(path.join(root, 'routes', file), 'utf8'), /GOBOOKR (FOR|·)/);
});
