'use strict';
// Local SEO: which pages exist, what they say to search engines, and what stays out of the index.
// Runs the real routes against Postgres (PGlite in CI, or a real server when TEST_PG_URL is set).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { Worker, MessageChannel, receiveMessageOnPort } = require('node:worker_threads');

function database() {
  const worker = process.env.TEST_PG_URL
    ? new Worker(path.join(__dirname, 'helpers/pg-url-worker.js'), { workerData: { url: process.env.TEST_PG_URL } })
    : new Worker(path.join(__dirname, 'helpers/claim-postgres-worker.js'));
  const queries = [];
  function call(op, sql, args = []) {
    queries.push(sql);
    const signalBuffer = new SharedArrayBuffer(4); const { port1, port2 } = new MessageChannel();
    worker.postMessage({ op, sql, args, signalBuffer, responsePort: port2 }, [port2]);
    assert.notEqual(Atomics.wait(new Int32Array(signalBuffer), 0, 0, 30000), 'timed-out');
    const response = receiveMessageOnPort(port1).message; port1.close();
    if (response.error) throw Error(response.error);
    return response.value;
  }
  return { queries, exec: (sql) => call('exec', sql), prepare: (sql) => ({ get: (...a) => call('get', sql, a), all: (...a) => call('all', sql, a), run: (...a) => call('run', sql, a) }), close: async () => { call('close', ''); await worker.terminate(); } };
}

const SCHEMA = `
CREATE TABLE pro_profiles (id BIGSERIAL PRIMARY KEY, user_id BIGINT, business_name TEXT, category TEXT, bio TEXT DEFAULT '', city TEXT, state TEXT, workplace_name TEXT DEFAULT '', street_address TEXT DEFAULT '', suite TEXT DEFAULT '', zip_code TEXT DEFAULT '', license_verified INTEGER DEFAULT 0, latitude FLOAT8, longitude FLOAT8, website_url TEXT DEFAULT '', booking_url TEXT DEFAULT '', onboarding_completed INTEGER DEFAULT 0, price_min INTEGER DEFAULT 0, price_max INTEGER DEFAULT 0, accent TEXT, initials TEXT, claim_status TEXT DEFAULT 'unclaimed', source_url TEXT, source_name TEXT, profile_photo_url TEXT DEFAULT '', professional_handle TEXT); ALTER TABLE pro_profiles ADD COLUMN IF NOT EXISTS claimed_at TIMESTAMPTZ, ADD COLUMN IF NOT EXISTS source_url TEXT, ADD COLUMN IF NOT EXISTS city TEXT, ADD COLUMN IF NOT EXISTS state TEXT;
CREATE TABLE shops (id BIGSERIAL PRIMARY KEY, owner_user_id BIGINT, name TEXT, description TEXT DEFAULT '', city TEXT, state TEXT, street_address TEXT DEFAULT '', zip_code TEXT DEFAULT '', phone TEXT DEFAULT '', website_url TEXT DEFAULT '', booking_url TEXT DEFAULT '', logo_url TEXT DEFAULT '', tagline TEXT DEFAULT '', neighborhood TEXT DEFAULT '', claim_status TEXT DEFAULT 'unclaimed', operational_status TEXT DEFAULT 'verified', source_url TEXT DEFAULT 'https://source.example', source_name TEXT DEFAULT 'OpenStreetMap contributors', latitude FLOAT8, longitude FLOAT8, specialties JSONB DEFAULT '[]', profile_published_at TIMESTAMPTZ, updated_at TIMESTAMPTZ DEFAULT '2026-12-01T12:00:00Z');
CREATE TABLE pro_categories (pro_id BIGINT, category TEXT, PRIMARY KEY (pro_id, category));
CREATE TABLE shop_categories (shop_id BIGINT, category TEXT, PRIMARY KEY (shop_id, category));
CREATE TABLE subscriptions (id BIGSERIAL PRIMARY KEY, pro_id BIGINT, status TEXT, trial_ends_at TIMESTAMPTZ, past_due_since TIMESTAMPTZ);
CREATE TABLE services (id BIGSERIAL PRIMARY KEY, pro_id BIGINT, name TEXT, price INTEGER);
CREATE TABLE shop_services (id BIGSERIAL PRIMARY KEY, shop_id BIGINT, name TEXT);
CREATE TABLE pro_specialties (pro_id BIGINT, specialty TEXT);
CREATE TABLE reviews (pro_id BIGINT, rating INTEGER);
CREATE TABLE portfolio_items (id BIGSERIAL PRIMARY KEY, pro_id BIGINT, image_url TEXT, caption TEXT);`;
const pros = (n, city, state, category, { bio = '', booking = "'https://book.example/' || g", first = 1 } = {}) => `WITH added AS (INSERT INTO pro_profiles (business_name, category, bio, city, state, booking_url, source_url, source_name) SELECT '${city} ${category} ' || g, '${category}', '${bio}', '${city}', '${state}', ${booking}, 'https://source.example/' || g, 'Booksy' FROM generate_series(${first}, ${first + n - 1}) g RETURNING id) INSERT INTO pro_categories SELECT id, '${category}' FROM added;`;
const shops = (n, city, state, category, columns = '', values = '') => `WITH added AS (INSERT INTO shops (name, city, state${columns && ', ' + columns}) SELECT '${city} shop ' || g, '${city}', '${state}'${values && ', ' + values} FROM generate_series(1, ${n}) g RETURNING id) INSERT INTO shop_categories SELECT id, '${category}' FROM added;`;

