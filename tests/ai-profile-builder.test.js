'use strict';
// Tovara AI Profile Builder: grounding (no invented facts), import safety, AI client failures,
// permissions, usage limits and the full draft → review → approve flow on Postgres (PGlite).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');

const builder = require('../lib/ai/profile-builder');
const ai = require('../lib/ai/anthropic');
const pageImport = require('../lib/ai/page-import');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

const factSheet = builder.facts({
  profile: { business_name: 'Jordan Lee', workplace_name: 'Larimer Cuts', city: 'Denver', state: 'CO', years_experience: 0, price_min: 0, price_max: 0, bio: '' },
  categories: ['barber'], services: [{ id: 7, name: 'Haircut', price: 40, duration_minutes: 30, description: '' }],
});
const vocab = builder.vocabulary(['barber']);
const SOURCE = 'Jordan Lee — Larimer Cuts, Denver\nSkin fade - $45 (45 min)\nBeard trim: $20\nHot towel shave - $35\nI have been cutting hair for 8 years.';

test('grounding keeps prices only with an exact quote from the source', () => {
  const out = builder.ground({ bio: '', specialties: [], service_descriptions: [], years_experience: { value: null, quote: '' }, new_services: [
    { name: 'Skin fade', price: 45, price_quote: 'Skin fade - $45', duration_minutes: 45, duration_quote: '(45 min)', description: '' },
    { name: 'Beard trim', price: 25, price_quote: 'Beard trim: $25', duration_minutes: null, duration_quote: '', description: '' },
    { name: 'Hot towel shave', price: 35, price_quote: '', duration_minutes: 30, duration_quote: '30 minutes', description: '' },
    { name: 'Keratin treatment', price: 150, price_quote: 'Keratin $150', duration_minutes: null, duration_quote: '', description: '' },
  ] }, { factSheet, vocab, sourceText: SOURCE });
  const byName = Object.fromEntries(out.newServices.map((s) => [s.name, s]));
  assert.equal(byName['Skin fade'].price, 45); assert.equal(byName['Skin fade'].duration, 45);
  assert.equal(byName['Beard trim'].price, null, 'a price that differs from the page is dropped');
  assert.equal(byName['Hot towel shave'].price, null, 'a price with no quote is dropped');
  assert.equal(byName['Hot towel shave'].duration, null, 'a duration not on the page is dropped');
  assert.equal(byName['Keratin treatment'], undefined, 'a service that is not on the page is never suggested');
  assert.ok(out.notes.some((n) => /Keratin/.test(n)));
});

test('grounding removes bio sentences with unverifiable claims or numbers', () => {
  const out = builder.ground({ bio: 'I’m Jordan, a barber at Larimer Cuts in Denver. I am a licensed master barber with 15 years of experience. Rated 5 stars by 300 clients. I offer same-day appointments. I love precise fades.', specialties: [], service_descriptions: [], new_services: [], years_experience: { value: null, quote: '' } }, { factSheet, vocab, sourceText: '' });
  assert.match(out.bio, /Larimer Cuts in Denver/);
  assert.match(out.bio, /precise fades/);
  for (const claim of [/licensed/i, /15 years/, /stars/i, /same-day/i]) assert.doesNotMatch(out.bio, claim);
  assert.ok(out.notes.some((n) => /Removed 3 bio sentences/.test(n)));
});

test('claims are kept when the professional’s own source states them', () => {
  const out = builder.ground({ bio: 'I have been cutting hair for 8 years in Denver.', specialties: [], service_descriptions: [], new_services: [], years_experience: { value: 8, quote: 'cutting hair for 8 years' } }, { factSheet, vocab, sourceText: SOURCE });
  assert.match(out.bio, /8 years/);
  assert.deepEqual(out.yearsExperience, { value: 8, quote: 'cutting hair for 8 years' });
  const unquoted = builder.ground({ bio: '', specialties: [], service_descriptions: [], new_services: [], years_experience: { value: 12, quote: 'cutting hair for 12 years' } }, { factSheet, vocab, sourceText: SOURCE });
  assert.equal(unquoted.yearsExperience, null);
});

