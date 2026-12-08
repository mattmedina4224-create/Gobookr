'use strict';
// Authorization regression for the administrator console:
// - every /admin route checks the live grant first (static check over all route files);
// - regular users (customer, professional, business owner) get 403 on every admin route, signed-out users go to
//   /login, and no route touches data before the check (runtime check with the real route modules);
// - the second step (ADMIN_MFA_REQUIRED=1) sends admins without a verified session to setup/verify, never to the page.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const ADMIN_ROUTE_FILES = fs.readdirSync(path.join(root, 'routes')).filter((f) => f.endsWith('.js'))
  .filter((f) => /router\.(get|post)\('\/admin/.test(fs.readFileSync(path.join(root, 'routes', f), 'utf8')));

function adminRoutes() {
  const out = [];
  for (const f of ADMIN_ROUTE_FILES) {
    const src = fs.readFileSync(path.join(root, 'routes', f), 'utf8');
    for (const m of src.matchAll(/router\.(get|post)\('(\/admin[^']*)',\s*async\s*\(ctx\)\s*=>\s*\{/g)) {
      out.push({ file: f, method: m[1].toUpperCase(), url: m[2], firstLine: src.slice(m.index + m[0].length, m.index + m[0].length + 200).trim().split('\n')[0] });
    }
  }
  return out;
}

test('every /admin route checks the administrator grant before anything else', () => {
  const routes = adminRoutes();
  assert.ok(routes.length >= 25, `found ${routes.length} admin routes`);
  for (const r of routes) assert.match(r.firstLine, /^if \(!requireAdmin\(ctx\)\) return;/, `${r.file} ${r.method} ${r.url}`);
  // No other code path reads admin_accounts to decide access (shop-profile-routes only uses it to show a menu link).
  for (const f of fs.readdirSync(path.join(root, 'routes'))) {
    const src = fs.readFileSync(path.join(root, 'routes', f), 'utf8');
    if (/admin_accounts/.test(src)) assert.equal(f, 'shop-profile-routes.js', `${f} reads admin_accounts directly`);
  }
});

test('regular users are denied every admin route; signed-out users are sent to sign in; nothing is read or written first', async () => {
  // Real route modules with a database stand-in that records every statement. The grant check finds no grant.
  const statements = [];
  const fakeDb = {
    prepare(sql) {
      statements.push(sql);
      return { get: () => undefined, all: () => [], run: () => ({ changes: 0 }) };
    },
    exec(sql) { statements.push(sql); },
  };
  const dbPath = require.resolve(path.join(root, 'db'));
  const saved = require.cache[dbPath];
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: fakeDb };
  try {
    const handlers = new Map();
    const router = { get: (u, h) => handlers.set(`GET ${u}`, h), post: (u, h) => handlers.set(`POST ${u}`, h) };
    for (const f of ADMIN_ROUTE_FILES) {
      const p = path.join(root, 'routes', f);
      delete require.cache[require.resolve(p)];
      require(p)(router);
    }
    const routes = adminRoutes();
    for (const signedIn of [true, false]) {
      for (const r of routes) {
        statements.length = 0;
        const res = { status: 0, headers: {}, body: '', headersSent: false,
          writeHead(s, h) { this.status = s; Object.assign(this.headers, h || {}); this.headersSent = true; }, setHeader(k, v) { this.headers[k] = v; }, end(b = '') { this.body = String(b); } };
        const ctx = { req: { method: r.method, url: r.url, headers: {} }, res, params: { id: '1', state: 'CO' }, query: {}, body: { _csrf: 'x' },
          currentUser: signedIn ? { id: 7, role: 'pro', email: 'owner@example.test' } : null, session: signedIn ? { token: 'regular-session', csrf_token: 'x' } : null };
        await handlers.get(`${r.method} ${r.url}`)(ctx);
        if (signedIn) {
          assert.equal(res.status, 403, `${r.method} ${r.url}`);
          assert.equal(statements.length, 1, `${r.method} ${r.url} only runs the grant check`);
          assert.match(statements[0], /admin_accounts/);
        } else {
          assert.equal(res.status, 302, `${r.method} ${r.url}`); assert.equal(res.headers.Location, '/login');
          assert.equal(statements.length, 0, `${r.method} ${r.url} reads nothing when signed out`);
        }
      }
    }
  } finally {
    if (saved) require.cache[dbPath] = saved; else delete require.cache[dbPath];
  }
});

function loadAdmin({ env, grant, mfaState }) {
  const sent = [];
  const http = { send: (res, html, status = 200) => sent.push({ type: 'send', status, html }), redirect: (res, loc) => sent.push({ type: 'redirect', loc }) };
  const db = { prepare: () => ({ get: () => (grant ? { user_id: 1 } : undefined) }) };
  const module = { exports: {} };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'lib/admin.js'), 'utf8'), {
    module, exports: module.exports, process: { env },
    require(id) {
      if (id === '../db') return db;
      if (id === './http') return http;
      if (id === './admin-mfa') return { createAdminMfa: () => ({ state: () => mfaState }) };
      throw new Error('unexpected ' + id);
    },
  });
  return { admin: module.exports, sent };
}
const ctxFor = (url = '/admin/reports?status=open') => ({ req: { url }, res: {}, currentUser: { id: 1 }, session: { token: 't' } });

