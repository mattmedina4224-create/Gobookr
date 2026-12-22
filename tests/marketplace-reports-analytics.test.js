'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

test('every admin marketplace route checks admin access first', () => {
  const src = read('routes/marketplace-admin.js');
  const adminRoutes = [...src.matchAll(/router\.(get|post)\('(\/admin[^']*)', async \(ctx\) => \{\n\s*(.*)/g)];
  assert.ok(adminRoutes.length >= 3);
  for (const [, , route, firstLine] of adminRoutes) assert.match(firstLine, /requireAdmin\(ctx\)/, route);
});

test('search events store no visitor identity or free-text query', () => {
  const lib = read('lib/marketplace-events.js');
  assert.match(lib, /INSERT INTO search_events \(category, place, has_query, result_count\)/);
  const sql = read('db/migrations/20261129_marketplace_reports_and_search_events.sql');
  const searchTable = sql.slice(sql.indexOf('CREATE TABLE IF NOT EXISTS public.search_events'), sql.indexOf('CREATE INDEX IF NOT EXISTS idx_search_events_created'));
  assert.doesNotMatch(searchTable, /user_id|ip|agent|query TEXT/i);
  assert.match(sql, /ALTER TABLE public\.listing_reports ENABLE ROW LEVEL SECURITY/);
  assert.match(sql, /ALTER TABLE public\.search_events ENABLE ROW LEVEL SECURITY/);
});

test('admin funnel says booking clicks are not appointments and invents nothing', () => {
  const src = read('routes/marketplace-admin.js');
  assert.match(src, /not confirmed appointments/);
  assert.match(src, /no estimates are shown/);
  assert.doesNotMatch(src, /Math\.random|estimate\(/);
});

test('public report form is rate limited, has a honeypot and never edits the listing', () => {
  assert.match(read('lib/rate-limit.js'), /'\/report': \{ limit: 6/);
  const src = read('routes/marketplace-admin.js');
  assert.match(src, /name="website"/);
  const lib = read('lib/listing-reports.js');
  assert.doesNotMatch(lib, /UPDATE (pro_profiles|shops)|DELETE FROM (pro_profiles|shops)/);
});

test('profiles and business pages link to the report form', () => {
  assert.match(read('lib/profile-page.js'), /\/report\?type=pro&amp;id=/);
  assert.match(read('routes/shops.js'), /\/report\?type=shop&amp;id=/);
});

test('admin pages share one workspace sidebar', () => {
  const admin = read('routes/admin.js');
  for (const key of ['licenses', 'shop-claims', 'profile-claims', 'outreach', 'new-pros']) assert.match(admin, new RegExp(`adminLayout\\('${key}'`));
  assert.match(read('routes/admin-expansion.js'), /adminLayout\('expansion'/);
});

test('admin overview names missing production tables instead of failing silently', () => {
  const lib = read('lib/marketplace-events.js');
  for (const t of ['search_events', 'pro_events', 'shop_events', 'listing_reports']) assert.match(lib, new RegExp(`'${t}'`));
  assert.match(lib, /to_regclass\('public\./);
  assert.match(read('routes/marketplace-admin.js'), /Database tables are missing/);
});

test('every table the app writes analytics to has a migration', () => {
  const migrations = fs.readdirSync(path.join(__dirname, '..', 'db', 'migrations')).map((f) => read('db/migrations/' + f)).join('\n');
  for (const t of ['shop_events', 'pro_events', 'search_events', 'listing_reports']) assert.match(migrations, new RegExp(`CREATE TABLE IF NOT EXISTS (public\\.)?${t}\\b`), t);
});
