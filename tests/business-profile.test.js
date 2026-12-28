'use strict';
// Business profiles: validation, owner permissions, editing, uploads, services, gallery, free team invitations,
// public rendering (unclaimed / unpublished / published / preview), mobile markup and search SQL.
// Database tests run on PGlite (CI) or on a real Postgres when TEST_PG_URL is set.
process.env.APP_URL = 'https://gobookr.test'; // invitation links are built from configuration, never the Host header
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { Worker, MessageChannel, receiveMessageOnPort } = require('node:worker_threads');

function database() {
  const worker = process.env.TEST_PG_URL
    ? new Worker(path.join(__dirname, 'helpers/pg-url-worker.js'), { workerData: { url: process.env.TEST_PG_URL } })
    : new Worker(path.join(__dirname, 'helpers/claim-postgres-worker.js'));
  function call(op, sql, args = []) {
    const signalBuffer = new SharedArrayBuffer(4), { port1, port2 } = new MessageChannel();
    worker.postMessage({ op, sql, args, signalBuffer, responsePort: port2 }, [port2]);
    if (Atomics.wait(new Int32Array(signalBuffer), 0, 0, 30000) === 'timed-out') throw new Error('database timeout');
    const msg = receiveMessageOnPort(port1).message; port1.close();
    if (msg.error) { const err = new Error(msg.error); if (msg.code) err.code = msg.code; throw err; }
    return msg.value;
  }
  return { exec: (sql) => call('exec', sql), prepare: (sql) => ({ get: (...a) => call('get', sql, a), all: (...a) => call('all', sql, a), run: (...a) => call('run', sql, a) }), close: async () => { call('close', ''); await worker.terminate(); } };
}
const storage = [];
const plain = (x) => JSON.parse(JSON.stringify(x)); // values from vm-loaded modules live in another realm
function load(file, deps = {}, env = {}) {
  const filename = path.join(__dirname, '..', file), module = { exports: {} }, local = createRequire(filename);
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
    module, exports: module.exports, Buffer, URL, URLSearchParams, AbortSignal, console, Date, JSON, Math,
    process: { env: { SUPABASE_URL: 'https://storage.example.test', SUPABASE_SERVICE_ROLE_KEY: 'svc', ...env } },
    fetch: async (url, opts) => { storage.push({ url, method: opts.method, type: opts.headers['content-type'] }); return { ok: true, status: 200, json: async () => ({}) }; },
    require: (n) => (Object.hasOwn(deps, n) ? deps[n] : local(n)),
  });
  return module.exports;
}

const ROLES = "DO $$ BEGIN CREATE ROLE anon; EXCEPTION WHEN duplicate_object THEN NULL; END $$; DO $$ BEGIN CREATE ROLE authenticated; EXCEPTION WHEN duplicate_object THEN NULL; END $$;";
const SCHEMA = `${ROLES}
CREATE TABLE users (id BIGINT PRIMARY KEY, email TEXT, role TEXT, name TEXT);
CREATE TABLE shops (id BIGINT PRIMARY KEY, owner_user_id BIGINT, name TEXT, description TEXT DEFAULT '', city TEXT, state TEXT, street_address TEXT DEFAULT '', suite TEXT DEFAULT '',
  zip_code TEXT DEFAULT '', phone TEXT DEFAULT '', website_url TEXT DEFAULT '', booking_url TEXT DEFAULT '', logo_url TEXT DEFAULT '', cover_url TEXT DEFAULT '', claim_status TEXT,
  source_name TEXT, source_checked_at TIMESTAMPTZ, latitude DOUBLE PRECISION, longitude DOUBLE PRECISION, operational_status TEXT DEFAULT 'verified', updated_at TIMESTAMPTZ);
CREATE TABLE shop_categories (shop_id BIGINT, category TEXT, source TEXT, PRIMARY KEY (shop_id, category));
CREATE TABLE pro_profiles (id BIGINT PRIMARY KEY, user_id BIGINT, business_name TEXT, professional_handle TEXT, category TEXT, profile_photo_url TEXT, booking_url TEXT,
  license_verified INTEGER DEFAULT 0, initials TEXT, city TEXT, state TEXT, workplace_name TEXT, street_address TEXT, claim_status TEXT); ALTER TABLE pro_profiles ADD COLUMN IF NOT EXISTS claimed_at TIMESTAMPTZ, ADD COLUMN IF NOT EXISTS source_url TEXT, ADD COLUMN IF NOT EXISTS city TEXT, ADD COLUMN IF NOT EXISTS state TEXT;
CREATE TABLE subscriptions (pro_id BIGINT PRIMARY KEY, status TEXT);
INSERT INTO users VALUES (1, 'owner@example.com', 'customer', 'Owner'), (2, 'pro@example.com', 'pro', 'Pro'), (3, 'other@example.com', 'customer', 'Other'),
  (4, 'second@example.com', 'pro', 'Second'), (5, 'owner2@example.com', 'customer', 'Owner Two');
INSERT INTO shops (id, owner_user_id, name, city, state, street_address, zip_code, claim_status, latitude, longitude) VALUES
  (10, 1, 'Fixture Barbers', 'Denver', 'CO', '1 Main St', '80209', 'claimed', 39.7, -104.9),
  (20, 5, 'Other Salon', 'Austin', 'TX', '', '78701', 'claimed', NULL, NULL),
  (30, NULL, 'Listed Nails', 'Denver', 'CO', '', '80202', 'unclaimed', NULL, NULL),
  (40, 3, 'Pending Claim Spa', 'Denver', 'CO', '', '', 'pending', NULL, NULL);
INSERT INTO shop_categories VALUES (10, 'barber', 'registered_name'), (30, 'nail_technician', 'registered_name');
INSERT INTO pro_profiles (id, user_id, business_name, category, initials, city, state, workplace_name, claim_status, booking_url, license_verified) VALUES
  (12, 2, 'First Pro', 'barber', 'FP', 'Denver', 'CO', '', 'claimed', 'https://book.example/first', 1),
  (13, 4, 'Second Pro', 'stylist', 'SP', 'Denver', 'CO', '', 'claimed', '', 0),
  (14, NULL, 'Listing Tech', 'nail_technician', 'LT', 'Denver', 'CO', 'Listed Nails', 'unclaimed', '', 0);
INSERT INTO subscriptions VALUES (12, 'trialing'), (13, 'active');`;