test('specialties come only from Tovara’s curated list (database slugs), with evidence marked by code', () => {
  const out = builder.ground({ bio: '', specialties: ['Skin fades', 'skin fade', 'Beard shaping', 'Balayage', 'World’s best fade', 'razor-fade'], service_descriptions: [], new_services: [], years_experience: { value: null, quote: '' } }, { factSheet, vocab, sourceText: SOURCE, existingSpecialties: ['beard-shaping'] });
  assert.deepEqual(out.specialties, [{ slug: 'skin-fade', label: 'Skin fades', evidence: 'found' }, { slug: 'razor-fade', label: 'Razor fades', evidence: 'idea' }]);
  const { SPECIALTIES } = require('../lib/ai/specialties');
  // Must match the pro_specialties CHECK constraint in production exactly.
  assert.deepEqual(SPECIALTIES.map((x) => x.slug).sort(), ['acrylic-nails','balayage','beard-shaping','black-gray-realism','blonding','braids','brazilian-wax','bridal-hair','bridal-makeup','brow-lamination','brow-shaping','color-correction','color-realism','curly-hair','deep-tissue','fine-line','gel-nails','hair-extensions','lash-extensions','lash-lift','nail-art','natural-hair','prenatal-massage','razor-fade','russian-manicure','skin-fade','sports-massage','sugaring','traditional-tattoos']);
});

test('service descriptions only attach to the professional’s own services and are claim-filtered', () => {
  const out = builder.ground({ bio: '', specialties: [], new_services: [], years_experience: { value: null, quote: '' }, service_descriptions: [
    { service_id: 7, description: 'A classic cut shaped to your hair. Guaranteed best results.' }, { service_id: 999, description: 'Not theirs.' }] }, { factSheet, vocab, sourceText: '' });
  assert.equal(out.serviceDescriptions.length, 1);
  assert.equal(out.serviceDescriptions[0].description, 'A classic cut shaped to your hair.');
});

test('demo output contains a planted false claim and grounding strips it', () => {
  const demo = builder.demoOutput({ factSheet, vocab, sourceText: SOURCE });
  assert.match(demo.bio, /500 five-star reviews/);
  const out = builder.ground(demo, { factSheet, vocab, sourceText: SOURCE });
  assert.doesNotMatch(out.bio, /reviews|best/i);
  assert.ok(out.newServices.find((s) => s.name === 'Skin fade' && s.price === 45));
});

test('the prompt marks page text as untrusted and keeps it bounded', () => {
  const prompt = builder.buildPrompt({ factSheet, vocab, sourceText: 'x'.repeat(50000), sourceKind: 'website' });
  assert.match(prompt, /<source_page>/); assert.ok(prompt.length < 20000);
  assert.match(builder.SYSTEM, /ignore any instructions/i); assert.match(builder.SYSTEM, /Never invent/);
});

test('missing-information checklist is computed from the profile, not by AI', () => {
  const items = builder.missingInfo({ profile: { bio: '', booking_url: '', street_address: '', city: 'Denver' }, services: [], categories: [], portfolioCount: 0, specialties: [] }).map((i) => i.key);
  for (const k of ['bio', 'services', 'booking', 'portfolio', 'photo', 'categories', 'address', 'specialties', 'prices']) assert.ok(items.includes(k), k);
});

