'use strict';
// My Business (Dec 2026): login landing for verified business owners, safe return paths, the console
// navigation and business switcher, and that every owner route still checks ownership first.
// Database-backed ownership checks (another owner's shop → 403, staff → 403) live in business-profile.test.js.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

// Stub database: owners table keyed by user id; can be told to fail.
const owners = new Set([1, 7]);
let failLookups = false;
const fakeDb = {
  prepare(sql) {
    return {
      get: (...args) => {
        if (failLookups) throw new Error('db down');
        if (/FROM shops WHERE owner_user_id = \? AND claim_status = 'claimed'/.test(sql)) return owners.has(Number(args[0])) ? { ok: 1 } : undefined;
        return undefined;
      },
      all: () => [], run: () => ({ changes: 0 }),
    };
  },
  exec() {},
};
require.cache[require.resolve(path.join(root, 'db'))] = { id: 'db', filename: 'db', loaded: true, exports: fakeDb };
const { homeFor, safeNext } = require(path.join(root, 'lib/landing'));
const View = require(path.join(root, 'lib/shop-dashboard-view'));
const BC = require(path.join(root, 'lib/business-console'));

test('verified business owners land on My Business; others keep their dashboards', () => {
  assert.equal(homeFor({ id: 1, role: 'customer' }), '/dashboard/shop');
  assert.equal(homeFor({ id: 7, role: 'pro' }), '/dashboard/shop', 'an owner who is also a professional lands on My Business');
  assert.equal(homeFor({ id: 2, role: 'pro' }), '/dashboard/pro');
  assert.equal(homeFor({ id: 3, role: 'customer' }), '/dashboard/customer');
  failLookups = true;
  try {
    assert.equal(homeFor({ id: 1, role: 'pro' }), '/dashboard/pro', 'a failed lookup never blocks sign-in');
    assert.equal(homeFor({ id: 1, role: 'customer' }), '/dashboard/customer');
  } finally { failLookups = false; }
});

test('only same-site return paths are honored after sign-in', () => {
  assert.equal(safeNext('/dashboard/shop?shop=10&tab=team'), '/dashboard/shop?shop=10&tab=team');
  assert.equal(safeNext('/search?q=barber#top'), '/search?q=barber#top');
  for (const bad of ['//evil.example', '/\\evil.example', 'https://evil.example', '/%0d%0aSet-Cookie:x', '/login', '/logout', '/signup?x=1', '/reset-password?token=a', 'javascript:alert(1)', '', '/x\u0000y']) {
    const out = safeNext(bad);
    assert.ok(out === '' || (out.startsWith('/') && !out.startsWith('//') && !/^\/(login|logout|signup|reset-password)/.test(out)), `${JSON.stringify(bad)} → ${out}`);
  }
  assert.equal(safeNext('//evil.example'), '');
  assert.equal(safeNext('/\\evil.example'), '');
  assert.equal(safeNext('/login?next=/admin'), '');
});

test('sign-in, Google sign-in and the header all use the same landing rules', () => {
  const auth = read('routes/auth.js');
  const login = auth.slice(auth.indexOf("router.post('/login'"), auth.indexOf("router.get('/forgot-password'"));
  assert.match(login, /safeNext\(next\)/);
  assert.match(login, /homeFor\(user\)/);
  assert.doesNotMatch(auth, /role === 'pro' \? '\/dashboard\/pro' : '\/dashboard\/customer'/);
  assert.match(read('routes/google.js'), /homeFor\(user\)/);
  assert.match(read('lib/layout.js'), /ownsShop \? '\/dashboard\/shop'/);
});