let db; let seo; let sitemaps; const routes = [];
async function get(url) {
  const { pathname, searchParams } = new URL('http://x' + url);
  const Router = { match: () => { for (const r of routes) { const m = r.regex.exec(pathname); if (m) return { handler: r.handler, params: Object.fromEntries(r.names.map((name, i) => [name, decodeURIComponent(m[i + 1])])) }; } return null; } };
  const hit = Router.match(); if (!hit) return { status: 404, body: '' };
  const out = { status: 0, headers: {}, body: '' };
  const res = { writeHead: (s, h) => { out.status = s; out.headers = h || {}; }, end: (b) => { out.body = String(b || ''); } };
  await hit.handler({ req: { url, headers: {} }, res, params: hit.params, query: Object.fromEntries(searchParams), currentUser: null, session: null });
  out.location = out.headers.Location; return out;
}
const tag = (html, re) => (re.exec(html) || [])[1];
const canonical = (html) => tag(html, /<link rel="canonical" href="([^"]+)"/);
const jsonLd = (html) => JSON.parse(tag(html, /<script type="application\/ld\+json">(.*?)<\/script>/s));

test.before(() => {
  delete process.env.BUSINESS_TEAMS_ENABLED; // team-sponsored visibility has its own suite
  delete process.env.PUBLIC_SITE_ORIGIN;
  db = database(); db.exec(SCHEMA);
  db.exec([
    pros(40, 'Denver', 'CO', 'barber'), pros(6, 'Denver', 'CO', 'barber', { bio: 'Skin fade and beard work', first: 41 }), pros(4, 'Denver', 'CO', 'massage_therapist'),
    pros(7, 'Aurora', 'CO', 'barber'), pros(9, 'Aurora', 'IL', 'barber'), pros(3, 'Golden', 'CO', 'barber'),
    pros(9, 'Boulder', 'CO', 'barber', { booking: "''" }), pros(9, 'Suite 182', 'TX', 'barber'), pros(3, 'St. Paul', 'MN', 'barber'), pros(3, 'St Paul', 'MN', 'barber', { first: 4 }),
    shops(30, 'Lakewood', 'CO', 'barber'), // licence rows: a name and a city, nothing else
    shops(9, 'Waco', 'TX', 'barber', 'street_address', "g || ' Elm St'"), // an address but no way to make contact
    shops(5, 'Denver', 'CO', 'barber', 'phone', "'303555010' || g"),
    shops(6, 'Denver', 'CO', 'nail_technician', 'phone, operational_status', "'303555020' || g, 'closed'"),
    // Owned profiles: 901 is live, 902 never finished setup, 903 has a lapsed subscription. 904 is imported without a source.
    "INSERT INTO pro_profiles (id, user_id, business_name, category, city, state, onboarding_completed, claim_status) VALUES (901, 1, 'Live Owner', 'barber', 'Denver', 'CO', 1, 'claimed'), (902, 2, 'Unfinished Owner', 'barber', 'Denver', 'CO', 0, 'claimed'), (903, 3, 'Lapsed Owner', 'barber', 'Denver', 'CO', 1, 'claimed');",
    "INSERT INTO pro_profiles (id, business_name, category, city, state, booking_url) VALUES (904, 'No Source', 'barber', 'Denver', 'CO', 'https://book.example/904');",
    "INSERT INTO pro_categories VALUES (901, 'barber'), (902, 'barber'), (903, 'barber'), (904, 'barber'); INSERT INTO subscriptions (pro_id, status) VALUES (901, 'active'), (902, 'active'), (903, 'canceled');",
  ].join('\n'));
  const dbPath = require.resolve('../db');
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: db };
  seo = require('../lib/seo-local'); sitemaps = require('../lib/sitemaps');
  const add = (pattern, handler) => { const names = []; routes.push({ regex: new RegExp('^' + pattern.replace(/:(\w+)/g, (_, n) => { names.push(n); return '([^/]+)'; }) + '$'), names, handler }); };
  require('../routes/local')({ get: add }, { proCard: (p) => `<a href="/pro/${p.id}">${p.business_name}</a>`, businessCard: (s) => `<a href="/shop/${s.id}">${s.name}</a>` });
});
test.after(() => db.close());

