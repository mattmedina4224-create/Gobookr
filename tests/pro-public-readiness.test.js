'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('owned profiles require completed onboarding, or a claimed public listing, before public discovery', () => {
  const subscription = fs.readFileSync(path.join(__dirname, '..', 'lib', 'subscription.js'), 'utf8');
  const listings = fs.readFileSync(path.join(__dirname, '..', 'lib', 'pro-listing-data.js'), 'utf8');
  assert.match(subscription, /onboarding_completed/);
  assert.match(subscription, /if \(!setupAllowsPublic\(profile\)\) return false/);
  assert.match(subscription, /importedListing/);
  assert.match(listings, /if \(!setupAllowsPublic\(pro\)\) return null/);
  assert.match(listings, /!coveredPros\.has\(proId\) && \(!subscription \|\| !isPubliclyVisibleSubscription\(subscription\)\)/);
  assert.match(listings, /importedListing/);
});

test('imported listings require core identity and provenance before discovery', () => {
  const listings = fs.readFileSync(path.join(__dirname, '..', 'lib', 'pro-listing-data.js'), 'utf8');
  assert.match(listings, /if \(importedListing\)/);
  assert.match(listings, /!pro\.business_name \|\| !pro\.city \|\| !pro\.state \|\| !pro\.source_url \|\| !pro\.source_name/);
});


test('sitemaps and landing pages use the same public-ready rule as profiles (behaviour: local-seo.test.js)', () => {
  const profile = fs.readFileSync(path.join(__dirname, '..', 'lib', 'profile-page.js'), 'utf8');
  const seo = fs.readFileSync(path.join(__dirname, '..', 'lib', 'seo-local.js'), 'utf8');
  assert.match(profile, /claim_status IN \('unclaimed','claim_pending'\)/);
  assert.match(profile, /source_url,''\) <> ''/);
  assert.match(profile, /onboarding_completed=1/);
  assert.match(seo, /visibleSql\('p'\)/);
});


test('search only returns public-ready professionals', () => {
  const search = fs.readFileSync(path.join(__dirname, '..', 'lib', 'search-engine.js'), 'utf8');
  assert.match(search, /pro_profiles\.claim_status IN \('unclaimed','claim_pending'\)/);
  assert.match(search, /COALESCE\(pro_profiles\.source_url,''\) <> ''/);
  assert.match(search, /pro_profiles\.onboarding_completed=1/);
  assert.match(search, /LEFT JOIN subscriptions search_sub ON search_sub\.pro_id = pro_profiles\.id/);
  assert.match(search, /search_sub\.status='active'/);
  // Name suggestions apply the same visibility rule.
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'lib', 'search-suggest.js'), 'utf8'), /WHERE \$\{visibleProsSql\(\)\}/);
});