test('requireAdmin: second step is off by default and, when on, gates every admin page', () => {
  // Off (production today): an admin grant + live session is enough, as before.
  let { admin, sent } = loadAdmin({ env: {}, grant: true, mfaState: 'verify' });
  assert.equal(admin.requireAdmin(ctxFor()), true); assert.equal(sent.length, 0);
  // On: verified → allowed; not set up → setup; not verified recently → verify; key missing → refuse (fail closed).
  ({ admin, sent } = loadAdmin({ env: { ADMIN_MFA_REQUIRED: '1' }, grant: true, mfaState: 'ok' }));
  assert.equal(admin.requireAdmin(ctxFor()), true);
  ({ admin, sent } = loadAdmin({ env: { ADMIN_MFA_REQUIRED: '1' }, grant: true, mfaState: 'enroll' }));
  assert.equal(admin.requireAdmin(ctxFor()), false); assert.equal(sent[0].loc, '/account/security?setup=1&next=%2Fadmin%2Freports%3Fstatus%3Dopen');
  ({ admin, sent } = loadAdmin({ env: { ADMIN_MFA_REQUIRED: '1' }, grant: true, mfaState: 'verify' }));
  assert.equal(admin.requireAdmin(ctxFor()), false); assert.equal(sent[0].loc, '/account/security/verify?next=%2Fadmin%2Freports%3Fstatus%3Dopen');
  ({ admin, sent } = loadAdmin({ env: { ADMIN_MFA_REQUIRED: '1' }, grant: true, mfaState: 'unavailable' }));
  assert.equal(admin.requireAdmin(ctxFor()), false); assert.equal(sent[0].status, 503);
  // No grant: still 403, and the second step is never consulted (it cannot grant anything).
  ({ admin, sent } = loadAdmin({ env: { ADMIN_MFA_REQUIRED: '1' }, grant: false, mfaState: 'ok' }));
  assert.equal(admin.requireAdmin(ctxFor()), false); assert.equal(sent[0].status, 403);
  // Return targets after verification stay on admin/account-security pages.
  for (const bad of ['//evil.example/admin', 'https://evil.example', '/admin\\@evil', '/dashboard/shop', '/administrator', '/admin\r\nX: y']) assert.equal(admin.safeAdminNext(bad), '/admin', bad);
  assert.equal(admin.safeAdminNext('/admin/licenses?status=verified'), '/admin/licenses?status=verified');
  assert.equal(admin.safeAdminNext('/account/security'), '/account/security');
});

test('account security pages: admins only, every handler checks first, CSRF-protected forms', () => {
  const src = fs.readFileSync(path.join(root, 'routes/account-security.js'), 'utf8');
  const handlers = [...src.matchAll(/router\.(get|post)\('([^']+)',\s*async\s*\(ctx\)\s*=>\s*\{\s*\n\s*(.*)/g)];
  assert.ok(handlers.length >= 9);
  for (const [, , url, first] of handlers) assert.match(first, /^if \(!admin\(ctx\)\) return;/, url);
  assert.equal((src.match(/<form method="POST"/g) || []).length, (src.match(/\$\{csrf\(ctx\)\}/g) || []).length, 'every form carries the CSRF token');
  // /csp-report is the only new CSRF exemption.
  const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  assert.match(server, /CSRF_EXEMPT_POST_PATHS = new Set\(\['\/login', '\/signup', '\/forgot-password', '\/reset-password', '\/csp-report'\]\)/);
});