test('every My Business route checks ownership before anything else', () => {
  const src = read('routes/shop-profile-routes.js');
  let n = 0;
  for (const [, , route, first] of src.matchAll(/router\.(get|post)\('(\/dashboard\/shop[^']*)', async \(ctx\) => \{\n\s*(.*)/g)) {
    n++;
    assert.match(first, /owner\(ctx|sponsorshipEnabled\(\)/, route);
  }
  assert.ok(n >= 18, `found ${n} owner routes`);
  // A shop id the account does not own is refused, never swapped for one it does own.
  assert.match(src, /Number\(asked\) !== Number\(shop\.id\)/);
});

// ---- rendering ------------------------------------------------------------------------------------------
const shopA = { id: 10, name: 'Fixture Barbers', city: 'Denver', state: 'CO', neighborhood: 'Wash Park', logo_url: '', profile_published_at: null, booking_url: 'https://book.example', hours: {}, social_links: {}, specialties: [], amenities: [] };
const shopB = { id: 11, name: 'Second Studio', city: 'Littleton', state: 'CO', logo_url: '' };
const series = Array.from({ length: 30 }, (_, i) => ({ day: `2026-11-${String((i % 28) + 1).padStart(2, '0')}`, views: i % 4, clicks: i % 2 }));
function data(extra = {}) {
  return {
    csrf: 'csrf', profile: { categories: ['barber'], services: [], photos: [], team: [] },
    team: [{ id: 5, status: 'requested', pro_id: 3, business_name: 'Req Pro', invited_at: new Date() }, { id: 9, status: 'accepted', pro_id: 4, business_name: 'Team Pro' }],
    pendingInvites: 1, completion: { percent: 30, items: [{ key: 'basics', label: 'Add address', done: true }, { key: 'logo', label: 'Upload your logo', done: false }], next: [{ key: 'logo', step: 2 }] },
    suggestedStep: 2, sponsorship: false, inviteLinks: [], user: { name: 'Matt Owner', email: 'owner@example.com', role: 'customer' }, pro: null,
    analytics: { ok: true, views30: 12, clicks30: 3, views7: 4, clicks7: 1, viewsAll: 20, clicksAll: 5, firstAt: new Date('2026-11-25'), series },
    activity: [{ at: new Date(), icon: 'eye', text: 'Page published' }], flags: {},
    reviews: { ok: true, rows: [{ rating: 5, comment: 'Great fade', created_at: new Date(), pro_name: 'Team Pro', first_name: 'Ann' }], summary: [{ pro_id: 4, n: 1, avg: 5 }] },
    ...extra,
  };
}

test('My Business has the brief’s sections, in order, and every tab renders cleanly', () => {
  assert.deepEqual(BC.NAV.map((s) => s.label), ['Overview', 'My Business Profile', 'Calendar', 'My Team', 'Recruiting', 'Analytics', 'AI Assistant', 'Settings']);
  // Calendar appears only for scheduler pilot locations.
  assert.doesNotMatch(View.page({ shop: shopA, shops: [shopA], tab: 'overview', step: null, data: data() }), />Calendar</);
  assert.match(View.page({ shop: shopA, shops: [shopA], tab: 'overview', step: null, data: { ...data(), scheduler: true } }), /href="\/dashboard\/schedule\?shop=\d+"/);
  for (const tab of BC.TAB_KEYS) {
    const html = View.page({ shop: shopA, shops: [shopA], tab, step: null, data: data() });
    assert.doesNotMatch(html, /undefined|NaN|\[object Object\]/, tab);
    assert.match(html, /class="ta-sidebar"/, tab);
    assert.equal((html.match(/aria-current="page"/g) || []).length, 1, `${tab} marks exactly one nav item`);
    assert.match(html, /noindex,nofollow/);
    for (const k of BC.TAB_KEYS) assert.ok(html.includes(BC.link(shopA, k).replace(/&/g, '&')), `${tab} links to ${k}`);
  }
  const overview = View.page({ shop: shopA, shops: [shopA], tab: 'overview', step: null, data: data() });
  for (const s of ['Fixture Barbers', 'Profile views', 'Booking-link clicks', 'Team members', 'Profile status', 'Profile strength', 'Not published', 'Manage your business', 'no subscription for businesses']) assert.ok(overview.includes(s), s);
  const setup = View.page({ shop: shopA, shops: [shopA], tab: 'overview', step: 3, data: data() });
  assert.match(setup, /Set up Fixture Barbers/);
});

test('the switcher lists only the businesses passed in, and keeps the current section', () => {
  const single = View.page({ shop: shopA, shops: [shopA], tab: 'team', step: null, data: data() });
  assert.match(single, /tb-switch-single/);
  assert.doesNotMatch(single, /Your businesses/);
  const multi = View.page({ shop: shopA, shops: [shopA, shopB], tab: 'team', step: null, data: data() });
  assert.match(multi, /Your businesses \(2\)/);
  assert.match(multi, /href="\/dashboard\/shop\?shop=11&tab=team"/);
  assert.match(multi, /href="\/dashboard\/shop\?shop=10&tab=team" aria-current="true"/);
  assert.doesNotMatch(multi, /shop=20/);
});

test('distinct navigation: pro and admin links appear only for those accounts', () => {
  const plain = View.page({ shop: shopA, shops: [shopA], tab: 'overview', step: null, data: data() });
  assert.doesNotMatch(plain, /href="\/admin"/);
  assert.doesNotMatch(plain, /Switch to pro dashboard/);
  assert.match(plain, /href="\/dashboard\/customer"/, 'customer-role owners can reach their saved professionals');
  const both = View.page({ shop: shopA, shops: [shopA], tab: 'overview', step: null, data: data({ pro: { id: 3, business_name: 'Me' }, admin: true, user: { name: 'M', email: 'm@example.com', role: 'pro' } }) });
  assert.match(both, /href="\/admin"/);
  assert.match(both, /Switch to pro dashboard/);
  assert.doesNotMatch(both, /href="\/dashboard\/customer"/);
});

test('reviews show real team reviews with first names only; AI page claims nothing', () => {
  const html = View.page({ shop: shopA, shops: [shopA], tab: 'reviews', step: null, data: data() });
  assert.match(html, /Great fade/); assert.match(html, /Ann/);
  assert.match(html, /doesn’t collect reviews for business pages/);
  const none = View.page({ shop: shopA, shops: [shopA], tab: 'reviews', step: null, data: data({ team: [] }) });
  assert.match(none, /No team members yet/);
  const ai = View.page({ shop: shopA, shops: [shopA], tab: 'ai', step: null, data: data() });
  assert.doesNotMatch(ai, /href="\/dashboard\/(pro|shop)\/ai/);
  const routes = read('routes/shop-profile-routes.js');
  assert.match(routes, /split_part\(trim\(COALESCE\(u\.name, ''\)\), ' ', 1\) AS first_name/);
  assert.doesNotMatch(routes.slice(routes.indexOf('function teamReviews'), routes.indexOf('function isAdmin')), /u\.email/);
});

test('metrics are never invented', () => {
  for (const f of ['lib/business-console.js', 'lib/shop-dashboard-view.js', 'lib/landing.js']) assert.doesNotMatch(read(f), /Math\.random/, f);
  const down = View.page({ shop: shopA, shops: [shopA], tab: 'overview', step: null, data: data({ analytics: { ok: false, series: [] } }) });
  assert.match(down, /Unavailable right now/);
  assert.doesNotMatch(down, />12</);
});

test('My Team page: invited professionals by name, email invitations by address, every action owner-scoped', () => {
  const team = [
    { id: 1, status: 'accepted', pro_id: 4, business_name: 'Team Pro', category: 'barber', title: 'Senior', accepted_at: new Date() },
    { id: 2, status: 'pending', pro_id: 7, business_name: 'Invited Pro', email: '', invited_at: new Date(), expires_at: new Date(Date.now() + 864e5) },
    { id: 4, status: 'declined', email: 'typed@example.com', ended_at: new Date() },
    { id: 5, status: 'left', pro_id: 8, business_name: 'Gone Pro', ended_at: new Date() },
  ];
  const html = View.page({ shop: shopA, shops: [shopA], tab: 'team', step: null, data: data({ team, memberProfiles: { 4: { missing: ['bio', 'services'] } }, listed: [{ id: 11, business_name: 'Listed One', has_account: false }] }) });
  for (const s of ['Team Pro', 'value="Senior"', 'Missing: bio, services', 'Invited Pro', 'Tovara professional', 'Declined', 'Left your team on', 'Listed One', 'Copy claim page', 'Invite a Tovara professional', 'Invite by email']) assert.ok(html.includes(s), s);
  for (const action of html.matchAll(/action="(\/dashboard\/shop\/[^"]+)"/g)) assert.ok(!/\?/.test(action[1]), action[1]);
  const forms = [...html.matchAll(/<form([^>]*method="POST"[^>]*)>([\s\S]*?)<\/form>/g)].filter((f) => !/action="\/logout"/.test(f[1])).map((f) => [f[0], f[2]]);
  assert.ok(forms.length >= 5, String(forms.length));
  for (const f of forms) assert.match(f[1], /name="shop" value="10"/, 'every write names the business it is for');
  const src = read('lib/shop-profile.js');
  assert.match(src, /CASE WHEN m\.invited_pro_id IS NOT NULL AND m\.pro_id IS NULL THEN '' ELSE m\.email END AS email/);
  for (const fn of ['setMemberTitle', 'moveMember', 'removeMember']) assert.match(src.slice(src.indexOf(`function ${fn}`), src.indexOf(`function ${fn}`) + 600), /shop_id = \?/, fn);
});

test('My Business Profile page lists the checklist and links to the public page', () => {
  const html = View.page({ shop: { ...shopA, profile_published_at: new Date() }, shops: [shopA], tab: 'listing', step: null, data: data() });
  for (const s of ['Completion checklist', 'Upload your logo', 'Open public page', 'Preview full page', 'Details &amp; description', 'Location, hours &amp; links', 'Photos &amp; branding', 'Services &amp; pricing']) assert.ok(html.includes(s), s);
  assert.match(html, /href="\/shop\/10"/);
});

test('Recruiting: input rules, no ranking, and every query scoped to the business or the applicant', () => {
  const R = require(path.join(root, 'lib/recruiting'));
  const ok = R.parsePost({ title: '  Barber  ', specialties: ['barber', 'esthetician', 'nope'], employment_type: 'booth_rental', compensation: '$250/week' });
  assert.deepEqual(ok.specialties, ['barber', 'esthetician']); assert.equal(ok.status, 'open');
  assert.throws(() => R.parsePost({ title: 'B', specialties: ['barber'], employment_type: 'commission' }), /title/);
  assert.throws(() => R.parsePost({ title: 'Barber', specialties: [], employment_type: 'commission' }), /specialty/);
  assert.throws(() => R.parsePost({ title: 'Barber', specialties: ['barber'], employment_type: 'unpaid' }), /paid or structured/);
  assert.deepEqual(R.STATUSES, ['new', 'reviewing', 'interviewing', 'offered', 'closed']);
  const src = read('lib/recruiting.js');
  assert.doesNotMatch(src, /\b(score|rank|rating|age|gender|race|religion)\s*[:=(]/i, 'nothing scores applicants or reads protected attributes');
  assert.match(src.slice(src.indexOf('function applicationsForShop'), src.indexOf('function statusCounts')), /ORDER BY a\.created_at DESC/);
  for (const fn of ['postForShop', 'updatePost', 'setPostStatus', 'applicationForShop', 'setApplicationStatus']) assert.match(src.slice(src.indexOf(`function ${fn}`), src.indexOf(`function ${fn}`) + 700), /shop_id = \?/, fn);
  for (const fn of ['applicationForApplicant', 'withdraw']) assert.match(src.slice(src.indexOf(`function ${fn}`), src.indexOf(`function ${fn}`) + 700), /applicant_user_id = \?/, fn);
  const routes = read('routes/shop-profile-routes.js');
  for (const [, route, first] of routes.matchAll(/router\.post\('(\/dashboard\/shop\/(?:jobs|applications)[^']*)', async \(ctx\) => \{\n\s*(.*)/g)) assert.match(first, /owner\(ctx\)/, route);
  const pro = read('routes/recruiting.js');
  for (const [, route, first] of pro.matchAll(/router\.(?:get|post)\('(\/(?:dashboard\/pro|jobs\/:id\/apply)[^']*)', async \(ctx\) => \{\n\s*(.*)/g)) assert.match(first, /proOnly\(ctx/, route);
  const notify = src.slice(src.indexOf('async function notify'), src.indexOf('module.exports'));
  assert.doesNotMatch(notify, /reply_to|replyTo/, 'notices never expose a reply address');
});

test('Analytics: bounded aggregate queries only, nothing claimed beyond clicks', () => {
  const src = read('lib/business-analytics.js');
  const sqls = [...src.matchAll(/`([^`]*SELECT[^`]*)`/g)].map((m) => m[1]);
  assert.ok(sqls.length >= 3);
  for (const q of sqls.filter((x) => /FROM (shop_events|pro_events)/.test(x) && !/MIN\(created_at\)/.test(x))) {
    assert.match(q, /COUNT\(\*\)/); assert.match(q, /GROUP BY/); assert.match(q, /created_at > CURRENT_TIMESTAMP/);
    assert.match(q, /shop_id = \?|pro_id = ANY/);
  }
  const page = read('lib/business-console.js');
  const fn = page.slice(page.indexOf('function analyticsPage'), page.indexOf('// ---- Reviews'));
  assert.doesNotMatch(fn, /revenue[^<]*\$|appointments booked|bookings made/i);
  assert.match(fn, /not confirmed appointments/);
});

test('AI Assistant: off unless switched on, demo never in production, drafts need the owner', () => {
  const AIB = require(path.join(root, 'lib/business-ai'));
  const saved = { ...process.env };
  try {
    delete process.env.ANTHROPIC_API_KEY; delete process.env.AI_PROVIDER; delete process.env.BUSINESS_AI_ENABLED;
    assert.strictEqual(AIB.mode(), 'off');
    process.env.ANTHROPIC_API_KEY = 'x';
    assert.strictEqual(AIB.mode(), 'off', 'a key alone does not switch on paid business AI');
    process.env.BUSINESS_AI_ENABLED = '1';
    assert.strictEqual(AIB.mode(), 'live');
    delete process.env.ANTHROPIC_API_KEY; process.env.AI_PROVIDER = 'demo'; process.env.VERCEL_ENV = 'production';
    assert.strictEqual(AIB.mode(), 'off', 'demo output never reaches production');
    process.env.VERCEL_ENV = 'preview';
    assert.strictEqual(AIB.mode(), 'demo');
  } finally { for (const k of ['ANTHROPIC_API_KEY', 'AI_PROVIDER', 'BUSINESS_AI_ENABLED', 'VERCEL_ENV']) { if (k in saved) process.env[k] = saved[k]; else delete process.env[k]; } }

  // Numbers that are not in the facts are flagged.
  assert.deepStrictEqual(AIB.ungroundedNumbers('Over 500 happy clients and 12 views', { views: 12 }), ['500']);
  // The model is told not to invent the things the brief lists.
  for (const w of ['customer counts', 'bookings', 'revenue', 'licenses', 'qualifications']) assert.match(AIB.SYSTEM, new RegExp(w));
  // Facts never include email addresses or contact details of team members.
  const f = AIB.facts({ name: 'A', city: 'Denver', state: 'CO', hours: {} }, { profile: { categories: [], services: [], photos: [] }, team: [{ status: 'accepted', business_name: 'Ann', email: 'ann@example.com' }], completion: { next: [] }, analytics: { ok: false } });
  assert.doesNotMatch(JSON.stringify(f), /@/);

  const src = read('lib/business-ai.js');
  // Only description drafts change the page, only the description column, only for the claimed owner.
  assert.match(src, /kind = 'description' AND status = 'pending'/);
  assert.match(src, /UPDATE shops SET description = \?[^"]*WHERE id = \? AND owner_user_id = \? AND claim_status = 'claimed'/);
  assert.strictEqual((src.match(/UPDATE shops/g) || []).length, 1);
  // Every draft query is scoped to the business.
  for (const q of src.match(/business_ai_drafts[^`"]*/g) || []) if (/WHERE/.test(q)) assert.match(q, /shop_id = \?/);

  const routes = read('routes/shop-profile-routes.js');
  for (const r of ['/dashboard/shop/ai/run', '/dashboard/shop/ai/drafts/:id/apply', '/dashboard/shop/ai/drafts/:id/dismiss']) {
    const at = routes.indexOf(`router.post('${r}'`); assert.ok(at > 0, r);
    assert.match(routes.slice(at, at + 200), /const o = owner\(ctx\); if \(!o\) return;/);
  }

  const off = View.page({ shop: shopA, shops: [shopA], tab: 'ai', step: null, data: data({ ai: { mode: 'off', drafts: [] } }) });
  assert.match(off, /isn’t switched on yet/); assert.doesNotMatch(off, /\/dashboard\/shop\/ai\/run/);
  const demo = View.page({ shop: shopA, shops: [shopA], tab: 'ai', step: null, data: data({ ai: { mode: 'demo', allowance: { allowed: true, used: 1, limit: 20 }, drafts: [
    { id: 9, kind: 'description', provider: 'demo', input_topic: '', output_json: { draft: 'Hello there, a draft.' }, flagged: '500', status: 'pending', created_at: new Date() },
    { id: 8, kind: 'captions', provider: 'demo', input_topic: 'new hours', output_json: { captions: [{ channel: 'Instagram', text: 'See us {{LINK}}' }] }, flagged: '', status: 'pending', created_at: new Date() },
  ] } }) });
  assert.match(demo, /Preview mode/); assert.match(demo, /not real AI output/);
  assert.match(demo, /action="\/dashboard\/shop\/ai\/drafts\/9\/apply"/);
  assert.match(demo, /Check these numbers/);
  assert.match(demo, /\/shop\/\d+"?/); assert.doesNotMatch(demo, /\{\{LINK\}\}/);
  assert.strictEqual((demo.match(/\/dashboard\/shop\/ai\/run/g) || []).length, 5);
});