test('a trade page exists only with enough real, reachable listings', async () => {
  const page = await get('/discover/co/denver/barbers');
  assert.equal(page.status, 200);
  assert.match(page.body, /<h1>Barbers &amp; barbershops in Denver, CO<\/h1>/);
  assert.match(page.body, /47 barbers and 5 barbershops in Denver/);
  assert.equal(canonical(page.body), 'https://gobookr.com/discover/co/denver/barbers');
  assert.doesNotMatch(page.body, /name="robots"/);
  const thin = await get('/discover/co/denver/massage-therapists');
  assert.equal(thin.status, 302); assert.match(thin.location, /^\/search\?category=massage_therapist&city=Denver/);
  assert.equal((await get('/discover/co/denver/nail-technicians')).status, 302, 'closed businesses never count');
  assert.equal((await get('/discover/co/golden')).status, 302);
});

test('name-only licence rows, uncontactable shops and bad city names never create a page', () => {
  assert.equal(seo.placeBySlug('CO', 'lakewood'), null);
  assert.equal(seo.placeBySlug('CO', 'boulder'), null);
  assert.equal(seo.placeBySlug('TX', 'waco'), null);
  assert.equal(seo.placeBySlug('TX', 'suite-182'), null);
  for (const bad of ['Suite 182', 'R', '101 N Rachal Ave', 'Garden City, Ny', 'Indianapolis City (Balance)', '']) assert.equal(seo.isCityName(bad), false, bad);
  for (const good of ['Denver', 'St. Paul', "Coeur d'Alene", 'Winston-Salem']) assert.equal(seo.isCityName(good), true, good);
});

test('same-named cities stay separate and spelling variants merge', async () => {
  assert.equal(seo.placeBySlug('CO', 'aurora').total, 7);
  assert.equal(seo.placeBySlug('IL', 'aurora').total, 9);
  assert.equal(seo.placeBySlug('MN', 'st-paul').total, 6);
  assert.match((await get('/discover/mn/st-paul/barbers')).body, /6 barbers/);
});

