'use strict';
// Admin console (Dec 2026 redesign): every admin route is protected, every sidebar link resolves to a
// registered page, pages render with empty data, nothing reads a whole table, and private details stay out.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const ADMIN_FILES = ['routes/admin.js', 'routes/admin-console.js', 'routes/marketplace-admin.js', 'routes/admin-expansion.js', 'routes/admin-approvals.js'];

// ---- stub database: records every statement; admin check passes only for the admin session token ----
const statements = [];
let adminToken = 'admin-token';
const fakeDb = {
  prepare(sql) {
    statements.push(sql);
    return {
      get: (...args) => (/admin_accounts a\s+JOIN public\.sessions/.test(sql) ? (args[1] === adminToken ? { user_id: args[0] } : undefined) : /to_regclass/.test(sql) ? {} : { n: 0, total: 0 }),
      all: () => [],
      run: () => ({ changes: 0 }),
    };
  },
  exec() {},
};
require.cache[require.resolve(path.join(root, 'db'))] = { id: 'db', filename: 'db', loaded: true, exports: fakeDb };

function makeRouter() {
  const routes = { GET: new Map(), POST: new Map() };
  return { routes, get: (p, h) => routes.GET.set(p, h), post: (p, h) => routes.POST.set(p, h), put() {}, delete() {}, use() {} };
}
function makeCtx(query = {}, admin = true) {
  const res = { status: 0, headers: {}, body: '', writeHead(s, h) { this.status = s; this.headers = h || {}; }, setHeader(k, v) { this.headers[k] = v; }, end(b) { this.body = String(b || ''); } };
  return { res, query, params: {}, currentUser: { id: 1, name: 'Admin', email: 'owner@example.com', role: 'admin' }, session: { token: admin ? adminToken : 'someone-else', csrf_token: 'csrf' } };
}
const router = makeRouter();
for (const f of ['routes/admin', 'routes/admin-console', 'routes/marketplace-admin', 'routes/admin-expansion', 'routes/admin-approvals']) require(path.join(root, f))(router);
const ui = require(path.join(root, 'lib/admin-ui'));

test('every admin route checks admin access on its first line', () => {
  let count = 0;
  for (const file of ADMIN_FILES) {
    const src = read(file);
    for (const [, , route, first] of src.matchAll(/router\.(get|post)\('(\/admin[^']*)', async \(ctx\) => \{\n\s*(.*)/g)) {
      count++;
      assert.match(first, /requireAdmin\(ctx\)/, `${file} ${route}`);
    }
  }
  assert.ok(count >= 25, `found ${count} admin routes`);
});

test('every sidebar link opens a registered admin page', () => {
  for (const link of ui.ALL_LINKS) {
    const p = link.href.split('?')[0];
    assert.ok(router.routes.GET.has(p), `sidebar link ${link.href} has no GET route`);
  }
});

test('existing admin actions are all still registered', () => {
  const posts = ['/admin/licenses/:id/verify', '/admin/shop-claims/:id/approve', '/admin/shop-claims/:id/reject', '/admin/profile-claims/:id/approve', '/admin/profile-claims/:id/reject', '/admin/outreach/:id/status', '/admin/new-pros/:id/status', '/admin/reports/:id/status'];
  for (const p of posts) assert.ok(router.routes.POST.has(p), p);
  for (const p of ['/admin', '/admin/reports', '/admin/licenses', '/admin/shop-claims', '/admin/profile-claims', '/admin/outreach', '/admin/new-pros', '/admin/shop-expansion']) assert.ok(router.routes.GET.has(p), p);
});

test('every admin page renders for an administrator, with empty data', async () => {
  for (const [p, handler] of router.routes.GET) {
    if (!p.startsWith('/admin')) continue;
    const ctx = makeCtx({ q: 'test' });
    await handler(ctx);
    assert.strictEqual(ctx.res.status, 200, `${p} status ${ctx.res.status}`);
    assert.match(ctx.res.body, /class="ta-sidebar"/, `${p} uses the console shell`);
    assert.match(ctx.res.body, /noindex/, `${p} is not indexed`);
    assert.doesNotMatch(ctx.res.body, /undefined|NaN|\[object Object\]/, `${p} leaks a broken value`);
  }
});

test('non-administrators are refused and signed-out visitors go to sign-in', async () => {
  for (const [p, handler] of router.routes.GET) {
    if (!p.startsWith('/admin')) continue;
    const ctx = makeCtx({}, false);
    await handler(ctx);
    assert.strictEqual(ctx.res.status, 403, p);
    assert.doesNotMatch(ctx.res.body, /ta-sidebar/, `${p} rendered for a non-admin`);
    const anon = makeCtx();
    anon.currentUser = null; anon.session = null;
    await handler(anon);
    assert.ok([301, 302, 303].includes(anon.res.status), `${p} should redirect signed-out visitors`);
  }
  for (const [p, handler] of router.routes.POST) {
    if (!p.startsWith('/admin')) continue;
    const ctx = makeCtx({}, false); ctx.params = { id: '1' }; ctx.body = {};
    await handler(ctx);
    assert.strictEqual(ctx.res.status, 403, `POST ${p}`);
  }
});

test('large tables are always read with a limit or as an aggregate', async () => {
  statements.length = 0;
  for (const [p, handler] of router.routes.GET) if (p.startsWith('/admin')) await handler(makeCtx({ q: 'salon' }));
  const big = /\bFROM\s+(public\.)?(shops|pro_profiles|pro_events|shop_events|search_events|booking_clicks|users)\b(?!\s*\w*\s*(WHERE\s+\w+\.?id\s*=))/i;
  for (const sql of statements) {
    if (!big.test(sql)) continue;
    const aggregate = /COUNT\(|SUM\(|GROUP BY|MAX\(|MIN\(|EXISTS|to_regclass/i.test(sql);
    assert.ok(aggregate || /\bLIMIT\b/i.test(sql), `unbounded read: ${sql.replace(/\s+/g, ' ').slice(0, 200)}`);
  }
});

test('the console never shows another administrator’s full email or any secret value', () => {
  assert.strictEqual(ui.maskEmail('matt.fernandez@example.com').includes('fernandez'), false);
  const settings = read('routes/admin-console.js');
  assert.doesNotMatch(settings, /process\.env\.[A-Z_]+\s*\}?\s*<\/dd>/, 'settings must not print env values');
  assert.match(settings, /never its value/);
  // global search looks up accounts only by exact email and returns no names or emails
  const data = read('lib/admin-data.js');
  assert.match(data, /FROM users u WHERE lower\(u\.email\) = lower\(\?\) LIMIT 1/);
  assert.doesNotMatch(data, /FROM users u WHERE[^`]*ILIKE/, 'accounts must never be fuzzy-searched');
});

test('metrics come from the database: no random or invented numbers', () => {
  for (const f of ['routes/admin-console.js', 'routes/marketplace-admin.js', 'lib/admin-data.js', 'lib/admin-ui.js']) assert.doesNotMatch(read(f), /Math\.random/, f);
  const console_ = read('routes/admin-console.js');
  assert.match(console_, /Not tracked yet/);
  assert.match(console_, /Estimate/, 'MRR must be labelled as an estimate');
});