// One database for the whole file (PGlite instances are heavy); each test resets the schema.
let shared = null;
test.after(async () => { if (shared) await shared.close(); });
function harness() {
  if (!shared) shared = database();
  const db = { ...shared, close: async () => {} };
  db.exec('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  db.exec(SCHEMA);
  const migration = fs.readFileSync(path.join(__dirname, '../db/migrations/20261120_business_profiles.sql'), 'utf8');
  db.exec(migration); db.exec(migration); // forward-safe: applying twice is a no-op
  const team = fs.readFileSync(path.join(__dirname, '../db/migrations/20261206_my_business_team.sql'), 'utf8');
  db.exec(team); db.exec(team);
  const premium = fs.readFileSync(path.join(__dirname, '../db/migrations/20261221_business_pages.sql'), 'utf8');
  db.exec(premium); db.exec(premium); // forward-safe: applying twice is a no-op
  db.exec('CREATE TABLE IF NOT EXISTS reviews (id BIGSERIAL PRIMARY KEY, pro_id BIGINT, customer_id BIGINT, rating INTEGER, comment TEXT, created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP);');
  const util = require('../lib/util');
  const P = load('lib/shop-profile.js', { '../db': db });
  const PV = load('lib/shop-profile-view.js', { './shop-profile': P });
  const rec = fs.readFileSync(path.join(__dirname, '../db/migrations/20261207_recruiting.sql'), 'utf8');
  db.exec(rec); db.exec(rec);
  db.exec("ALTER TABLE pro_profiles ADD COLUMN IF NOT EXISTS bio TEXT DEFAULT ''; ALTER TABLE pro_profiles ADD COLUMN IF NOT EXISTS years_experience INTEGER DEFAULT 0; CREATE TABLE IF NOT EXISTS pro_categories (pro_id BIGINT, category TEXT);");
  const R = load('lib/recruiting.js', { '../db': db });
  const RV = load('lib/recruiting-view.js', { './recruiting': R });
  const DV = load('lib/shop-dashboard-view.js', { './shop-profile': P, './recruiting-view': RV });
  const layout = { layout: (x) => `<title>${x.title}</title><meta robots="${x.robots || ''}">${x.flash?.message ? `<flash>${x.flash.message}</flash>` : ''}${x.structuredData ? `<ld>${JSON.stringify(x.structuredData)}</ld>` : ''}${x.body}` };
  const http = { send: (res, html, status = 200) => { res.status = status; res.body = html; }, redirect: (res, loc) => { res.status = 302; res.location = loc; }, flashFromQuery: () => null };
  const routes = {}, router = { get: (p, f) => (routes['GET ' + p] = f), post: (p, f) => (routes['POST ' + p] = f) };
  const ai = fs.readFileSync(path.join(__dirname, '../db/migrations/20261208_business_ai_assistant.sql'), 'utf8');
  db.exec(ai); db.exec(ai);
  const aiEnv = { AI_PROVIDER: 'demo', VERCEL_ENV: 'preview', APP_URL: 'https://gobookr.test' };
  const AIM = load('lib/ai/anthropic.js', {}, aiEnv);
  const AIB = load('lib/business-ai.js', { '../db': db, './ai/anthropic': AIM }, aiEnv);
  load('routes/shop-profile-routes.js', { '../db': db, '../lib/layout': layout, '../lib/http': http, '../lib/util': util, '../lib/shop-profile': P, '../lib/shop-dashboard-view': DV, '../lib/recruiting': R, '../lib/business-ai': AIB, '../lib/business-analytics': load('lib/business-analytics.js', { '../db': db }) })(router);
  load('routes/recruiting.js', { '../db': db, '../lib/layout': layout, '../lib/http': http, '../lib/recruiting': R, '../lib/recruiting-view': RV })(router);
  load('routes/shops.js', { '../db': db, '../lib/layout': layout, '../lib/http': http, '../lib/util': util, '../lib/shop-profile': P, '../lib/shop-profile-view': PV })(router);
  function find(method, url) {
    for (const key of Object.keys(routes)) {
      const [m, pattern] = key.split(' ');
      if (m !== method) continue;
      const names = []; const re = new RegExp('^' + pattern.split('/').map((s) => (s.startsWith(':') ? (names.push(s.slice(1)), '([^/]+)') : s)).join('/') + '$');
      const hit = re.exec(url); if (hit) return { fn: routes[key], params: Object.fromEntries(names.map((n, i) => [n, hit[i + 1]])) };
    }
    throw new Error('no route ' + method + ' ' + url);
  }
  async function request(method, url, userId, body = {}, headers = {}) {
    const [p, qs] = url.split('?');
    const { fn, params } = find(method, p);
    const user = userId ? db.prepare('SELECT * FROM users WHERE id = ?').get(userId) : null;
    const res = { writeHead(status, h) { this.status = status; this.headers = h; }, end(b) { this.body = b; } };
    await fn({ req: { url, headers: { host: 'gobookr.test', ...headers } }, res, params, query: Object.fromEntries(new URLSearchParams(qs || '')), body, currentUser: user, session: { csrf_token: 't' } });
    return res;
  }
  return { db, P, PV, R, AIB, request };
}

// ---- pure validation ---------------------------------------------------------------------------------------------
test('owner input validation: hours, prices, links, emails, images', () => {
  const { P } = { P: load('lib/shop-profile.js', { '../db': {} }) };
  assert.deepEqual(plain(P.parseHours({ hours_mon_open: '09:00', hours_mon_close: '17:30', hours_sun_closed: '1' })), { mon: { open: '09:00', close: '17:30' }, sun: { closed: true } });
  assert.throws(() => P.parseHours({ hours_tue_open: '18:00', hours_tue_close: '09:00' }), /closing time must be after/);
  assert.equal(P.parsePrice(''), null, 'blank price is "not listed", never zero');
  assert.equal(P.parsePrice('$1,250.5'), 125050);
  assert.throws(() => P.parsePrice('12.345'));
  assert.equal(P.formatPrice({ price_cents: 6000, price_type: 'from' }), 'From $60');
  assert.equal(P.formatPrice({ price_cents: null }), '');
  assert.equal(P.safeUrl('javascript:alert(1)'), null);
  assert.equal(P.safeUrl('https://user:pw@evil.example/'), null);
  assert.equal(P.safeUrl('studio.example'), 'https://studio.example/');
  assert.equal(P.socialUrl('instagram', '@northline'), 'https://www.instagram.com/northline/');
  assert.equal(P.socialUrl('instagram', 'https://evil.example/northline'), null);
  assert.deepEqual(plain(P.parseEmails('a@x.com, A@x.com\nbad b@y.org').valid), ['a@x.com', 'b@y.org']);
  assert.throws(() => P.decodeImage(Buffer.from('<svg onload=alert(1)>'.repeat(20)).toString('base64')), /JPG, PNG or WebP/);
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(200)]);
  assert.equal(P.decodeImage(png.toString('base64')).contentType, 'image/png');
  assert.throws(() => P.decodeImage(Buffer.concat([png, Buffer.alloc(3.2 * 1024 * 1024)]).toString('base64')));
});

// ---- database-backed flows ----------------------------------------------------------------------------------------
test('only the owner of a claimed shop can open or change its dashboard', async () => {
  const h = harness();
  try {
    assert.equal((await h.request('GET', '/dashboard/shop', null)).status, 302, 'signed out → sign in');
    assert.equal((await h.request('GET', '/dashboard/shop', 3)).status, 403, 'pending claimant has no dashboard');
    assert.equal((await h.request('GET', '/dashboard/shop?shop=10', 5)).status, 403, 'another owner is refused, not redirected to their own shop');
    const ok = await h.request('GET', '/dashboard/shop?shop=10', 1);
    assert.equal(ok.status, 200); assert.match(ok.body, /Profile strength/); assert.match(ok.body, /no subscription for businesses/);
    assert.equal((await h.request('POST', '/dashboard/shop/profile', 5, { shop: '10', section: 'about', description: 'hijack' })).status, 403);
    assert.equal((await h.request('POST', '/dashboard/shop/services', 3, { shop: '40', name: 'Facial' })).status, 403);
    const media = await h.request('POST', '/dashboard/shop/media', 5, { shop: '10', purpose: 'logo', image_data: 'x' });
    assert.equal(media.status, 403); assert.match(media.body, /do not manage/);
    assert.equal(h.db.prepare("SELECT description FROM shops WHERE id = 10").get().description, '');
    assert.equal(h.db.prepare('SELECT count(*)::int AS n FROM shop_services').get().n, 0);
  } finally { await h.db.close(); }
});

test('My Business: owners with several businesses switch only between their own', async () => {
  const h = harness();
  try {
    h.db.exec("INSERT INTO shops (id, owner_user_id, name, city, state, street_address, zip_code, claim_status) VALUES (11, 1, 'Fixture Studio Two', 'Littleton', 'CO', '2 Main St', '80120', 'claimed')");
    const first = await h.request('GET', '/dashboard/shop?shop=10', 1);
    assert.equal(first.status, 200);
    assert.match(first.body, /Your businesses \(2\)/);
    assert.match(first.body, /href="\/dashboard\/shop\?shop=11"/);
    assert.doesNotMatch(first.body, /Other Salon|shop=20/, 'another owner’s business is never listed');
    const second = await h.request('GET', '/dashboard/shop?shop=11&tab=team', 1);
    assert.equal(second.status, 200); assert.match(second.body, /<h1>My Team<\/h1>/); assert.match(second.body, /name="shop" value="11"/);
    assert.equal((await h.request('GET', '/dashboard/shop?shop=20', 1)).status, 403, 'switching to someone else’s business is refused');
    assert.equal((await h.request('GET', '/dashboard/shop?shop=11', 5)).status, 403);
    assert.equal((await h.request('GET', '/dashboard/shop', 2)).status, 403, 'team members (staff) have no business console');
    for (const tab of ['listing', 'profile', 'team', 'services', 'photos', 'reviews', 'analytics', 'ai', 'settings', 'account']) {
      const res = await h.request('GET', `/dashboard/shop?shop=11&tab=${tab}`, 1);
      assert.equal(res.status, 200, tab); assert.doesNotMatch(res.body, /undefined|NaN|\[object Object\]/, tab);
    }
    assert.equal((await h.request('POST', '/dashboard/shop/profile', 1, { shop: '20', section: 'about', description: 'hijack' })).status, 403);
  } finally { await h.db.close(); }
});