test('every page has its own title, description and canonical', async () => {
  const urls = ['/discover', '/discover/co', '/discover/co/denver', '/discover/co/denver/barbers', '/discover/co/denver/barbers?page=2', '/discover/co/denver/skin-fades', '/discover/co/aurora', '/discover/co/aurora/barbers', '/discover/il/aurora/barbers'];
  const seen = { title: new Set(), description: new Set(), canonical: new Set() };
  for (const url of urls) {
    const { status, body } = await get(url); assert.equal(status, 200, url);
    assert.equal(canonical(body), 'https://gobookr.com' + url);
    seen.title.add(tag(body, /<title>(.*?)<\/title>/)); seen.description.add(tag(body, /<meta name="description" content="([^"]+)"/)); seen.canonical.add(canonical(body));
    assert.equal((body.match(/<h1[ >]/g) || []).length, 1, url);
  }
  for (const [name, set] of Object.entries(seen)) assert.equal(set.size, urls.length, 'unique ' + name);
});

test('specialty pages need listings that mention the specialty', async () => {
  const page = await get('/discover/co/denver/skin-fades');
  assert.match(page.body, /6 professionals in Denver whose name, services or profile mention fades/);
  assert.equal((await get('/discover/co/aurora/skin-fades')).status, 302);
  assert.equal((await get('/discover/co/denver/plumbers')).status, 404);
});

test('old addresses and variants redirect once to the canonical page', async () => {
  const to = async (url) => { const r = await get(url); return [r.status, r.location]; };
  assert.deepEqual(await to('/discover/denver/barber'), [301, '/discover/co/denver/barbers']);
  assert.deepEqual(await to('/discover/aurora/barber'), [301, '/discover/co/aurora/barbers']);
  assert.deepEqual(await to('/discover/CO/denver'), [301, '/discover/co/denver']);
  assert.deepEqual(await to('/discover/co/Denver/barber'), [301, '/discover/co/denver/barbers']);
  assert.deepEqual(await to('/discover/co/denver/barbers?page=1'), [301, '/discover/co/denver/barbers']);
  for (const url of ['/discover/zz', '/discover/zz/denver', '/discover/co/denver/barbers?page=99', '/discover/co/denver/barbers?page=x']) assert.equal((await get(url)).status, 404, url);
  assert.match((await get('/discover/%2f%2fevil.example/barber')).location, /^\/search\?/, 'unknown places only ever go to our own search');
});

test('paging covers every listing once and links onward', async () => {
  const first = await get('/discover/co/denver/barbers'); const second = await get('/discover/co/denver/barbers?page=2');
  const ids = (html) => [...html.matchAll(/href="(\/(?:pro|shop)\/\d+)"/g)].map((m) => m[1]);
  assert.equal(new Set([...ids(first.body), ...ids(second.body)]).size, 52);
  assert.match(first.body, /rel="next" href="\/discover\/co\/denver\/barbers\?page=2"/);
  assert.match(first.body, /\/discover\/co\/aurora\/barbers/, 'links to the same trade nearby');
});

test('structured data describes the list and the breadcrumb trail', async () => {
  const graph = jsonLd((await get('/discover/co/denver/barbers')).body)['@graph'];
  assert.deepEqual(graph.map((n) => n['@type']), ['CollectionPage', 'BreadcrumbList']);
  assert.equal(graph[0].mainEntity.itemListElement.length, 30);
  assert.match(graph[0].mainEntity.itemListElement[0].url, /^https:\/\/gobookr\.com\/(pro|shop)\/\d+$/);
  assert.equal(graph[1].itemListElement.at(-1).item, 'https://gobookr.com/discover/co/denver/barbers');
});

test('a landing page uses a small, fixed number of queries whatever its size', async () => {
  seo.clearMemo(); const start = db.queries.length; await get('/discover/co/denver/barbers');
  assert.ok(db.queries.length - start <= 13, `${db.queries.length - start} queries`);
  const warm = db.queries.length; await get('/discover/co/denver/barbers');
  assert.ok(db.queries.length - warm <= 11, `${db.queries.length - warm} queries when warm`);
  for (const sql of db.queries.slice(start)) assert.doesNotMatch(sql, /SELECT \* FROM (pro_profiles|shops)|outreach|contact_email/);
});

