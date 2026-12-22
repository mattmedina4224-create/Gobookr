'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const page = require('../lib/search-page');

const SUPPORTED = [1, 2, 3, 4, 5, 7, 9, 11, 13, 15, 17, 19];

test('search defaults to five miles and preserves every supported customer choice', () => {
  for (const value of [undefined, null, '', 'invalid', '99', '10']) assert.equal(page.parse({ radius: value }).radius, 5);
  for (const value of SUPPORTED) assert.equal(page.parse({ radius: String(value) }).radius, value);
});

test('distance and result type controls share one box and matching white selections', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'discovery.css'), 'utf8');
  assert.match(css, /\.results-actions \{[^}]*height:48px;[^}]*border:1px solid var\(--paper-line\);[^}]*background:var\(--paper-soft\);/);
  assert.match(css, /\.distance-control \{[^}]*display:flex; align-items:center; height:38px;/);
});

test('search results distance menu offers the supported radius values', () => {
  assert.deepEqual(page.RADIUS_CHOICES, SUPPORTED);
  const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'search-page.js'), 'utf8');
  assert.match(src, /RADIUS_CHOICES\.map\(\(m\) => \(\{ label: `Within \$\{m\} mile/);
});

test('ordinary search does not require profile coordinates', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'search-engine.js'), 'utf8');
  // ZIP and city centers place listings that have no map pin; pins win when present.
  assert.match(src, /COALESCE\(zd\.miles, cd\.miles\)/);
  assert.match(src, /'exact' WHEN zd\.miles IS NOT NULL THEN 'zip' WHEN cd\.miles IS NOT NULL THEN 'city'/);
});

test('category search uses membership rows so one professional can match every selected specialty', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'search-engine.js'), 'utf8');
  assert.match(src, /EXISTS \(SELECT 1 FROM pro_categories pc WHERE pc\.pro_id = pro_profiles\.id AND pc\.category = \?\)/);
  assert.doesNotMatch(src, /JOIN pro_categories/);
});

test('home search offers the same supported radius sequence as results', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'routes', 'public.js'), 'utf8');
  const values = [...source.matchAll(/<option value="(\d+)"(?: selected)?>\d+ mile(?:s)?<\/option>/g)].map((match) => Number(match[1]));
  assert.deepEqual(values.slice(0, 12), SUPPORTED);
});

test('links keep every filter when one thing changes', () => {
  const state = { q: 'skin fade', city: 'Denver, CO', category: 'barber', type: 'professionals', radius: 9, lat: null, lon: null, exact: false, filters: { book: true, rating: false, open: false, verified: false } };
  const url = new URL('https://x' + page.link(state, { radius: 19, page: '' }));
  assert.equal(url.searchParams.get('q'), 'skin fade');
  assert.equal(url.searchParams.get('city'), 'Denver, CO');
  assert.equal(url.searchParams.get('category'), 'barber');
  assert.equal(url.searchParams.get('type'), 'professionals');
  assert.equal(url.searchParams.get('radius'), '19');
  assert.equal(url.searchParams.get('book'), '1');
  assert.equal(url.searchParams.has('rating'), false);
  // Five miles is the default and is left out of URLs.
  assert.equal(new URL('https://x' + page.link({ ...state, radius: 5 }, {})).searchParams.has('radius'), false);
});