test('My Team: invite existing professionals without exposing their email; titles and order; owner-only', async () => {
  const h = harness();
  try {
    h.db.exec("INSERT INTO pro_profiles (id, user_id, business_name, category, initials, city, state, workplace_name, claim_status) VALUES (15, NULL, 'Walk-in Barber', 'barber', 'WB', 'Denver', 'CO', 'Fixture Barbers', 'unclaimed')");
    const found = await h.request('GET', '/dashboard/shop/team/find?shop=10&q=Second', 1);
    assert.equal(found.status, 200);
    assert.match(found.body, /Second Pro/);
    assert.doesNotMatch(found.body, /second@example\.com/, 'search never shows a private email');
    const invited = await h.request('POST', '/dashboard/shop/team/invite-pro', 1, { shop: '10', pro_id: '13' });
    assert.equal(invited.status, 200);
    assert.match(invited.body, /Invitation sent to Second Pro/);
    assert.doesNotMatch(invited.body, /second@example\.com/);
    const row = h.db.prepare("SELECT email, invited_pro_id, status, pro_id FROM shop_team_members WHERE shop_id = 10 AND invited_pro_id = 13").get();
    assert.equal(row.status, 'pending'); assert.equal(row.pro_id, null, 'nobody is attached until they accept'); assert.equal(row.email, 'second@example.com');
    const team = await h.request('GET', '/dashboard/shop?shop=10&tab=team', 1);
    assert.match(team.body, /Second Pro/); assert.doesNotMatch(team.body, /second@example\.com/);
    assert.match(team.body, /Walk-in Barber/); assert.match(team.body, /Not claimed yet/);
    const noAccount = await h.request('POST', '/dashboard/shop/team/invite-pro', 1, { shop: '10', pro_id: '15' });
    assert.match(decodeURIComponent(noAccount.location || ''), /doesn’t have a Tovara account/);
    // Another owner can't touch this roster.
    h.db.exec("UPDATE shop_team_members SET status = 'accepted', pro_id = 13, accepted_at = CURRENT_TIMESTAMP WHERE shop_id = 10 AND invited_pro_id = 13");
    const member = h.db.prepare('SELECT id FROM shop_team_members WHERE shop_id = 10 AND pro_id = 13').get();
    assert.equal((await h.request('POST', `/dashboard/shop/members/${member.id}/title`, 5, { shop: '10', title: 'Hijacked' })).status, 403);
    await h.request('POST', `/dashboard/shop/members/${member.id}/title`, 5, { shop: '20', title: 'Hijacked' });
    assert.equal(h.db.prepare('SELECT title FROM shop_team_members WHERE id = ?').get(member.id).title, '', 'a title can only be set by the business that owns the membership');
    await h.request('POST', `/dashboard/shop/members/${member.id}/title`, 1, { shop: '10', title: '  Senior stylist <b>' });
    assert.equal(h.db.prepare('SELECT title FROM shop_team_members WHERE id = ?').get(member.id).title.includes('Senior stylist'), true);
    h.db.exec("UPDATE shops SET profile_published_at = CURRENT_TIMESTAMP WHERE id = 10");
    const page = await h.request('GET', '/shop/10', null);
    assert.match(page.body, /Senior stylist/); assert.doesNotMatch(page.body, /<b>/);
    assert.equal((await h.request('POST', `/dashboard/shop/members/${member.id}/move`, 1, { shop: '10', dir: 'up' })).status, 302);
    assert.equal(h.db.prepare('SELECT business_name FROM pro_profiles WHERE id = 13').get().business_name, 'Second Pro', 'the professional’s own profile is untouched');
  } finally { await h.db.close(); }
});

test('Recruiting: owners post and manage only their own openings; applicants and owners only see their own threads', async () => {
  const h = harness();
  try {
    const job = { shop: '10', title: 'Barber, full-time', specialties: ['barber'], employment_type: 'commission', compensation: '60% commission', schedule: 'Tue–Sat', qualifications: 'Colorado barber license', description: 'Busy shop' };
    const created = await h.request('POST', '/dashboard/shop/jobs', 1, job);
    assert.equal(created.status, 302); assert.match(decodeURIComponent(created.location), /Opening posted/);
    const post = h.db.prepare('SELECT id, shop_id, status FROM shop_job_posts').get();
    assert.equal(Number(post.shop_id), 10); assert.equal(post.status, 'open');
    assert.equal((await h.request('POST', '/dashboard/shop/jobs', 5, { ...job })).status, 403, 'a shop id the account does not own is refused');
    assert.match(decodeURIComponent((await h.request('POST', `/dashboard/shop/jobs/${post.id}/status`, 5, { shop: '20', status: 'closed' })).location), /Opening not found/, 'another owner can’t close it through their own business');
    assert.equal(h.db.prepare('SELECT status FROM shop_job_posts WHERE id = ?').get(post.id).status, 'open');
    assert.match((await h.request('POST', '/dashboard/shop/jobs', 1, { ...job, specialties: [] })).location, /error=/);

    // Public board and applying (pro 12 / user 2). A customer can't apply.
    assert.match((await h.request('GET', '/jobs', null)).body, /Barber, full-time/);
    assert.equal((await h.request('POST', `/jobs/${post.id}/apply`, 3, { cover_note: 'hi' })).status, 403);
    const applied = await h.request('POST', `/jobs/${post.id}/apply`, 2, { cover_note: 'Ten years of fades' });
    assert.equal(applied.status, 302); assert.match(applied.location, /\/dashboard\/pro\/applications\/\d+/);
    const app = h.db.prepare('SELECT id, shop_id, status, resume_snapshot FROM job_applications').get();
    assert.equal(app.status, 'new'); assert.equal(Number(app.shop_id), 10);
    assert.equal(JSON.parse(JSON.stringify(app.resume_snapshot)).name, 'First Pro', 'resume snapshot comes from the profile');
    assert.match(decodeURIComponent((await h.request('POST', `/jobs/${post.id}/apply`, 2, {})).location), /already applied/);

    // Owner view: applicant listed, private email never shown; another owner can't open the application.
    const list = await h.request('GET', '/dashboard/shop?shop=10&tab=recruiting', 1);
    assert.match(list.body, /First Pro/); assert.doesNotMatch(list.body, /pro@example\.com/);
    assert.match(list.body, /never ranks, scores or rejects/);
    const detail = await h.request('GET', `/dashboard/shop?shop=10&tab=recruiting&app=${app.id}`, 1);
    assert.match(detail.body, /Ten years of fades/);
    const snoop = await h.request('GET', `/dashboard/shop?shop=20&tab=recruiting&app=${app.id}`, 5);
    assert.doesNotMatch(snoop.body, /Ten years of fades|First Pro/);
    assert.equal((await h.request('GET', `/dashboard/shop?shop=10&tab=recruiting&app=${app.id}`, 5)).status, 403);

    // Messages and status: only the two parties.
    await h.request('POST', `/dashboard/shop/applications/${app.id}/messages`, 1, { shop: '10', body: 'Can you come in Tuesday?' });
    await h.request('POST', `/dashboard/shop/applications/${app.id}/status`, 1, { shop: '10', status: 'interviewing' });
    assert.equal(h.db.prepare('SELECT status FROM job_applications WHERE id = ?').get(app.id).status, 'interviewing');
    assert.match(decodeURIComponent((await h.request('POST', `/dashboard/shop/applications/${app.id}/messages`, 5, { shop: '20', body: 'hijack' })).location), /Application not found/);
    const mine = await h.request('GET', `/dashboard/pro/applications/${app.id}`, 2);
    assert.match(mine.body, /Can you come in Tuesday/); assert.match(mine.body, /Interviewing/);
    assert.equal((await h.request('GET', `/dashboard/pro/applications/${app.id}`, 4)).status, 404, 'another professional can’t read the thread');
    assert.equal((await h.request('POST', `/dashboard/pro/applications/${app.id}/messages`, 4, { body: 'hijack' })).status, 404);
    await h.request('POST', `/dashboard/pro/applications/${app.id}/messages`, 2, { body: 'Tuesday works' });
    assert.equal(h.db.prepare("SELECT COUNT(*)::int AS n FROM application_messages WHERE application_id = ? AND body = 'hijack'").get(app.id).n, 0);
    assert.equal(h.db.prepare('SELECT COUNT(*)::int AS n FROM application_messages WHERE application_id = ?').get(app.id).n, 2);
    await h.request('POST', `/dashboard/pro/applications/${app.id}/withdraw`, 2, {});
    assert.match(decodeURIComponent((await h.request('POST', `/dashboard/pro/applications/${app.id}/messages`, 2, { body: 'again' })).location), /withdrew/);

    // Resume: saved additions, share link on/off.
    await h.request('POST', '/dashboard/pro/resume', 2, { headline: 'Fade specialist', exp_role_0: 'Barber', exp_place_0: 'Old Shop', certifications: 'Straight razor course' });
    const share = await h.request('POST', '/dashboard/pro/resume/share', 2, { on: '1' });
    const token = (share.body.match(/\/resume\/([A-Za-z0-9_-]{20,64})/) || [])[1];
    assert.ok(token, 'share link shown once');
    const shared = await h.request('GET', `/resume/${token}`, null);
    assert.match(shared.body, /Fade specialist/); assert.match(shared.body, /Self-reported/); assert.doesNotMatch(shared.body, /pro@example\.com/);
    await h.request('POST', '/dashboard/pro/resume/share', 2, { on: '0' });
    assert.equal((await h.request('GET', `/resume/${token}`, null)).status, 404, 'turning sharing off kills the link');
  } finally { await h.db.close(); }
});