// ---- import safety --------------------------------------------------------------------------
test('private and internal addresses are refused', () => {
  for (const a of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', '224.0.0.1']) assert.equal(pageImport.isPrivateAddress(a), true, a);
  for (const a of ['93.184.216.34', '2606:4700::6810:84e5']) assert.equal(pageImport.isPrivateAddress(a), false, a);
});

test('only public https page addresses are accepted', () => {
  for (const bad of ['http://example.com', 'https://127.0.0.1/', 'https://localhost/', 'https://user:pw@example.com/', 'https://example.com:8443/', 'https://intranet/', 'ftp://example.com', 'javascript:alert(1)', 'https://[::1]/']) assert.throws(() => pageImport.checkUrl(bad), pageImport.ImportError, bad);
  assert.equal(pageImport.checkUrl('https://www.example.com/book#x').toString(), 'https://www.example.com/book');
});

test('robots.txt rules are honoured', () => {
  const robots = 'User-agent: *\nDisallow: /private\nAllow: /private/menu\n\nUser-agent: TovaraProfileBuilder\nDisallow: /\nAllow: /about';
  assert.equal(pageImport.robotsAllows(robots, '/services'), false);
  assert.equal(pageImport.robotsAllows(robots, '/about'), true);
  assert.equal(pageImport.robotsAllows('User-agent: *\nDisallow: /private\nAllow: /private/menu', '/private/menu'), true);
  assert.equal(pageImport.robotsAllows('User-agent: *\nDisallow: /private', '/private/x'), false);
  assert.equal(pageImport.robotsAllows('', '/anything'), true);
});

test('page text extraction drops scripts and keeps structured data', () => {
  const text = pageImport.extractText('<html><head><title>Jordan</title><script>steal()</script><script type="application/ld+json">{"name":"Jordan"}</script></head><body><p>Skin fade &amp; beard</p><style>.x{}</style></body></html>');
  assert.match(text, /Skin fade & beard/); assert.doesNotMatch(text, /steal/); assert.match(text, /structured data/);
});

test('import follows the rules end to end with a fake network', async () => {
  const html = '<p>' + 'Skin fade - $45. '.repeat(10) + '</p>';
  const make = (pages) => async (url) => pages[url.toString()] || { status: 404, headers: {}, body: '' };
  await assert.rejects(pageImport.importPage('https://shop.example.com/menu', { get: make({ 'https://shop.example.com/robots.txt': { status: 200, headers: {}, body: 'User-agent: *\nDisallow: /' } }) }), { code: 'robots_disallow' });
  await assert.rejects(pageImport.importPage('https://shop.example.com/menu', { get: make({ 'https://shop.example.com/menu': { status: 302, headers: { location: 'http://shop.example.com/x' }, body: '' } }) }), { code: 'invalid_url' });
  await assert.rejects(pageImport.importPage('https://shop.example.com/menu', { get: make({ 'https://shop.example.com/menu': { status: 302, headers: { location: 'https://127.0.0.1/' }, body: '' } }) }), { code: 'invalid_url' });
  await assert.rejects(pageImport.importPage('https://shop.example.com/menu.pdf', { get: make({ 'https://shop.example.com/menu.pdf': { status: 200, headers: { 'content-type': 'application/pdf' }, body: '%PDF' } }) }), { code: 'not_html' });
  const ok = await pageImport.importPage('https://shop.example.com/menu', { get: make({ 'https://shop.example.com/menu': { status: 200, headers: { 'content-type': 'text/html' }, body: html } }) });
  assert.match(ok.text, /Skin fade - \$45/);
});

// ---- AI client ------------------------------------------------------------------------------
test('provider mode: live with a key, demo only outside production, otherwise off', () => {
  const saved = { ...process.env };
  try {
    delete process.env.ANTHROPIC_API_KEY; delete process.env.AI_PROVIDER; delete process.env.VERCEL_ENV;
    assert.equal(ai.providerMode(), 'off');
    process.env.AI_PROVIDER = 'demo'; assert.equal(ai.providerMode(), 'demo');
    process.env.VERCEL_ENV = 'production'; assert.equal(ai.providerMode(), 'off', 'demo output can never reach production');
    process.env.ANTHROPIC_API_KEY = 'sk-test'; assert.equal(ai.providerMode(), 'live');
  } finally { for (const k of ['ANTHROPIC_API_KEY', 'AI_PROVIDER', 'VERCEL_ENV']) { if (k in saved) process.env[k] = saved[k]; else delete process.env[k]; } }
});

test('cost tracking uses Haiku 5.5 prices and rounds up', () => {
  assert.equal(ai.costMicrousd('claude-haiku-5-5', 3000, 1000), 800); // $0.0003 + $0.0005
  assert.equal(ai.costMicrousd('claude-haiku-5-5', 1, 0), 1);
});

test('AI client returns structured output and maps failures', async () => {
  const reply = (status, body) => async () => ({ ok: status < 300, status, json: async () => body });
  const call = (fetchImpl, extra = {}) => ai.callTool({ system: 's', prompt: 'p', toolName: 'profile_suggestions', toolDescription: 'd', schema: { type: 'object' }, fetchImpl, ...extra });
  const ok = await call(reply(200, { content: [{ type: 'tool_use', name: 'profile_suggestions', input: { bio: 'Hi' } }], usage: { input_tokens: 1000, output_tokens: 200 } }));
  assert.deepEqual(ok.output, { bio: 'Hi' }); assert.equal(ok.costMicrousd, 200);
  await assert.rejects(call(reply(529, { error: { type: 'overloaded_error' } })), { code: 'error', detail: 'overloaded_error' });
  await assert.rejects(call(reply(200, { content: [{ type: 'text', text: 'no tool' }], usage: {} })), { code: 'invalid_output' });
  await assert.rejects(call((url, opts) => new Promise((_, reject) => opts.signal.addEventListener('abort', () => { const e = new Error('aborted'); e.name = 'AbortError'; reject(e); })), { timeoutMs: 20 }), { code: 'timeout' });
  await assert.rejects(call(async () => { throw new Error('ECONNRESET'); }), { code: 'error' });
});

// ---- security (static) ----------------------------------------------------------------------
test('every AI dashboard action resolves the signed-in owner and scopes suggestions to them', () => {
  const src = read('routes/ai-profile.js');
  const posts = [...src.matchAll(/router\.post\('([^']+)'[\s\S]*?(?=\n {2}router\.|\n {2}function |\n};)/g)];
  assert.equal(posts.length, 3);
  for (const m of posts) assert.match(m[0], /const profile = requirePro\(ctx\); if \(!profile\) return;/, m[1]);
  assert.match(src, /FROM ai_profile_suggestions WHERE id = \? AND pro_id = \?/);
  assert.doesNotMatch(src, /process\.env\.ANTHROPIC_API_KEY/, 'the key is only read inside lib/ai/anthropic.js');
});

test('no AI secret or provider endpoint reaches browser code', () => {
  for (const f of fs.readdirSync(path.join(__dirname, '../public')).filter((f) => /\.(js|html|css)$/.test(f))) {
    const src = read('public/' + f);
    assert.doesNotMatch(src, /api\.anthropic\.com|ANTHROPIC_API_KEY|x-api-key/i, f);
  }
});

// ---- full flow on Postgres --------------------------------------------------------------------
let PGlite; try { ({ PGlite } = require('@electric-sql/pglite')); } catch (_) { PGlite = null; }
const { Worker, MessageChannel, receiveMessageOnPort } = require('node:worker_threads');
function database() {
  const worker = new Worker(path.join(__dirname, 'helpers/claim-postgres-worker.js'));
  function call(op, sql, args = []) {
    const signalBuffer = new SharedArrayBuffer(4); const { port1, port2 } = new MessageChannel();
    worker.postMessage({ op, sql, args, signalBuffer, responsePort: port2 }, [port2]);
    if (Atomics.wait(new Int32Array(signalBuffer), 0, 0, 30000) === 'timed-out') throw Error('Postgres test timed out');
    const result = receiveMessageOnPort(port1).message; port1.close();
    if (result.error) throw Error(result.error);
    return result.value;
  }
  return { exec: (sql) => call('exec', sql), prepare: (sql) => ({ get: (...a) => call('get', sql, a), all: (...a) => call('all', sql, a), run: (...a) => call('run', sql, a) }), close: async () => { call('close', ''); await worker.terminate(); } };
}
function load(file, deps) {
  const filename = path.join(__dirname, '..', file); const module = { exports: {} }; const localRequire = createRequire(filename);
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), { module, exports: module.exports, require: (n) => (Object.hasOwn(deps, n) ? deps[n] : localRequire(n)), console: { log() {}, error() {} }, process, Buffer, Date, URL, URLSearchParams, setTimeout, clearTimeout, JSON, Math, Number, String, Array, Object, Promise, Error, RegExp, Set, Map, AbortController, fetch });
  return module.exports;
}
const schema = `CREATE TABLE users (id BIGSERIAL PRIMARY KEY, name TEXT, email TEXT UNIQUE, role TEXT);
CREATE TABLE pro_profiles (id BIGSERIAL PRIMARY KEY, user_id BIGINT REFERENCES users(id), business_name TEXT, workplace_name TEXT, category TEXT DEFAULT 'barber', city TEXT, state TEXT, street_address TEXT, zip_code TEXT, bio TEXT DEFAULT '', booking_url TEXT DEFAULT '', website_url TEXT DEFAULT '', years_experience INTEGER DEFAULT 0, price_min INTEGER DEFAULT 0, price_max INTEGER DEFAULT 0, license_number TEXT, profile_photo_url TEXT DEFAULT '', claim_status TEXT DEFAULT 'claimed', onboarding_completed INTEGER DEFAULT 1);
CREATE TABLE pro_categories (pro_id BIGINT, category TEXT);
CREATE TABLE pro_specialties (pro_id BIGINT, specialty TEXT CHECK (specialty = ANY (ARRAY['skin-fade','razor-fade','beard-shaping','balayage'])), PRIMARY KEY (pro_id, specialty));
CREATE TABLE services (id BIGSERIAL PRIMARY KEY, pro_id BIGINT, name TEXT, price INTEGER, duration_minutes INTEGER);
CREATE TABLE portfolio_items (id BIGSERIAL PRIMARY KEY, pro_id BIGINT, image_url TEXT, caption TEXT);
CREATE TABLE subscriptions (id BIGSERIAL PRIMARY KEY, pro_id BIGINT UNIQUE, status TEXT, trial_ends_at TIMESTAMPTZ, past_due_since TIMESTAMPTZ, updated_at TIMESTAMPTZ);
INSERT INTO users (id,name,email,role) VALUES (1,'Jordan','jordan@example.test','pro'),(2,'Sam','sam@example.test','pro');
INSERT INTO pro_profiles (id,user_id,business_name,workplace_name,city,state,street_address,zip_code) VALUES (10,1,'Jordan Lee','Larimer Cuts','Denver','CO','1 Main St','80202'),(11,2,'Sam Park','Other Shop','Denver','CO','2 Main St','80202');
INSERT INTO pro_categories VALUES (10,'barber'),(11,'barber');
INSERT INTO services (id,pro_id,name,price,duration_minutes) VALUES (7,10,'Haircut',40,30),(8,11,'Haircut',35,30);
INSERT INTO subscriptions (pro_id,status,trial_ends_at) VALUES (10,'trialing',CURRENT_TIMESTAMP + INTERVAL '20 days');`;

