'use strict';

// Behaviour of robots.txt, sitemaps and landing pages is covered in local-seo.test.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');

test('no static robots or sitemap file can shadow the generated ones', () => {
  assert.equal(fs.existsSync(path.join(root, 'public', 'sitemap.xml')), false);
  assert.equal(fs.existsSync(path.join(root, 'public', 'robots.txt')), false);
});

test('search-facing pages take their address from one place', () => {
  for (const file of ['server.js', 'routes/public.js', 'routes/shops.js', 'routes/home.js', 'routes/local.js', 'lib/sitemaps.js', 'lib/seo-local.js', 'lib/shop-profile-view.js']) {
    assert.doesNotMatch(fs.readFileSync(path.join(root, file), 'utf8'), /https:\/\/gobookr\.com\/(pro|shop|discover|search|openings|sitemap)/, file);
  }
});

test('account, claim and report pages are marked noindex', () => {
  const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
  assert.match(read('routes/claim.js'), /title: `Claim \$\{pro\.business_name\}`, robots: 'noindex,follow'/);
  assert.match(read('routes/shops.js'), /title:`Claim \$\{shop\.name\}`, robots:'noindex,follow'/);
  assert.match(read('routes/marketplace-admin.js'), /title: 'Report this listing', robots: 'noindex,follow'/);
  assert.equal((read('routes/auth.js').match(/robots: 'noindex,follow'/g) || []).length, 4);
});

test('the Search Console tag appears only for a well-formed token', () => {
  const { layout } = require('../lib/layout');
  const page = (token) => { process.env.GOOGLE_SITE_VERIFICATION = token; try { return layout({ title: 'T', currentUser: null, session: null, body: '' }); } finally { delete process.env.GOOGLE_SITE_VERIFICATION; } };
  assert.match(page('abcDEF_123-abcDEF_123-abcd'), /<meta name="google-site-verification" content="abcDEF_123-abcDEF_123-abcd" \/>/);
  assert.doesNotMatch(page('"><script>'), /google-site-verification/);
});