test('Business analytics: only this business’s events, team visits only when they started on its page', async () => {
  const h = harness();
  try {
    h.db.exec(`CREATE TABLE IF NOT EXISTS shop_events (id BIGSERIAL PRIMARY KEY, shop_id BIGINT, event_type TEXT, created_at TIMESTAMPTZ DEFAULT now());
      CREATE TABLE IF NOT EXISTS pro_events (id BIGSERIAL PRIMARY KEY, pro_id BIGINT, event_type TEXT, actor_user_id BIGINT, source TEXT, created_at TIMESTAMPTZ DEFAULT now());
      INSERT INTO shop_team_members (shop_id, pro_id, email, status, accepted_at) VALUES (10, 12, 'pro@example.com', 'accepted', now());
      INSERT INTO shop_events (shop_id, event_type, created_at) VALUES (10, 'profile_view', now() - interval '1 day'), (10, 'profile_view', now() - interval '2 days'), (10, 'booking_click', now() - interval '1 day'),
        (10, 'profile_view', now() - interval '20 days'), (10, 'profile_view', now() - interval '40 days'), (20, 'profile_view', now() - interval '1 day'), (20, 'booking_click', now());
      INSERT INTO pro_events (pro_id, event_type, source, created_at) VALUES (12, 'profile_view', 'shop-10', now() - interval '1 day'), (12, 'booking_click', 'shop-10', now() - interval '1 day'),
        (12, 'profile_view', 'marketplace', now()), (12, 'profile_view', 'shop-20', now()), (13, 'profile_view', 'shop-10', now());`);
    const A = load('lib/business-analytics.js', { '../db': h.db });
    const r7 = plain(A.report(10, [12], 7));
    assert.equal(r7.ok, true);
    assert.deepEqual([r7.totals.views, r7.totals.clicks, r7.totals.teamViews, r7.totals.teamClicks], [2, 1, 1, 1], 'other businesses, other sources and non-team profiles are never counted');
    const r30 = plain(A.report(10, [12], 30));
    assert.equal(r30.totals.views, 3); assert.equal(r30.totals.prevViews, 1);
    assert.equal(r30.series.length, 30);
    assert.equal(plain(A.report(10, [12], 999)).range, 30, 'unknown ranges fall back to 30 days');
    const page = await h.request('GET', '/dashboard/shop?shop=10&tab=analytics&range=7', 1);
    assert.equal(page.status, 200);
    assert.match(page.body, /Business page views/); assert.match(page.body, /Most-clicked booking links/); assert.match(page.body, /not confirmed appointments/);
    assert.equal((await h.request('GET', '/dashboard/shop?shop=10&tab=analytics', 5)).status, 403);
    h.db.exec("UPDATE shops SET profile_published_at = now() WHERE id = 10");
    const pub = await h.request('GET', '/shop/10', null);
    assert.match(pub.body, /href="\/pro\/12\?source=shop-10"/, 'team links on the business page carry its source tag');
  } finally { await h.db.close(); }
});

test('AI Assistant: drafts from real records, owner applies, other owners refused, limits hold', async () => {
  const h = harness();
  try {
    h.db.exec("UPDATE shops SET description = 'Original words' WHERE id = 10");
    const run = await h.request('POST', '/dashboard/shop/ai/run', 1, { shop: '10', kind: 'description' });
    assert.equal(run.status, 302); assert.match(run.location, /tab=ai&draft=\d+/);
    const draft = h.db.prepare("SELECT * FROM business_ai_drafts WHERE shop_id = 10").get();
    assert.equal(draft.kind, 'description'); assert.equal(draft.provider, 'demo'); assert.equal(draft.status, 'pending');
    assert.equal(h.db.prepare('SELECT description FROM shops WHERE id = 10').get().description, 'Original words', 'a draft changes nothing on the page');
    assert.equal(h.db.prepare("SELECT COUNT(*)::int AS n FROM ai_usage WHERE feature = 'business_assistant' AND detail LIKE 'shop:10 %'").get().n, 1, 'every request is logged');
    // Another owner can't run, apply or dismiss for this business.
    assert.equal((await h.request('POST', '/dashboard/shop/ai/run', 5, { shop: '10', kind: 'description' })).status, 403);
    assert.equal((await h.request('POST', `/dashboard/shop/ai/drafts/${draft.id}/apply`, 5, { shop: '10', description: 'Hijacked description text' })).status, 403);
    assert.equal((await h.request('POST', `/dashboard/shop/ai/drafts/${draft.id}/dismiss`, 5, { shop: '10' })).status, 403);
    // The page shows the draft for review.
    const page = await h.request('GET', '/dashboard/shop?shop=10&tab=ai', 1);
    assert.equal(page.status, 200); assert.match(page.body, /Preview mode/); assert.match(page.body, new RegExp(`drafts/${draft.id}/apply`));
    assert.equal((await h.request('GET', '/dashboard/shop?shop=10&tab=ai', 5)).status, 403);
    // Owner edits and applies; only the description changes.
    const before = h.db.prepare('SELECT name, tagline, booking_url FROM shops WHERE id = 10').get();
    const ok = await h.request('POST', `/dashboard/shop/ai/drafts/${draft.id}/apply`, 1, { shop: '10', description: 'Owner-approved description for the page.' });
    assert.equal(ok.status, 302); assert.match(ok.location, /success=/);
    const after = h.db.prepare('SELECT name, tagline, booking_url, description FROM shops WHERE id = 10').get();
    assert.equal(after.description, 'Owner-approved description for the page.');
    assert.deepEqual({ name: after.name, tagline: after.tagline, booking_url: after.booking_url }, before);
    const again = await h.request('POST', `/dashboard/shop/ai/drafts/${draft.id}/apply`, 1, { shop: '10', description: 'Second time around text' });
    assert.match(again.location, /error=/, 'a draft is used once');
    // A non-description draft can never be applied.
    h.db.exec("DELETE FROM ai_usage");
    await h.request('POST', '/dashboard/shop/ai/run', 1, { shop: '10', kind: 'discovery' });
    const tip = h.db.prepare("SELECT id FROM business_ai_drafts WHERE shop_id = 10 AND kind = 'discovery'").get();
    assert.match((await h.request('POST', `/dashboard/shop/ai/drafts/${tip.id}/apply`, 1, { shop: '10', description: 'Should not be applied ever' })).location, /error=/);
    assert.equal(h.db.prepare('SELECT description FROM shops WHERE id = 10').get().description, 'Owner-approved description for the page.');
    // Captions need a topic; cooldown blocks rapid repeats.
    h.db.exec("DELETE FROM ai_usage");
    assert.match((await h.request('POST', '/dashboard/shop/ai/run', 1, { shop: '10', kind: 'captions', topic: '' })).location, /error=/);
    await h.request('POST', '/dashboard/shop/ai/run', 1, { shop: '10', kind: 'captions', topic: 'New Saturday hours' });
    assert.match((await h.request('POST', '/dashboard/shop/ai/run', 1, { shop: '10', kind: 'listing_tips' })).location, /error=.*wait/i);
    // Monthly limit.
    h.db.exec("DELETE FROM ai_usage; INSERT INTO ai_usage (feature, status, detail, created_at) SELECT 'business_assistant', 'ok', 'shop:10 description', now() - interval '1 hour' FROM generate_series(1, 20)");
    assert.match(decodeURIComponent((await h.request('POST', '/dashboard/shop/ai/run', 1, { shop: '10', kind: 'discovery' })).location), /error=.*this month/);
    // Shop 1's usage doesn't count against shop 10 (no prefix collisions).
    assert.equal(h.AIB.allowance(1).used, 0);
  } finally { await h.db.close(); }
});