test('sitemaps list exactly the pages that answer 200, and no thin listings', async () => {
  const places = sitemaps.KINDS.places(1).map((u) => u.loc);
  assert.ok(places.includes('/discover/co/denver/barbers') && places.includes('/discover/co/denver/skin-fades') && places.includes('/discover/co'));
  for (const loc of places) assert.equal((await get(loc)).status, 200, loc);
  assert.equal(sitemaps.KINDS.shops(1).length, 5, 'only open businesses that can be contacted');
  assert.equal(sitemaps.KINDS.shops(1)[0].lastmod, '2026-12-01');
  assert.equal(sitemaps.KINDS.pros(1).length, 85, 'professionals without a booking page or website are left out');
  const listed = sitemaps.KINDS.pros(1).map((u) => u.loc);
  assert.ok(listed.includes('/pro/901'));
  for (const hidden of ['/pro/902', '/pro/903', '/pro/904']) assert.ok(!listed.includes(hidden), hidden);
  assert.deepEqual(sitemaps.indexFiles(), ['/sitemap-core-1.xml', '/sitemap-places-1.xml', '/sitemap-pros-1.xml', '/sitemap-shops-1.xml']);
});

test('sitemap responses are edge cached, and a database failure is a retry, not a 404', () => {
  const run = (url) => { const out = {}; const res = { writeHead: (s, h) => { out.status = s; out.headers = h; }, end: (b) => { out.body = b; } }; out.handled = sitemaps.handle({}, res, url); return out; };
  const ok = run('/sitemap.xml'); assert.equal(ok.status, 200); assert.match(ok.headers['Cache-Control'], /s-maxage=86400/);
  assert.equal(run('/sitemap-shops-9.xml').status, 404); assert.equal(run('/discover').handled, false);
  const prepare = db.prepare; const error = console.error; console.error = () => {}; db.prepare = () => { throw Error('down'); }; seo.clearMemo();
  try { const down = run('/sitemap-pros-1.xml'); assert.equal(down.status, 503); assert.equal(down.headers['Cache-Control'], 'no-store'); } finally { db.prepare = prepare; console.error = error; }
});

test('robots.txt is valid, points at the sitemap and blocks previews entirely', () => {
  const live = sitemaps.robotsTxt({}); const lines = live.split('\n');
  assert.equal(lines[0], 'User-agent: *'); assert.ok(!live.includes('\\n'));
  for (const rule of ['Disallow: /dashboard/', 'Disallow: /admin', 'Disallow: /login', 'Disallow: /signup', 'Sitemap: https://gobookr.com/sitemap.xml']) assert.ok(lines.includes(rule), rule);
  assert.equal(sitemaps.robotsTxt({ VERCEL_ENV: 'preview' }), 'User-agent: *\nDisallow: /\n');
});

test('thin profile pages are kept out of the index until they gain a contact detail', () => {
  assert.equal(seo.shopIsIndexable({ claim_status: 'unclaimed', phone: '', website_url: null, booking_url: ' ' }), false);
  assert.equal(seo.shopIsIndexable({ claim_status: 'unclaimed', phone: '303' }), true);
  assert.equal(seo.shopIsIndexable({ claim_status: 'claimed' }), true);
  assert.equal(seo.proIsIndexable({ user_id: null, booking_url: '' }), false);
  assert.equal(seo.proIsIndexable({ user_id: 7 }), true);
});

test('one setting moves every public address, and bad values are ignored', () => {
  const { siteOrigin } = require('../lib/site-url');
  assert.equal(siteOrigin({}), 'https://gobookr.com');
  assert.equal(siteOrigin({ PUBLIC_SITE_ORIGIN: 'https://gettovara.com/' }), 'https://gettovara.com');
  for (const bad of ['http://gettovara.com', 'https://x.com/path', 'javascript:1', 'https://a b']) assert.equal(siteOrigin({ PUBLIC_SITE_ORIGIN: bad }), 'https://gobookr.com', bad);
});
