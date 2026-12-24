'use strict';
// Customer search against real Postgres (PGlite in CI): location, relevance, filters, paging and safety.
// The fixtures mirror real Denver-area data shapes: most listings have a ZIP but no map pin, some only a city,
// and suburbs such as Lakewood that USPS files under other post offices.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { Worker, MessageChannel, receiveMessageOnPort } = require('node:worker_threads');

function database() {
  const worker = new Worker(path.join(__dirname, 'helpers/claim-postgres-worker.js'));
  const queries = [];
  function call(op, sql, args = []) {
    queries.push({ op, sql, args });
    const signalBuffer = new SharedArrayBuffer(4);
    const { port1, port2 } = new MessageChannel();
    worker.postMessage({ op, sql, args, signalBuffer, responsePort: port2 }, [port2]);
    assert.notEqual(Atomics.wait(new Int32Array(signalBuffer), 0, 0, 30000), 'timed-out');
    const response = receiveMessageOnPort(port1).message;
    port1.close();
    if (response.error) throw Error(response.error);
    return response.value;
  }
  return {
    queries,
    exec: (sql) => call('exec', sql),
    prepare: (sql) => ({ get: (...args) => call('get', sql, args), all: (...args) => call('all', sql, args), run: () => { throw Error('Search must not write to the database'); } }),
    close: async () => { call('close', ''); await worker.terminate(); },
  };
}

// Point every module at the test database through the require cache (no network, no DATABASE_URL).
function load(db) {
  const dbPath = require.resolve('../db');
  for (const key of Object.keys(require.cache)) if (key.includes(`${path.sep}lib${path.sep}`)) delete require.cache[key];
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: db };
  return { page: require('../lib/search-page'), engine: require('../lib/search-engine'), suggest: require('../lib/search-suggest') };
}

const schema = `
CREATE TABLE pro_profiles (
 id INTEGER PRIMARY KEY, user_id INTEGER, claim_status TEXT DEFAULT 'unclaimed',
 business_name TEXT, city TEXT, state TEXT, zip_code TEXT DEFAULT '', latitude DOUBLE PRECISION, longitude DOUBLE PRECISION,
 source_url TEXT DEFAULT 'https://booksy.com/test', source_name TEXT DEFAULT 'Booksy',
 onboarding_completed INTEGER DEFAULT 0, professional_handle TEXT DEFAULT '', workplace_name TEXT DEFAULT '', bio TEXT DEFAULT '',
 category TEXT DEFAULT 'barber', accent TEXT DEFAULT 'slate', initials TEXT DEFAULT 'T', price_min INTEGER DEFAULT 0, price_max INTEGER DEFAULT 0,
 license_verified INTEGER DEFAULT 0, profile_photo_url TEXT DEFAULT '', booking_url TEXT DEFAULT ''
); ALTER TABLE pro_profiles ADD COLUMN IF NOT EXISTS claimed_at TIMESTAMPTZ, ADD COLUMN IF NOT EXISTS source_url TEXT, ADD COLUMN IF NOT EXISTS city TEXT, ADD COLUMN IF NOT EXISTS state TEXT;
CREATE TABLE subscriptions (pro_id INTEGER, status TEXT, trial_ends_at TIMESTAMPTZ, past_due_since TIMESTAMPTZ);
CREATE TABLE pro_categories (pro_id INTEGER, category TEXT);
CREATE TABLE services (id INTEGER, pro_id INTEGER, name TEXT, price INTEGER);
CREATE TABLE reviews (id INTEGER, pro_id INTEGER, rating INTEGER);
CREATE TABLE portfolio_items (id INTEGER, pro_id INTEGER, image_url TEXT, caption TEXT);
CREATE TABLE marketing_campaigns (id INTEGER, pro_id INTEGER, status TEXT, campaign_type TEXT, created_at TIMESTAMPTZ DEFAULT now());
CREATE TABLE shops (id INTEGER PRIMARY KEY, name TEXT, city TEXT, state TEXT, zip_code TEXT DEFAULT '', latitude DOUBLE PRECISION, longitude DOUBLE PRECISION, claim_status TEXT DEFAULT 'unclaimed', operational_status TEXT DEFAULT 'verified', logo_url TEXT DEFAULT '', tagline TEXT DEFAULT '', description TEXT DEFAULT '', specialties JSONB DEFAULT '[]', profile_published_at TIMESTAMPTZ, booking_url TEXT DEFAULT '', neighborhood TEXT DEFAULT '');
CREATE TABLE shop_categories (shop_id INTEGER, category TEXT);
INSERT INTO pro_profiles (id, business_name, city, state, zip_code, latitude, longitude, bio, workplace_name, booking_url) VALUES
 (1, 'Pinned Fades', 'Denver', 'CO', '80202', 39.7392, -104.9903, 'Razor fades and beard work', 'Pinned Shop', 'https://book.example/pinned'),
 (2, 'Far Pinned', 'Denver', 'CO', '80202', 38.8339, -104.8214, 'Razor fades', '', ''),
 (3, 'Zip Only Barber', 'Denver', 'CO', '80206', NULL, NULL, '', 'Cherry Creek Cuts', 'https://book.example/zip'),
 (4, 'City Only Barber', 'Denver', 'CO', '', NULL, NULL, '', '', ''),
 (5, 'Other State Denver', 'Denver', 'NC', '28037', NULL, NULL, 'Razor fades', '', ''),
 (6, 'Private Draft', 'Denver', 'CO', '80202', NULL, NULL, 'Razor fades', '', ''),
 (7, 'No Provenance', 'Denver', 'CO', '80202', NULL, NULL, 'Razor fades', '', ''),
 (8, 'Lakewood Stylist', 'Lakewood', 'CO', '', NULL, NULL, 'Balayage and lived-in blonde', '', ''),
 (9, 'Lakewood Edge Barber', 'Lakewood', 'CO', '80401', NULL, NULL, '', '', ''),
 (10, 'Aurora Lash Studio', 'Aurora', 'CO', '80012', NULL, NULL, '', '', 'https://book.example/lash'),
 (11, 'Busy Shop One', 'Denver', 'CO', '80203', NULL, NULL, '', 'Busy Shop', ''),
 (12, 'Busy Shop Two', 'Denver', 'CO', '80203', NULL, NULL, '', 'Busy Shop', ''),
 (13, 'Busy Shop Three', 'Denver', 'CO', '80203', NULL, NULL, '', 'Busy Shop', ''),
 (14, 'Solo Neighbor', 'Denver', 'CO', '80203', NULL, NULL, '', 'Solo Studio', '');
UPDATE pro_profiles SET user_id = 6, claim_status = 'claimed' WHERE id = 6;
UPDATE pro_profiles SET source_url = '' WHERE id = 7;
INSERT INTO pro_categories SELECT id, 'barber' FROM pro_profiles WHERE id NOT IN (8, 10);
INSERT INTO pro_categories VALUES (8, 'colorist'), (8, 'stylist'), (10, 'eyelash_technician');
INSERT INTO services VALUES (1, 3, 'Skin fade', 40);
INSERT INTO shops (id, name, city, state, zip_code, latitude, longitude, operational_status, booking_url) VALUES
 (1, 'Pinned Barbershop', 'Denver', 'CO', '80202', 39.7392, -104.9903, 'verified', 'https://book.example/shop'),
 (2, 'Zip Salon', 'Denver', 'CO', '80206', NULL, NULL, 'verified', ''),
 (3, 'Closed Salon', 'Denver', 'CO', '80206', NULL, NULL, 'closed', ''),
 (4, 'Far Salon', 'Pueblo', 'CO', '81003', NULL, NULL, 'verified', '');
INSERT INTO shop_categories VALUES (1, 'barber'), (2, 'stylist'), (3, 'stylist'), (4, 'stylist');
`;