test('profile editing saves, validates and keeps what the owner typed', async () => {
  const h = harness();
  try {
    const base = { shop: '10', section: 'setup1', name: 'Fixture Barbers', tagline: 'Sharp cuts', category_barber: '1', category_stylist: '1', street_address: '1 Main St', city: 'denver', state: 'co', zip_code: '80209', phone: '303-555-0100', website_url: 'fixture.example', booking_url: '', hours_mon_open: '09:00', hours_mon_close: '17:00' };
    const bad = await h.request('POST', '/dashboard/shop/profile', 1, { ...base, zip_code: '802' });
    assert.equal(bad.status, 422); assert.match(bad.body, /5-digit ZIP/); assert.match(bad.body, /value="Sharp cuts"/);
    const good = await h.request('POST', '/dashboard/shop/profile', 1, base);
    assert.equal(good.status, 302); assert.match(good.location, /step=2/);
    const shop = h.db.prepare('SELECT * FROM shops WHERE id = 10').get();
    assert.equal(shop.city, 'Denver'); assert.equal(shop.state, 'CO'); assert.equal(shop.website_url, 'https://fixture.example/');
    assert.deepEqual(shop.hours, { mon: { open: '09:00', close: '17:00' } });
    assert.deepEqual(h.db.prepare('SELECT category FROM shop_categories WHERE shop_id = 10 ORDER BY category').all().map((r) => r.category), ['barber', 'stylist']);
    await h.request('POST', '/dashboard/shop/profile', 1, { shop: '10', section: 'profile', name: 'Fixture Barbers', category_barber: '1', description: 'About us', specialties: 'Fades, Fades, Shaves', amenity_0: '1' });
    assert.deepEqual(h.db.prepare('SELECT category FROM shop_categories WHERE shop_id = 10').all().map((r) => r.category), ['barber'], 'unchecked categories are removed');
    const s2 = h.db.prepare('SELECT specialties, amenities FROM shops WHERE id = 10').get();
    assert.deepEqual(s2.specialties, ['Fades', 'Shaves']); assert.deepEqual(s2.amenities, ['Walk-ins welcome']);
    const noCats = await h.request('POST', '/dashboard/shop/profile', 1, { shop: '10', section: 'profile', name: 'Fixture Barbers' });
    assert.equal(noCats.status, 422); assert.match(noCats.body, /at least one service/);
  } finally { await h.db.close(); }
});

test('uploads: logo, cover and gallery photos are stored under the shop and bounded', async () => {
  const h = harness();
  try {
    storage.length = 0;
    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(400)]).toString('base64');
    const logo = await h.request('POST', '/dashboard/shop/media', 1, { shop: '10', purpose: 'logo', image_data: jpeg });
    assert.equal(logo.status, 200); assert.equal(JSON.parse(logo.body).ok, true);
    assert.match(h.db.prepare('SELECT logo_url FROM shops WHERE id = 10').get().logo_url, /^https:\/\/storage\.example\.test\/storage\/v1\/object\/public\/portfolio\/shops\/10\/logo-/);
    for (let i = 0; i < 3; i++) assert.equal((await h.request('POST', '/dashboard/shop/media', 1, { shop: '10', purpose: 'photo', image_data: jpeg, kind: i ? 'interior' : 'bogus', width: 1600, height: 1200 })).status, 200);
    const photos = h.db.prepare('SELECT * FROM shop_photos WHERE shop_id = 10 ORDER BY sort_order').all();
    assert.equal(photos.length, 3); assert.equal(photos[0].kind, 'other', 'unknown kinds fall back to other');
    assert.ok(storage.filter((s) => s.method === 'POST').every((s) => /\/portfolio\/shops\/10\//.test(s.url) && s.type === 'image/jpeg'));
    await h.request('POST', `/dashboard/shop/photos/${photos[2].id}/move?dir=up`, 1, { shop: '10' });
    assert.deepEqual(h.db.prepare('SELECT id FROM shop_photos WHERE shop_id = 10 ORDER BY sort_order').all().map((r) => Number(r.id)), [photos[0].id, photos[2].id, photos[1].id].map(Number));
    await h.request('POST', `/dashboard/shop/photos/${photos[0].id}/delete`, 5, { shop: '20' });
    assert.equal(h.db.prepare('SELECT count(*)::int AS n FROM shop_photos WHERE shop_id = 10').get().n, 3, "another owner cannot delete this shop's photo");
    await h.request('POST', `/dashboard/shop/photos/${photos[0].id}/delete`, 1, { shop: '10' });
    assert.equal(h.db.prepare('SELECT count(*)::int AS n FROM shop_photos WHERE shop_id = 10').get().n, 2);
    const svg = await h.request('POST', '/dashboard/shop/media', 1, { shop: '10', purpose: 'photo', image_data: Buffer.from('<svg/>'.repeat(40)).toString('base64') });
    assert.equal(svg.status, 422);
  } finally { await h.db.close(); }
});

test('services: owner-entered prices only, edit, reorder and delete', async () => {
  const h = harness();
  try {
    await h.request('POST', '/dashboard/shop/services', 1, { shop: '10', name: 'Haircut', category: 'barber', price: '45', duration: '45' });
    await h.request('POST', '/dashboard/shop/services', 1, { shop: '10', name: 'Consultation', category: 'barber', price: '', duration: '' });
    const bad = await h.request('POST', '/dashboard/shop/services', 1, { shop: '10', name: 'Bad', price: 'free' });
    assert.match(decodeURIComponent(bad.location), /Enter a price/);
    const rows = h.db.prepare('SELECT * FROM shop_services WHERE shop_id = 10 ORDER BY sort_order').all();
    assert.deepEqual(rows.map((r) => [r.name, r.price_cents == null ? null : Number(r.price_cents)]), [['Haircut', 4500], ['Consultation', null]]);
    await h.request('POST', `/dashboard/shop/services/${rows[0].id}`, 1, { shop: '10', name: 'Signature haircut', category: 'barber', price: '50', price_type: 'from', duration: '60' });
    await h.request('POST', `/dashboard/shop/services/${rows[1].id}/move?dir=up`, 1, { shop: '10' });
    const after = h.db.prepare('SELECT name, price_cents, price_type FROM shop_services WHERE shop_id = 10 ORDER BY sort_order').all();
    assert.deepEqual(after.map((r) => r.name), ['Consultation', 'Signature haircut']);
    assert.equal(after[1].price_type, 'from');
    await h.request('POST', `/dashboard/shop/services/${rows[1].id}/delete`, 1, { shop: '10' });
    assert.equal(h.db.prepare('SELECT count(*)::int AS n FROM shop_services').get().n, 1);
  } finally { await h.db.close(); }
});

