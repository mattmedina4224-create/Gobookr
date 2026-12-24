'use strict';
// Premium professional profiles against real Postgres (PGlite in CI): what customers see for sparse and complete
// profiles, that nothing is ever a placeholder, and that portfolio changes stay inside the owner's own photos.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { Worker, MessageChannel, receiveMessageOnPort } = require('node:worker_threads');

function database() {
  const worker = new Worker(path.join(__dirname, 'helpers/claim-postgres-worker.js'));
  const queries = [];
  function call(op, sql, args = []) {
    queries.push(sql);
    const signalBuffer = new SharedArrayBuffer(4);
    const { port1, port2 } = new MessageChannel();
    worker.postMessage({ op, sql, args, signalBuffer, responsePort: port2 }, [port2]);
    assert.notEqual(Atomics.wait(new Int32Array(signalBuffer), 0, 0, 30000), 'timed-out');
    const response = receiveMessageOnPort(port1).message; port1.close();
    if (response.error) throw Error(response.error);
    return response.value;
  }
  return { queries, exec: (sql) => call('exec', sql), prepare: (sql) => ({ get: (...a) => call('get', sql, a), all: (...a) => call('all', sql, a), run: (...a) => call('run', sql, a) }), close: async () => { call('close', ''); await worker.terminate(); } };
}
function load(db) {
  const dbPath = require.resolve('../db');
  for (const key of Object.keys(require.cache)) if (key.includes(`${path.sep}lib${path.sep}`)) delete require.cache[key];
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: db };
  return { page: require('../lib/profile-page'), portfolio: require('../lib/portfolio'), completion: require('../lib/profile-completion') };
}
const schema = `
CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT, role TEXT);
CREATE TABLE pro_profiles (id INTEGER PRIMARY KEY, user_id INTEGER, business_name TEXT, category TEXT, bio TEXT DEFAULT '', city TEXT, state TEXT,
 workplace_name TEXT DEFAULT '', street_address TEXT DEFAULT '', suite TEXT DEFAULT '', zip_code TEXT DEFAULT '', license_verified INTEGER DEFAULT 0, license_number TEXT, license_state TEXT,
 latitude DOUBLE PRECISION, longitude DOUBLE PRECISION, instagram_url TEXT DEFAULT '', tiktok_url TEXT DEFAULT '', facebook_url TEXT DEFAULT '', website_url TEXT DEFAULT '', booking_url TEXT DEFAULT '',
 onboarding_completed INTEGER DEFAULT 0, price_min INTEGER DEFAULT 0, price_max INTEGER DEFAULT 0, years_experience INTEGER DEFAULT 0, claim_status TEXT DEFAULT 'unclaimed',
 source_name TEXT DEFAULT 'Booksy', source_url TEXT DEFAULT 'https://booksy.com/x', profile_photo_url TEXT DEFAULT '', professional_handle TEXT DEFAULT ''); ALTER TABLE pro_profiles ADD COLUMN IF NOT EXISTS claimed_at TIMESTAMPTZ, ADD COLUMN IF NOT EXISTS source_url TEXT, ADD COLUMN IF NOT EXISTS city TEXT, ADD COLUMN IF NOT EXISTS state TEXT;
CREATE TABLE pro_categories (pro_id INTEGER, category TEXT);
CREATE TABLE subscriptions (pro_id INTEGER, status TEXT, trial_ends_at TIMESTAMPTZ, past_due_since TIMESTAMPTZ);
CREATE TABLE services (id INTEGER, pro_id INTEGER, name TEXT, price INTEGER, duration_minutes INTEGER);
CREATE TABLE portfolio_items (id INTEGER PRIMARY KEY, pro_id INTEGER, caption TEXT DEFAULT '', image_url TEXT, accent TEXT DEFAULT 'violet', sort_order INTEGER, is_featured BOOLEAN NOT NULL DEFAULT FALSE);
CREATE UNIQUE INDEX one_featured ON portfolio_items (pro_id) WHERE is_featured;
CREATE TABLE reviews (id INTEGER, pro_id INTEGER, customer_id INTEGER, rating INTEGER, comment TEXT, created_at TIMESTAMPTZ DEFAULT now());
CREATE TABLE marketing_campaigns (id INTEGER, pro_id INTEGER, status TEXT, campaign_type TEXT, created_at TIMESTAMPTZ DEFAULT now(), available_slots JSONB);
CREATE TABLE pro_updates (id INTEGER, pro_id INTEGER, message TEXT, portfolio_item_id INTEGER, status TEXT, created_at TIMESTAMPTZ DEFAULT now());
CREATE TABLE shops (id INTEGER PRIMARY KEY, name TEXT, city TEXT, state TEXT, operational_status TEXT DEFAULT 'verified');
INSERT INTO users VALUES (1, 'Maya Thompson', 'customer'), (10, 'Avery Lane', 'pro');
INSERT INTO pro_profiles (id, business_name, category, city, state, workplace_name, street_address, zip_code, booking_url) VALUES
 (1, 'Sparse Barber', 'barber', 'Denver', 'CO', 'Corner Cuts', '12 Main St', '80205', 'https://booksy.com/en-us/123_sparse'),
 (2, 'Neighbour Barber', 'barber', 'Denver', 'CO', 'Corner Cuts', '', '80205', ''),
 (4, 'Directory Link Barber', 'barber', 'Denver', 'CO', '', '', '', 'https://booksy.com/en-us/s/barber/134761_denver');
INSERT INTO pro_profiles (id, user_id, business_name, category, bio, city, state, workplace_name, street_address, zip_code, booking_url, onboarding_completed, years_experience, claim_status, profile_photo_url, license_verified, source_name, source_url)
 VALUES (3, 10, 'Avery Lane', 'colorist', 'Lived-in blonde specialist. <script>alert(1)</script>', 'Denver', 'CO', 'Color Studio', '201 Columbine St', '80206', 'https://vagaro.com/avery', 1, 9, 'claimed', 'https://cdn.example.com/avery.jpg', 1, '', '');
INSERT INTO pro_categories VALUES (1, 'barber'), (2, 'barber'), (3, 'colorist'), (4, 'barber');
INSERT INTO subscriptions VALUES (3, 'active', now() + interval '30 days', NULL);
INSERT INTO shops VALUES (7, 'Corner Cuts', 'Denver', 'CO', 'verified');
INSERT INTO services VALUES (1, 3, 'Balayage', 240, 180), (2, 3, 'Gloss', 85, 60);
INSERT INTO portfolio_items (id, pro_id, caption, image_url) VALUES (11, 3, 'First', 'https://cdn.example.com/1.jpg'), (12, 3, '', 'https://cdn.example.com/2.jpg'), (13, 3, 'Third', 'https://cdn.example.com/3.jpg'),
 (14, 3, 'Unsafe', 'javascript:alert(1)'), (21, 2, '', 'https://cdn.example.com/other.jpg');
INSERT INTO reviews (id, pro_id, customer_id, rating, comment) VALUES (1, 3, 1, 5, 'Lovely <b>colour</b>');
`;
const ctx = (extra = {}) => ({ query: {}, req: { headers: { host: 'gettovara.com' } }, currentUser: null, session: null, ...extra });