const html = (page, query) => page.render({ query, req: { headers: {} }, currentUser: null, session: null }, {
  proCard: (pro) => `<article data-pro="${pro.id}"><h3>${pro.business_name}</h3><span class="d">${pro.distanceText}</span><span class="why">${pro.matchReason || ''}</span></article>`,
  businessCard: (shop) => `<article data-shop="${shop.id}"><h3>${shop.name}</h3><span class="d">${shop.distanceText}</span></article>`,
  savedIdsFor: () => new Set(),
}).body;
const ids = (body, kind = 'pro') => [...body.matchAll(new RegExp(`data-${kind}="(\\d+)"`, 'g'))].map((m) => Number(m[1]));

test('radius search places listings by pin, then ZIP, then city, and never shows hidden ones', async () => {
  const db = database();
  try {
    db.exec(schema);
    const { page } = load(db);
    const body = html(page, { q: 'barber', city: 'Denver, CO' });
    const pros = ids(body);
    // Pinned (exact), ZIP-only and city-only Denver listings all appear; a pin 60 miles away does not.
    assert.ok(pros.includes(1) && pros.includes(3) && pros.includes(4), pros.join(','));
    assert.ok(!pros.includes(2), 'far pin excluded');
    for (const hidden of [5, 6, 7]) assert.ok(!pros.includes(hidden), `listing ${hidden} must stay hidden`);
    // City-only listings rank after ones we can place more precisely.
    assert.ok(pros.indexOf(4) > pros.indexOf(3));
    assert.match(body, /0\.0 mi away/);
    assert.match(body, /About 2 mi away|Under 1 mi away/);
    assert.match(body, /In Denver/);
    assert.match(body, /distances are approximate/);
    assert.match(body, /Barbers near Denver, CO/);
    // Tabs carry counts; the All view shows both sections.
    assert.match(body, /Professionals <span class="tv-tab-count">\d+<\/span>/);
    assert.match(body, /Pinned Barbershop/);
    assert.doesNotMatch(body, /Closed Salon/);
  } finally { await db.close(); }
});