test('team invitations are free, secure, single-use and never touch billing', async () => {
  const h = harness();
  try {
    const before = h.db.prepare('SELECT * FROM subscriptions ORDER BY pro_id').all();
    const res = await h.request('POST', '/dashboard/shop/invites', 1, { shop: '10', emails: 'pro@example.com, second@example.com nope' });
    assert.equal(res.status, 200); assert.match(res.body, /Not valid: nope/);
    const links = [...res.body.matchAll(/value="(https:\/\/gobookr\.test\/team\/invite\/[^"]+)"/g)].map((m) => m[1]);
    assert.equal(links.length, 2);
    const tokenFor = (email) => links[[...res.body.matchAll(/<span>([^<]+)<\/span>(?:<div class="gbd-copy">)?<input readonly/g)].map((m) => m[1]).indexOf(email)].split('/').pop();
    const stored = h.db.prepare('SELECT token_hash FROM shop_team_members WHERE shop_id = 10').all();
    assert.ok(stored.every((r) => /^[0-9a-f]{64}$/.test(r.token_hash)), 'only token hashes are stored');
    const dup = await h.request('POST', '/dashboard/shop/invites', 1, { shop: '10', emails: 'PRO@example.com' });
    assert.match(dup.body, /already invited/);
    const wrong = await h.request('POST', `/team/invite/${tokenFor('pro@example.com')}/accept`, 4, {});
    assert.equal(wrong.status, 422); assert.match(wrong.body, /sent to pro@example\.com/);
    const accepted = await h.request('POST', `/team/invite/${tokenFor('pro@example.com')}/accept`, 2, {});
    assert.equal(accepted.status, 302);
    assert.equal((await h.request('POST', `/team/invite/${tokenFor('pro@example.com')}/accept`, 2, {})).status, 422, 'links are single-use');
    h.db.prepare("UPDATE shop_team_members SET expires_at = CURRENT_TIMESTAMP - INTERVAL '1 minute' WHERE email = 'second@example.com'").run();
    const expired = await h.request('POST', `/team/invite/${tokenFor('second@example.com')}/accept`, 4, {});
    assert.equal(expired.status, 422); assert.match(expired.body, /expired/);
    assert.deepEqual(h.db.prepare('SELECT * FROM subscriptions ORDER BY pro_id').all(), before, 'accepting an invitation changes no subscription');
    assert.match((await h.request('GET', '/dashboard/pro/businesses', 2)).body, /Fixture Barbers/);
    const pendingId = h.db.prepare("SELECT id FROM shop_team_members WHERE email = 'second@example.com'").get().id;
    assert.match(decodeURIComponent((await h.request('POST', `/dashboard/shop/invites/${pendingId}/resend`, 1, { shop: '10' })).location), /sent recently/);
    h.db.prepare("UPDATE shop_team_members SET last_sent_at = CURRENT_TIMESTAMP - INTERVAL '1 hour' WHERE id = ?").run(pendingId);
    const resent = await h.request('POST', `/dashboard/shop/invites/${pendingId}/resend`, 1, { shop: '10' });
    assert.equal(resent.status, 200); assert.match(resent.body, /previous link no longer works/);
    assert.match(decodeURIComponent((await h.request('POST', `/dashboard/shop/invites/${pendingId}/cancel`, 5, { shop: '20' })).location), /not found/, 'another owner cannot cancel it');
    assert.match((await h.request('POST', `/dashboard/shop/invites/${pendingId}/cancel`, 1, { shop: '10' })).location, /canceled/);
    const memberId = h.db.prepare("SELECT id FROM shop_team_members WHERE email = 'pro@example.com'").get().id;
    await h.request('POST', `/dashboard/pro/businesses/${memberId}/leave`, 4, {});
    assert.equal(h.db.prepare('SELECT status FROM shop_team_members WHERE id = ?').get(memberId).status, 'accepted', 'only the member can leave');
    await h.request('POST', `/dashboard/pro/businesses/${memberId}/leave`, 2, {});
    assert.equal(h.db.prepare('SELECT status FROM shop_team_members WHERE id = ?').get(memberId).status, 'left');
  } finally { await h.db.close(); }
});

test('public page: unclaimed, unpublished, preview and published rendering', async () => {
  const h = harness();
  try {
    const unclaimed = await h.request('GET', '/shop/30', null);
    assert.equal(unclaimed.status, 200);
    assert.match(unclaimed.body, /Claim this business/); assert.match(unclaimed.body, /Unclaimed listing/); assert.match(unclaimed.body, /Business pages are always free/);
    assert.match(unclaimed.body, /Professionals who list this business/); assert.match(unclaimed.body, /has not confirmed them as staff/);
    assert.doesNotMatch(unclaimed.body, /class="bp-cover"|class="bp-logo"/, 'no photo → name-first header: no stock photo, no initials tile');

    await h.request('POST', '/dashboard/shop/services', 1, { shop: '10', name: 'Haircut', category: 'barber', price: '45' });
    await h.request('POST', '/dashboard/shop/profile', 1, { shop: '10', section: 'profile', name: 'Fixture Barbers', category_barber: '1', description: 'Our story.', specialties: 'Fades' });
    const res = await h.request('POST', '/dashboard/shop/invites', 1, { shop: '10', emails: 'pro@example.com' });
    await h.request('POST', `/team/invite/${res.body.match(/team\/invite\/([^"]+)"/)[1]}/accept`, 2, {});

    const base = await h.request('GET', '/shop/10', null);
    assert.doesNotMatch(base.body, /Haircut|Our story|Meet the team/, 'unpublished owner content stays private');
    assert.doesNotMatch(base.body, /setting up its Tovara page|coming soon/i, 'an unpublished page is a finished factual listing, not a placeholder');
    assert.doesNotMatch((await h.request('GET', '/shop/10?preview=1', 3)).body, /Haircut|<strong>Preview\.<\/strong>/, 'preview is owner-only');
    const preview = await h.request('GET', '/shop/10?preview=1', 1);
    assert.match(preview.body, /<strong>Preview\.<\/strong>/); assert.match(preview.body, /robots="noindex,nofollow"/); assert.match(preview.body, /Haircut/);

    await h.request('POST', '/dashboard/shop/publish', 1, { shop: '10' });
    const live = await h.request('GET', '/shop/10', null);
    assert.match(live.body, /Haircut/); assert.match(live.body, /\$45/); assert.match(live.body, /Our story/);
    assert.match(live.body, /Meet the team/); assert.match(live.body, /First Pro/); assert.doesNotMatch(live.body, /Second Pro|Listing Tech/, 'only accepted members appear');
    assert.match(live.body, /href="\/book\/12\?source=shop-10"/, 'team Book buttons go through the click-recording redirect');
    assert.match(live.body, /class="bp-sticky"/, 'sticky mobile booking bar');
    assert.match(live.body, /2 Main|1 Main St/); assert.doesNotMatch(live.body, /Not listed/);
    assert.match(live.body, /openstreetmap\.org\/export\/embed\.html/);
    const ld = JSON.parse(live.body.match(/<ld>(.*?)<\/ld>/)[1]);
    assert.equal(ld['@type'], 'HairSalon'); assert.equal(ld.address.postalCode, '80209'); assert.equal(ld.makesOffer[0].itemOffered.name, 'Haircut');
    assert.doesNotMatch(live.body, /\$20\/month|subscription/i);
    await h.request('POST', '/dashboard/shop/unpublish', 1, { shop: '10' });
    assert.doesNotMatch((await h.request('GET', '/shop/10', null)).body, /Haircut/);
  } finally { await h.db.close(); }
});

test('search and importer guards around claimed business pages', () => {
  const pub = fs.readFileSync(path.join(__dirname, '../routes/public.js'), 'utf8');
  const engine = fs.readFileSync(path.join(__dirname, '../lib/search-engine.js'), 'utf8');
  assert.match(engine, /CASE WHEN shops\.profile_published_at IS NOT NULL THEN ' ' \|\| COALESCE\(shops\.tagline, ''\) \|\| ' ' \|\| COALESCE\(shops\.specialties::text, ''\)/, 'name search covers published taglines and specialties');
  assert.match(pub, /const published = shop\.claim_status === 'claimed' && Boolean\(shop\.profile_published_at\)/, 'cards show owner content only once published');
  const importer = fs.readFileSync(path.join(__dirname, '../scripts/import-state-shops.js'), 'utf8');
  assert.match(importer, /s\.owner_user_id IS NULL AND s\.claim_status = 'unclaimed'/, 'importer enrichment never touches claimed shops');
  assert.doesNotMatch(importer, /shop_photos|shop_services|shop_team_members|tagline|profile_published_at/, 'importers never write owner content');
});

