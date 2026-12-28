'use strict';
// New business pages stay private until approved, claimed listings stay public during setup, and one price everywhere.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

let migrated = true; const calls = [];
const fakeDb = { prepare: (sql) => ({ get: (...args) => { calls.push([sql, args]); return /approval_ready/.test(sql) ? (migrated ? { approval_ready: 1 } : undefined) : undefined; }, all: () => [], run: () => ({ changes: 1 }) }), exec() {} };
require.cache[require.resolve(path.join(root, 'db'))] = { id: 'db', filename: 'db', loaded: true, exports: fakeDb };
const approval = require('../lib/shop-approval');
const { setupAllowsPublic } = require('../lib/subscription');

const steady = { name: 'Steadyhand Barbershop', street_address: '1109 S Pearl St', city: 'Denver', state: 'CO', zip_code: '80210', phone: '(303) 555-0100' };
const compare = (change) => approval.compare({ ...steady, ...change }, steady);

test('the same shop is recognised however it is typed', () => {
  assert.equal(compare({ name: 'The STEADYHAND Barbershop, LLC', street_address: '1109 South Pearl Street, Unit B', phone: '' }).strong, true);
  assert.equal(compare({ name: 'Steadyhand', phone: '' }).strong, true, 'shorter name at the same door');
  assert.equal(compare({ street_address: '', phone: '' }).strong, true, 'same name and ZIP with no address to compare');
  assert.equal(compare({ street_address: '5 New Rd', zip_code: '80014', phone: '+1 303-555-0100' }).strong, true, 'same name and phone');
});

test('neighbours and second locations are not blocked', () => {
  const second = compare({ street_address: '88 Main St', city: 'Littleton', zip_code: '80120', phone: '' });
  assert.equal(second.strong, false); assert.equal(second.related, true, 'still flagged for the reviewer');
  const suite = compare({ name: 'Glow Nails', phone: '' });
  assert.equal(suite.strong, false); assert.deepEqual(suite.reasons, ['Same address']);
  assert.equal(compare({ name: 'Glow Nails', street_address: '4 Oak St', phone: '' }).related, false);
});

test('proof is required and only known methods are accepted', () => {
  assert.equal(approval.readProof({ verification_method: 'license', verification_evidence: ' CO 123 ' }), 'Business license: CO 123');
  for (const body of [{}, { verification_method: 'license', verification_evidence: 'x' }, { verification_method: 'constructor', verification_evidence: 'abcdef' }]) assert.equal(approval.readProof(body), '');
});

test('only approved pages are public once the migration is in place', () => {
  assert.equal(approval.publicSql('s'), "s.approval_status = 'approved'");
  assert.equal(approval.isApproved({ approval_status: 'pending' }), false);
  assert.equal(approval.isApproved({ approval_status: 'rejected' }), false);
  assert.equal(approval.isApproved({}), true, 'rows read before the migration');
  for (const file of ['lib/search-engine.js', 'lib/search-suggest.js', 'lib/profile-page.js', 'lib/seo-local.js', 'lib/listing-reports.js', 'lib/recruiting.js', 'lib/shop-profile.js', 'routes/home.js', 'routes/customer.js', 'routes/shops.js']) assert.match(read(file), /publicSql\(/, file);
});

test('sign-up creates a waiting page, never a public one', () => {
  const auth = read('routes/auth.js');
  assert.match(auth, /INSERT INTO shops \([^)]*approval_status,approval_evidence,approval_requested_at\) VALUES \([^)]*'claimed', 'pending'/);
  assert.match(auth, /if \(!approval\.supported\(\)\) return redirect/);
});

test('the migration keeps every existing page approved and deletes nothing', () => {
  const sql = read('db/migrations/20261224_business_approval.sql').replace(/--.*$/gm, '');
  assert.match(sql, /approval_status TEXT NOT NULL DEFAULT 'approved'/);
  assert.doesNotMatch(sql, /\b(DROP|DELETE FROM|TRUNCATE)\b/i);
  assert.doesNotMatch(sql, /subscriptions/i);
});

test('a claimed import stays public during setup; a self-made draft does not', () => {
  const listing = { claimed_at: new Date(), source_url: 'https://dora.example', business_name: 'A', city: 'Denver', state: 'CO', onboarding_completed: 0 };
  assert.equal(setupAllowsPublic(listing), true);
  assert.equal(setupAllowsPublic({ ...listing, claimed_at: null }), false);
  assert.equal(setupAllowsPublic({ ...listing, source_url: '' }), false);
  assert.equal(setupAllowsPublic({ onboarding_completed: 1 }), true);
  for (const file of ['lib/search-engine.js', 'lib/profile-page.js']) assert.match(read(file), /onboarding_completed=1 OR \(.{1,40}claimed_at IS NOT NULL AND COALESCE\(.{1,40}source_url,''\) <> ''/, file);
});

test('the membership price is $20 everywhere, and the Terms mention taxes', () => {
  assert.match(read('routes/legal.js'), /\$20 per month, plus applicable taxes/);
  for (const dir of ['routes', 'lib']) for (const file of fs.readdirSync(path.join(root, dir)).filter((f) => f.endsWith('.js'))) {
    for (const [, price] of read(`${dir}/${file}`).matchAll(/\$(\d+)(?:\.\d\d)?(?:\s*\/\s*mo|\s+per month|\s+a month|\s+monthly)/gi)) assert.equal(price, '20', `${dir}/${file}`);
  }
});