test('suburbs USPS files elsewhere still search by distance, and their own listings always count', async () => {
  const db = database();
  try {
    db.exec(schema);
    const { page } = load(db);
    const lakewood = html(page, { city: 'Lakewood, CO', type: 'professionals' });
    // 80401's ZIP center is in Golden (~6 mi), but a listing filed under Lakewood belongs to a Lakewood search.
    assert.ok(ids(lakewood).includes(9));
    assert.ok(ids(lakewood).includes(8));
    assert.match(lakewood, /in or within 5 miles of Lakewood, CO/);
    // Natural language: trade + place in one box.
    const aurora = html(page, { q: 'lash extensions in aurora' });
    assert.deepEqual(ids(aurora), [10]);
    assert.match(aurora, /Lash technicians near Aurora, CO/);
  } finally { await db.close(); }
});

test('typos are corrected only when the words as typed find nothing', async () => {
  const db = database();
  try {
    db.exec(schema);
    const { page } = load(db);
    const fixed = html(page, { q: 'balyage', city: 'Lakewood, CO' });
    assert.match(fixed, /Showing results for <strong>balayage<\/strong>/);
    assert.ok(ids(fixed).includes(8));
    assert.match(fixed, /About Me/); // evidence from the profile text, not a guess
    const exact = html(page, { q: 'balyage', city: 'Lakewood, CO', exact: '1' });
    assert.doesNotMatch(exact, /Showing results for/);
    assert.match(exact, /No matches near Lakewood, CO yet/);
    // Names are never "corrected".
    const name = html(page, { q: 'Busy Shop' });
    assert.doesNotMatch(name, /Showing results for/);
  } finally { await db.close(); }
});

test('one busy workplace cannot fill the first page, filters narrow, pages are bounded', async () => {
  const db = database();
  try {
    db.exec(schema);
    const { page, engine } = load(db);
    const body = html(page, { city: '80203', type: 'professionals', radius: '1' });
    const order = ids(body);
    // Solo Neighbor (same ZIP) is shown before the third person from Busy Shop.
    assert.ok(order.indexOf(14) < order.indexOf(11), order.join(','));
    const book = html(page, { q: 'barber', city: 'Denver, CO', book: '1', type: 'professionals' });
    assert.deepEqual(ids(book).sort(), [1, 3]);
    assert.match(book, /aria-checked="true"[^>]*><svg[\s\S]*?Books online/);
    // Every candidate query is LIMITed; the page never asks for unbounded rows.
    db.queries.length = 0;
    html(page, { city: 'Denver, CO' });
    const reads = db.queries.filter((q) => /FROM pro_profiles|FROM shops/.test(q.sql) && q.op === 'all' && !/WHERE pro_id IN|WHERE shop_id IN/.test(q.sql));
    assert.ok(reads.length >= 2);
    for (const q of reads) assert.match(q.sql, /LIMIT \d+/);
    assert.ok(!db.queries.some((q) => /SELECT \* FROM (pro_profiles|shops)/.test(q.sql)), 'search selects explicit columns');
    assert.equal(engine.count(engine.proSearch({ text: "' OR 1=1 --", countOnly: true })), 0);
  } finally { await db.close(); }
});

test('empty results say how many exist further out and keep the customer\'s intent', async () => {
  const db = database();
  try {
    db.exec(schema);
    const { page } = load(db);
    const body = html(page, { q: 'barber', city: '80012' });
    assert.match(body, /No matches near 80012 yet/);
    assert.match(body, /See \d+ within 19 miles/);
    assert.match(body, /radius=19/);
    assert.match(body, /q=barber/);
    const nothing = html(page, { q: 'zzqx', city: 'Denver, CO' });
    assert.doesNotMatch(nothing, /within 19 miles/, 'no wider-search button when there is nothing wider');
    assert.match(nothing, /Popular right now/);
  } finally { await db.close(); }
});

test('suggestions offer trades, services (typo tolerant) and real names only', async () => {
  const db = database();
  try {
    db.exec(schema);
    const { suggest } = load(db);
    const trades = suggest.suggest('lash');
    assert.equal(trades.professions[0].value, 'eyelash_technician');
    assert.ok(trades.pros.some((p) => p.label === 'Aurora Lash Studio' && p.href === '/pro/10'));
    const typo = suggest.suggest('balyage');
    assert.equal(typo.corrected, 'balayage');
    assert.equal(typo.services[0].label, 'Balayage');
    const names = suggest.suggest('busy', { near: 'Denver, CO' });
    assert.equal(names.pros.length, 3);
    assert.ok(!suggest.suggest('private').pros.length, 'hidden profiles never appear');
    assert.ok(suggest.suggest('zip sal').businesses.some((b) => b.label === 'Zip Salon'));
    assert.deepEqual(suggest.suggest('a'), { q: 'a', professions: [], services: [], pros: [], businesses: [] });
  } finally { await db.close(); }
});