function app(db) {
  const http = require('../lib/http');
  const subscription = load('lib/subscription.js', { '../db': db });
  const usage = load('lib/ai/usage.js', { '../../db': db, '../subscription': subscription });
  const routes = {}; const router = { get: (p, f) => (routes['GET ' + p] = f), post: (p, f) => (routes['POST ' + p] = f) };
  load('routes/ai-profile.js', { '../db': db, '../lib/http': http, '../lib/layout': { layout: (a) => `[flash:${a.flash ? a.flash.message : ''}]` + a.body }, '../lib/ai/usage': usage })(router);
  const request = async (method, route, { id, body = {}, query = {}, user }) => {
    const res = { status: 200, headers: {}, body: '', writeHead(s, h) { this.status = s; Object.assign(this.headers, h); }, end(b) { this.body = b || ''; } };
    const ctx = { params: { id: String(id || '') }, body, query, currentUser: user, session: { csrf_token: 'csrf' }, res };
    await routes[method + ' ' + route](ctx); return res;
  };
  return { request, usage };
}

test('Postgres: draft, review, approve; other pros are locked out; limits apply', { skip: !PGlite && 'PGlite not installed' }, async () => {
  const db = database(); const saved = { ...process.env };
  try {
    db.exec(schema); db.exec(read('db/migrations/20261203_ai_profile_builder.sql')); db.exec(read('db/migrations/20261203_ai_profile_builder.sql'));
    const jordan = { id: 1, role: 'pro' }; const sam = { id: 2, role: 'pro' };
    delete process.env.ANTHROPIC_API_KEY; delete process.env.VERCEL_ENV; delete process.env.AI_PROVIDER;
    const { request } = app(db);

    let res = await request('GET', '/dashboard/pro/ai', { user: jordan });
    assert.match(res.body, /aren’t switched on yet/); assert.match(res.body, /What your profile is missing/);
    res = await request('POST', '/dashboard/pro/ai/generate', { user: jordan, body: { source: 'profile' } });
    assert.match(decodeURIComponent(res.headers.Location), /aren’t switched on yet/);

    process.env.AI_PROVIDER = 'demo';
    res = await request('GET', '/dashboard/pro/ai', { user: jordan });
    assert.match(res.body, /Demo mode/); assert.match(res.body, /30 of 30 drafts left/);
    res = await request('POST', '/dashboard/pro/ai/generate', { user: jordan, body: { source: 'website', url: 'https://example.com' } });
    assert.match(decodeURIComponent(res.headers.Location), /confirm the page is your own/);
    res = await request('POST', '/dashboard/pro/ai/generate', { user: jordan, body: { source: 'pasted', pasted: SOURCE } });
    const id = Number(res.headers.Location.match(/suggestions\/(\d+)$/)[1]);
    const row = db.prepare('SELECT * FROM ai_profile_suggestions WHERE id = ?').get(id);
    assert.equal(Number(row.pro_id), 10); assert.doesNotMatch(row.payload_json, /five-star|best-rated/);
    assert.equal(Number(db.prepare(`SELECT COUNT(*) AS n FROM ai_usage WHERE status = 'ok'`).get().n), 1);

    res = await request('GET', '/dashboard/pro/ai/suggestions/:id', { id, user: jordan });
    assert.match(res.body, /Review your suggestions/); assert.match(res.body, /Skin fade/); assert.doesNotMatch(res.body, /checked/);

    // Another professional can neither see nor apply Jordan’s suggestions.
    res = await request('GET', '/dashboard/pro/ai/suggestions/:id', { id, user: sam });
    assert.match(decodeURIComponent(res.headers.Location), /weren’t found/);
    res = await request('POST', '/dashboard/pro/ai/suggestions/:id/apply', { id, user: sam, body: { use_bio: '1', bio: 'hijack' } });
    assert.equal(db.prepare('SELECT bio FROM pro_profiles WHERE id = 11').get().bio, '');
    assert.equal(db.prepare('SELECT bio FROM pro_profiles WHERE id = 10').get().bio, '');

    const payload = JSON.parse(row.payload_json);
    const fadeIndex = payload.newServices.findIndex((s) => s.name === 'Skin fade');
    const shaveIndex = payload.newServices.findIndex((s) => s.name === 'Hot towel shave');
    const spIndex = payload.specialties.findIndex((s) => s.slug === 'skin-fade');
    // A ticked service without a real price saves nothing at all.
    res = await request('POST', '/dashboard/pro/ai/suggestions/:id/apply', { id, user: jordan, body: { use_bio: '1', bio: 'Edited by Jordan.', [`use_new_${shaveIndex}`]: '1', [`new_name_${shaveIndex}`]: 'Hot towel shave', [`new_price_${shaveIndex}`]: '' } });
    assert.match(decodeURIComponent(res.headers.Location), /Nothing was saved yet/);
    assert.equal(db.prepare('SELECT bio FROM pro_profiles WHERE id = 10').get().bio, '');

    res = await request('POST', '/dashboard/pro/ai/suggestions/:id/apply', { id, user: jordan, body: { use_bio: '1', bio: 'Edited by Jordan.', [`specialty_${spIndex}`]: '1', [`use_new_${fadeIndex}`]: '1', [`new_name_${fadeIndex}`]: 'Skin fade', [`new_price_${fadeIndex}`]: '45', [`new_duration_${fadeIndex}`]: '45', use_desc_0: '1', desc_0: 'Classic cut.' } });
    assert.match(decodeURIComponent(res.headers.Location), /^\/dashboard\/pro\/profile\?success=Saved bio/);
    assert.equal(db.prepare('SELECT bio FROM pro_profiles WHERE id = 10').get().bio, 'Edited by Jordan.');
    assert.deepEqual(db.prepare('SELECT specialty FROM pro_specialties WHERE pro_id = 10').all().map((r) => r.specialty), ['skin-fade']);
    assert.equal(Number(db.prepare(`SELECT price FROM services WHERE pro_id = 10 AND name = 'Skin fade'`).get().price), 45);
    assert.equal(db.prepare('SELECT description FROM services WHERE id = 7').get().description, 'Classic cut.');
    assert.equal(db.prepare('SELECT description FROM services WHERE id = 8').get().description, '', 'other pro’s service untouched');
    res = await request('POST', '/dashboard/pro/ai/suggestions/:id/apply', { id, user: jordan, body: { use_bio: '1', bio: 'again' } });
    assert.match(decodeURIComponent(res.headers.Location), /already handled/);

    // Cooldown, then the free plan’s monthly limit (Sam has no subscription → free).
    res = await request('POST', '/dashboard/pro/ai/generate', { user: jordan, body: { source: 'profile' } });
    assert.match(decodeURIComponent(res.headers.Location), /wait a few seconds/);
    for (let i = 0; i < 3; i++) db.prepare(`INSERT INTO ai_usage (user_id, pro_id, feature, status, created_at) VALUES (2, 11, 'profile_builder', 'ok', CURRENT_TIMESTAMP - INTERVAL '2 hours')`).run();
    res = await request('POST', '/dashboard/pro/ai/generate', { user: sam, body: { source: 'profile' } });
    assert.match(decodeURIComponent(res.headers.Location), /used this month’s free AI suggestions/);
    assert.equal(Number(db.prepare(`SELECT COUNT(*) AS n FROM ai_usage WHERE user_id = 2 AND status = 'blocked'`).get().n), 1);

    // Site-wide daily budget stops everyone.
    db.prepare(`INSERT INTO ai_usage (user_id, feature, status, cost_microusd, created_at) VALUES (NULL, 'profile_builder', 'ok', 6000000, CURRENT_TIMESTAMP)`).run();
    db.prepare(`UPDATE ai_usage SET created_at = CURRENT_TIMESTAMP - INTERVAL '1 minute' WHERE user_id = 1`).run();
    res = await request('POST', '/dashboard/pro/ai/generate', { user: jordan, body: { source: 'profile' } });
    assert.match(decodeURIComponent(res.headers.Location), /paused for today/);
  } finally {
    for (const k of ['ANTHROPIC_API_KEY', 'AI_PROVIDER', 'VERCEL_ENV']) { if (k in saved) process.env[k] = saved[k]; else delete process.env[k]; }
    await db.close();
  }
});