test('professionals control their workplaces: leave without approval, block re-invites, request to join elsewhere', async () => {
  const h = harness();
  try {
    h.db.exec(`INSERT INTO shops (id, owner_user_id, name, city, state, zip_code, claim_status) VALUES (50, 5, 'Second Shop', 'Denver', 'CO', '80203', 'claimed');`);
    const invite = async (shop, owner, email) => (await h.request('POST', '/dashboard/shop/invites', owner, { shop: String(shop), emails: email })).body.match(/team\/invite\/([^"]+)"/)?.[1];
    await h.request('POST', `/team/invite/${await invite(10, 1, 'pro@example.com')}/accept`, 2, {});
    const row = () => h.db.prepare("SELECT * FROM shop_team_members WHERE shop_id = 10 AND pro_id = 12 ORDER BY id DESC LIMIT 1").get();
    const id = row().id;
    const billing = h.db.prepare('SELECT * FROM subscriptions ORDER BY pro_id').all();

    const page = await h.request('GET', '/dashboard/pro/businesses', 2);
    assert.match(page.body, /My workplaces/); assert.match(page.body, /Connected/); assert.match(page.body, /Leave business/);
    assert.ok(page.body.includes('Are you sure you want to leave Fixture Barbers? Your professional profile, portfolio, booking links, and individual subscription will remain active.'));

    // Only the professional can leave: not another pro, not the owner (a customer account), not signed out.
    await h.request('POST', `/dashboard/pro/businesses/${id}/leave`, 4, {});
    await h.request('POST', `/dashboard/pro/businesses/${id}/leave`, 1, {});
    await h.request('POST', `/dashboard/pro/businesses/${id}/leave`, null, {});
    assert.equal(row().status, 'accepted');

    const left = await h.request('POST', `/dashboard/pro/businesses/${id}/leave`, 2, { block_invites: '1' });
    assert.equal(left.status, 302); assert.match(left.location, new RegExp(`left=${id}`));
    assert.equal(row().status, 'left'); assert.equal(row().invites_blocked, true);
    assert.deepEqual(h.db.prepare('SELECT * FROM subscriptions ORDER BY pro_id').all(), billing, 'leaving never touches billing');
    assert.equal(h.db.prepare("SELECT claim_status FROM pro_profiles WHERE id = 12").get().claim_status, 'claimed', 'profile untouched');
    assert.doesNotMatch((await h.request('GET', '/shop/10', null)).body, /First Pro/, 'gone from the roster immediately');
    const done = await h.request('GET', `/dashboard/pro/businesses?left=${id}`, 2);
    assert.match(done.body, /You left Fixture Barbers/); assert.match(done.body, /Your subscription and billing are unchanged/);
    assert.match((await h.request('GET', '/dashboard/shop?shop=10&tab=team', 1)).body, /Left your team on/, 'owner sees the departure');

    // Blocked: no re-invite. After allowing again: an invite is only a request; nothing changes until they accept.
    const blocked = await h.request('POST', '/dashboard/shop/invites', 1, { shop: '10', emails: 'pro@example.com' });
    assert.match(blocked.body, /chosen not to receive invitations/);
    await h.request('POST', `/dashboard/pro/businesses/${id}/allow-invites`, 2, {});
    assert.ok(await invite(10, 1, 'pro@example.com'));
    assert.doesNotMatch((await h.request('GET', '/shop/10', null)).body, /First Pro/, 'an invitation never lists anyone');
    const pending = h.db.prepare("SELECT id FROM shop_team_members WHERE shop_id = 10 AND status = 'pending'").get().id;
    await h.request('POST', `/dashboard/shop/requests/${pending}/approve`, 1, { shop: '10' });
    assert.equal(h.db.prepare('SELECT status FROM shop_team_members WHERE id = ?').get(pending).status, 'pending', 'owners cannot approve an invitation for the professional');
    await h.request('POST', `/dashboard/pro/businesses/invites/${pending}/decline`, 2, {});
    assert.equal(h.db.prepare('SELECT status FROM shop_team_members WHERE id = ?').get(pending).status, 'declined');

    // Join another business with the same account: request → owner approval.
    const asked = await h.request('POST', '/shop/50/join', 2, {});
    assert.match(decodeURIComponent(asked.location), /Request sent/);
    assert.match(decodeURIComponent((await h.request('POST', '/shop/50/join', 2, {})).location), /already waiting/);
    assert.doesNotMatch((await h.request('GET', '/shop/50', null)).body, /First Pro/);
    const reqId = h.db.prepare("SELECT id FROM shop_team_members WHERE shop_id = 50 AND status = 'requested'").get().id;
    await h.request('POST', `/dashboard/shop/requests/${reqId}/approve`, 1, { shop: '10' });
    assert.equal(h.db.prepare('SELECT status FROM shop_team_members WHERE id = ?').get(reqId).status, 'requested', "another shop's owner cannot approve");
    await h.request('POST', `/dashboard/shop/requests/${reqId}/approve`, 5, { shop: '50' });
    assert.equal(h.db.prepare('SELECT status FROM shop_team_members WHERE id = ?').get(reqId).status, 'accepted');
    assert.deepEqual(h.db.prepare('SELECT * FROM subscriptions ORDER BY pro_id').all(), billing);

    // Owner removal is roster-only, and a status-guarded change cannot be applied twice.
    const removed = await h.request('POST', `/dashboard/shop/members/${reqId}/remove`, 5, { shop: '50' });
    assert.match(decodeURIComponent(removed.location), /Removed from your page/);
    assert.match(decodeURIComponent((await h.request('POST', `/dashboard/pro/businesses/${reqId}/leave`, 2, {})).location), /already ended/);
    assert.equal(h.db.prepare("SELECT count(*)::int AS n FROM pro_profiles WHERE id = 12").get().n, 1);
    assert.deepEqual(h.db.prepare('SELECT * FROM subscriptions ORDER BY pro_id').all(), billing);
  } finally { await h.db.close(); }
});

test('public shop page shows a professional where they stand', async () => {
  const h = harness();
  try {
    await h.request('POST', '/dashboard/shop/publish', 1, { shop: '10' });
    assert.match((await h.request('GET', '/shop/10', 2)).body, /Request to join<\/button>/);
    assert.doesNotMatch((await h.request('GET', '/shop/10', 3)).body, /Request to join/, 'customers do not see it');
    assert.doesNotMatch((await h.request('GET', '/shop/30', 2)).body, /Request to join/, 'unclaimed businesses cannot take requests');
    await h.request('POST', '/shop/10/join', 2, {});
    assert.match((await h.request('GET', '/shop/10', 2)).body, /Your request to join is waiting for the owner/);
  } finally { await h.db.close(); }
});

// ---- premium business pages (Dec 2026) ---------------------------------------------------------------------------
test('premium business page: featured cover, gallery order, team visibility and team reviews', async () => {
  const h = harness();
  try {
    const json = { accept: 'application/json' };
    h.db.exec(`UPDATE shops SET booking_url = 'https://studio.glossgenius.com/book', phone = '303-555-0100', description = 'Our story.',
        hours = '{"mon":{"open":"09:00","close":"17:00"},"sun":{"closed":true}}', profile_published_at = CURRENT_TIMESTAMP WHERE id = 10;
      INSERT INTO shop_photos (id, shop_id, image_url, caption, kind, sort_order) VALUES
        (101, 10, 'https://img.example/1.jpg', 'Front desk', 'interior', 0), (102, 10, 'https://img.example/2.jpg', '', 'workstation', 1),
        (103, 10, 'https://img.example/3.jpg', '', 'exterior', 2), (104, 10, 'https://img.example/4.jpg', '', 'portfolio', 3),
        (201, 20, 'https://img.example/other.jpg', '', 'other', 0);
      INSERT INTO shop_team_members (shop_id, email, pro_id, status, accepted_at) VALUES (10, 'pro@example.com', 12, 'accepted', CURRENT_TIMESTAMP), (10, 'second@example.com', 13, 'accepted', CURRENT_TIMESTAMP);
      INSERT INTO reviews (pro_id, customer_id, rating, comment) VALUES (12, 3, 5, 'Great fade.'), (12, 5, 4, 'On time.');`);

    // No cover chosen yet: the first gallery photo leads the page. Never a stock image, never an initials tile.
    let page = (await h.request('GET', '/shop/10', null)).body;
    assert.match(page, /class="bp-cover"><img src="https:\/\/img\.example\/1\.jpg"/);
    assert.match(page, /class="bp-gallery bp-gallery-3"/, '4 photos → a hole-free 3-tile grid, all 4 in the viewer');
    assert.match(page, /View all 4/);
    assert.match(page, /Books on GlossGenius/); assert.match(page, /href="\/shop\/10\/book"/);
    assert.match(page, /From Tovara customers of this team/); assert.match(page, /4\.5/); assert.match(page, /for First Pro/);
    assert.doesNotMatch(page, /Not listed|coming soon/i);
    assert.match(page, /Monday/); assert.doesNotMatch(page, /Tuesday/, 'only days the owner entered');

    // Drag-and-drop order: owner only, every photo exactly once, only this shop's photos.
    assert.equal((await h.request('POST', '/dashboard/shop/photos/order', 5, { shop: '10', ids: [104, 103, 102, 101] }, json)).status, 403, 'another owner is refused');
    assert.equal((await h.request('POST', '/dashboard/shop/photos/order', 1, { shop: '10', ids: [104, 103, 102, 201] }, json)).status, 409, 'a photo from another shop is rejected');
    assert.equal((await h.request('POST', '/dashboard/shop/photos/order', 1, { shop: '10', ids: [104, 103] }, json)).status, 409, 'a partial list is rejected');
    const moved = await h.request('POST', '/dashboard/shop/photos/order', 1, { shop: '10', ids: [104, 103, 102, 101] }, json);
    assert.equal(moved.status, 200); assert.equal(JSON.parse(moved.body).ok, true);
    assert.deepEqual(plain(h.db.prepare('SELECT id FROM shop_photos WHERE shop_id = 10 ORDER BY sort_order').all().map((r) => Number(r.id))), [104, 103, 102, 101]);

    // Featured cover from the gallery: owner-scoped; another owner cannot use a photo from this shop.
    await h.request('POST', '/dashboard/shop/photos/101/cover', 5, { shop: '20' });
    assert.equal(h.db.prepare('SELECT cover_url FROM shops WHERE id = 20').get().cover_url, '', 'a photo from another shop cannot become your cover');
    await h.request('POST', '/dashboard/shop/photos/102/cover', 1, { shop: '10' });
    assert.equal(h.db.prepare('SELECT cover_url FROM shops WHERE id = 10').get().cover_url, 'https://img.example/2.jpg');
    page = (await h.request('GET', '/shop/10', null)).body;
    assert.match(page, /class="bp-cover"><img src="https:\/\/img\.example\/2\.jpg"/);
    assert.match(page, /bp-shot bp-shot-lead" href="https:\/\/img\.example\/4\.jpg"/, 'gallery follows the saved order');
    const photosTab = (await h.request('GET', '/dashboard/shop?tab=photos&shop=10', 1)).body;
    assert.match(photosTab, /data-photo-order/); assert.match(photosTab, /<span class="sd-photo-cover">Cover<\/span>/);

    // Hide a member from the public page without removing them; their reviews leave the page with them.
    const memberId = h.db.prepare('SELECT id FROM shop_team_members WHERE shop_id = 10 AND pro_id = 12').get().id;
    await h.request('POST', `/dashboard/shop/members/${memberId}/visibility`, 5, { shop: '20', show: '0' });
    assert.equal(h.db.prepare('SELECT show_on_page FROM shop_team_members WHERE id = ?').get(memberId).show_on_page, true, 'only this shop’s owner can hide');
    await h.request('POST', `/dashboard/shop/members/${memberId}/visibility`, 1, { shop: '10', show: '0' });
    page = (await h.request('GET', '/shop/10', null)).body;
    assert.doesNotMatch(page, /First Pro/); assert.doesNotMatch(page, /id="reviews"/); assert.match(page, /Second Pro/);
    assert.equal(h.db.prepare('SELECT status FROM shop_team_members WHERE id = ?').get(memberId).status, 'accepted', 'still on the team');
    assert.match((await h.request('GET', '/dashboard/shop?tab=team&shop=10', 1)).body, /Hidden from your page/);
    await h.request('POST', `/dashboard/shop/members/${memberId}/visibility`, 1, { shop: '10', show: '1' });
    assert.match((await h.request('GET', '/shop/10', null)).body, /First Pro/);

    // Weighted completion, most valuable first.
    const c = h.P.completion({ hours: {} }, { services: 0, photos: 0, team: 0, pendingInvites: 0 });
    assert.equal(c.items.reduce((t, i) => t + i.weight, 0), 100); assert.equal(c.percent, 0);
    assert.deepEqual(plain(c.next.slice(0, 2).map((i) => i.key)), ['cover', 'services']);
    assert.equal(h.P.completion({ hours: {}, cover_url: 'x' }, { services: 3, pricedServices: 0, photos: 0, team: 0, pendingInvites: 0 }).items.find((i) => i.key === 'services').done, false, 'services need at least one price');
  } finally { await h.db.close(); }
});

test('business page helpers: open now, safe images, review names, favorite redirects', () => {
  const P = load('lib/shop-profile.js', { '../db': {} });
  const hours = { tue: { open: '09:00', close: '17:00' }, sun: { closed: true } };
  assert.equal(P.openState(hours, new Date('2026-12-22T17:00:00Z')).text, 'Open until 5 PM', 'Tuesday 10 AM in Denver');
  assert.equal(P.openState(hours, new Date('2026-12-22T15:00:00Z')).text, 'Opens at 9 AM');
  assert.equal(P.openState(hours, new Date('2026-12-23T01:00:00Z')).text, 'Closed now');
  assert.equal(P.openState(hours, new Date('2026-12-20T18:00:00Z')).text, 'Closed today');
  assert.equal(P.openState(hours, new Date('2026-12-21T18:00:00Z')).known, false, 'a day the owner did not enter says nothing');
  assert.equal(P.openState({}), null);
  assert.deepEqual(plain(P.hoursRows(hours).map((r) => r.day)), ['tue', 'sun']);
  assert.equal(P.imageUrl('/qa-samples/business/sample-business-1.webp'), '', 'preview sample paths are not part of the release');
  assert.equal(P.imageUrl('https://cdn.example/photo.webp'), 'https://cdn.example/photo.webp');
  assert.equal(P.imageUrl('/uploads/../../etc/passwd'), '');
  assert.equal(P.imageUrl('/qa-samples/../secret'), '');
  assert.equal(P.imageUrl('javascript:alert(1)'), '');
  const PV = load('lib/shop-profile-view.js', { './shop-profile': P });
  assert.equal(PV.firstNameInitial('Maya Thompson'), 'Maya T.');
  assert.equal(PV.firstNameInitial(''), 'Tovara customer');
  const F = load('lib/favorites.js', { '../db': {} });
  assert.equal(F.shopFavoriteReturnPath('/shop/12', 9), '/shop/12');
  assert.equal(F.shopFavoriteReturnPath('//evil.example/x', 9), '/shop/9');
  assert.equal(F.shopFavoriteReturnPath('https://evil.example/shop/1', 9), '/shop/9');
  assert.equal(F.shopFavoriteReturnPath('/dashboard/customer', 9), '/dashboard/customer');
  const signedOut = F.shopFavoriteControl({ id: 9, name: 'Studio <b>' }, { currentUser: null });
  assert.match(signedOut, /href="\/login\?next=%2Fshop%2F9"/); assert.doesNotMatch(signedOut, /<b>/);
  assert.equal(F.shopFavoriteControl({ id: 9, name: 'S' }, { currentUser: { role: 'pro' } }), '', 'professionals do not get a Save button');

  // Rendering without any owner content: name-first, factual, no placeholders, no sticky bar without a booking path.
  const shop = { id: 9, name: 'Factual Salon', city: 'Denver', state: 'CO', claim_status: 'unclaimed', street_address: '1 Main St', hours: {}, social_links: {} };
  const html = PV.renderProfile({ shop, profile: { categories: [], photos: [], services: [], team: [] } });
  assert.doesNotMatch(html, /bp-cover|bp-logo|bp-sticky|id="reviews"|id="services"|id="photos"/);
  assert.match(html, /Claim this business/); assert.match(html, /Business pages are always free/);
  const booked = PV.renderProfile({ shop: { ...shop, booking_url: 'https://x.vagaro.com/s' }, profile: { categories: [], photos: [], services: [], team: [] } });
  assert.match(booked, /class="bp-sticky"/); assert.match(booked, /Books on Vagaro/);
});