test('a sparse imported profile looks finished: no placeholders, claim invitation, honest booking', async () => {
  const db = database();
  try {
    db.exec(schema);
    const { page } = load(db);
    const body = page.render(ctx(), page.loadPro(1), { isOwn: false }).body;
    assert.match(body, /<h1>Sparse Barber<\/h1>/);
    for (const section of ['pp-work-h', 'pp-services-h', 'pp-reviews-h', 'pp-about-h', 'pp-lightbox']) assert.doesNotMatch(body, new RegExp(section), section);
    assert.doesNotMatch(body, /coming soon|No reviews yet|initials/i);
    assert.match(body, /Is this your profile\?/);
    assert.match(body, /\$20\/month after a 30-day free trial/);
    assert.match(body, /href="\/book\/1"/);
    assert.match(body, /class="pp-sticky"/);
    assert.match(body, /Get directions/);
    assert.match(body, /href="\/shop\/7">Corner Cuts/, 'workplace links to the listed business');
    assert.match(body, /Neighbour Barber/, 'colleague at the same workplace is suggested');
    assert.doesNotMatch(body, /Directory Link Barber[\s\S]*href="\/book\/4/);
    // A marketplace search page is never offered as "Book".
    const directory = page.render(ctx(), page.loadPro(4), { isOwn: false }).body;
    assert.doesNotMatch(directory, /Book appointment/);
    assert.doesNotMatch(directory, /class="pp-sticky"/);
  } finally { await db.close(); }
});

test('a complete profile shows every section with escaped content, safe images and the chosen cover', async () => {
  const db = database();
  try {
    db.exec(schema);
    const { page, portfolio } = load(db);
    portfolio._reset();
    assert.equal(portfolio.setFeatured(3, 13).ok, true);
    assert.deepEqual(portfolio.setOrder(3, [13, 11, 12]).order, [13, 11, 12, 14]);
    const body = page.render(ctx({ query: { source: 'ig<story>' } }), page.loadPro(3), { isOwn: false }).body;
    assert.match(body, /Claimed by owner/);
    assert.match(body, /License verified/);
    assert.match(body, /class="pp-cover"><img src="https:\/\/cdn\.example\.com\/3\.jpg"/);
    assert.match(body, /pp-gallery pp-gallery-3/);
    assert.doesNotMatch(body, /javascript:alert/);
    assert.match(body, /3 hrs/);
    assert.match(body, /\$240/);
    assert.match(body, /Maya T\./, 'reviewer shown as first name and initial');
    assert.match(body, /Lovely &lt;b&gt;colour&lt;\/b&gt;/);
    assert.match(body, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
    assert.match(body, /href="\/book\/3\?source=igstory"/);
    assert.match(body, /data-share-url="https:\/\/gobookr\.com\/pro\/3-avery-lane"/);
    assert.match(body, /You’ll book on Vagaro\./);
    assert.doesNotMatch(body, /Is this your profile\?/);
    const gallery = JSON.parse(body.match(/<script type="application\/json" id="pp-gallery-data">([\s\S]*?)<\/script>/)[1]);
    assert.deepEqual(gallery.map((g) => g.src), ['https://cdn.example.com/3.jpg', 'https://cdn.example.com/1.jpg', 'https://cdn.example.com/2.jpg']);
  } finally { await db.close(); }
});

test('portfolio order and cover changes never touch another professional\'s photos', async () => {
  const db = database();
  try {
    db.exec(schema);
    const { portfolio } = load(db);
    portfolio._reset();
    assert.equal(portfolio.setFeatured(3, 21).ok, false, 'cannot feature someone else\'s photo');
    assert.deepEqual(portfolio.setOrder(3, [21, 12]).order.slice(0, 1), [12], 'foreign ids are ignored');
    assert.equal(db.prepare('SELECT sort_order FROM portfolio_items WHERE id = 21').get().sort_order, null);
    portfolio.setFeatured(3, 11); portfolio.setFeatured(3, 12);
    assert.deepEqual(db.prepare('SELECT id FROM portfolio_items WHERE is_featured ORDER BY id').all().map((r) => r.id), [12], 'one cover per professional');
    const moved = portfolio.move(3, 12, 'down');
    assert.equal(moved.ok, true);
    assert.equal(moved.order.indexOf(12), 1);
  } finally { await db.close(); }
});

test('profile strength rewards the things that drive bookings, and the owner sees next steps', async () => {
  const db = database();
  try {
    db.exec(schema);
    const { page, completion } = load(db);
    assert.equal(completion.completion({}, {}).percent, 0);
    const c = completion.completion({ booking_url: 'https://vagaro.com/a', profile_photo_url: 'x', bio: 'x'.repeat(150), workplace_name: 'S', city: 'Denver', street_address: '1 Main', years_experience: 3, professional_handle: 'a' }, { photos: 1, services: 2, pricedServices: 2, featured: false });
    assert.ok(c.percent > 60 && c.percent < 100, String(c.percent));
    assert.deepEqual(c.next.map((s) => s.key), ['portfolio', 'featured']);
    assert.equal(c.next[0].detail, '1 of 3 added');
    const owner = page.render(ctx({ currentUser: { id: 10, role: 'pro' } }), page.loadPro(3), { isOwn: true }).body;
    assert.match(owner, /This is your public profile/);
    assert.match(owner, /Profile \d+% complete/);
    assert.match(owner, /href="\/dashboard\/pro\/profile">Edit profile/);
    assert.doesNotMatch(owner, /Report this listing|class="pp-sticky"/);
  } finally { await db.close(); }
});

test('portfolio ordering degrades safely before the migration is applied', async () => {
  const db = database();
  try {
    db.exec(schema.replace(', sort_order INTEGER, is_featured BOOLEAN NOT NULL DEFAULT FALSE', '').replace('CREATE UNIQUE INDEX one_featured ON portfolio_items (pro_id) WHERE is_featured;', ''));
    const { portfolio } = load(db);
    portfolio._reset();
    assert.equal(portfolio.orderingSupported(), false);
    assert.deepEqual(portfolio.load(3).map((p) => p.id), [14, 13, 12, 11], 'newest first, as before');
    assert.equal(portfolio.setOrder(3, [11]).ok, false);
    assert.equal(portfolio.setFeatured(3, 11).ok, false);
  } finally { await db.close(); }
});
