'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const src = fs.readFileSync(path.join(__dirname, '..', 'routes', 'public.js'), 'utf8');

test('public professional page preserves owner preview while enforcing customer visibility', () => {
  assert.match(src, /const ownProfile = ctx\.currentUser/);
  assert.match(src, /if \(!ownProfile && !isProPubliclyVisible\(pro\.id\)\)/);
  assert.match(src, /if \(!isOwnProfile && isLikelyHuman\(ctx\.req\)\) \{/);
});

test('professional analytics record real profile views and booking clicks', () => {
  assert.match(src, /'profile_view'/);
  assert.match(src, /'booking_click'/);
  assert.match(src, /INSERT INTO booking_clicks/);
  assert.match(src, /router\.get\('\/book\/:id'/);
  assert.match(src, /redirect\(ctx\.res, bookingUrl\)/);
});

test('crawlers are redirected to booking pages but never counted', () => {
  assert.match(src, /if \(isLikelyHuman\(ctx\.req\)\) try \{\n\s*db\.prepare\('INSERT INTO booking_clicks/);
  const book = src.slice(src.indexOf("router.get('/book/:id'"), src.indexOf("router.get('/pro/:id'"));
  assert.ok(book.indexOf('redirect(ctx.res, bookingUrl)') > book.indexOf('isLikelyHuman'));
});


test('analytics attribution source is normalized before storage and forwarding', () => {
  assert.match(src, /replace\(\/\[\^A-Za-z0-9\._-\]\/g, ''\)\.slice\(0, 80\)/);
  assert.match(src, /const attributionSource = queryText\(ctx\.query\.source, 80\)/);
});


test('public profile empty states are hidden from customers and actionable for owners', () => {
  assert.match(src, /Add an About section so customers understand your specialties/);
  assert.match(src, /Add portfolio photos to show customers your work/);
  // Customers see what is known (booking, workplace, location) instead of "coming soon" placeholders.
  assert.doesNotMatch(src, /More details from this professional are coming soon/);
  assert.doesNotMatch(src, /More work from this professional is coming soon/);
});


test('professional structured data can use a real portfolio image when no avatar exists', () => {
  assert.match(src, /portfolio\.find\(\(item\) => item\.image_url\)/);
  assert.match(src, /'@type': 'Person'/);
});


test('professional pages pass a safe photo into social share metadata', () => {
  assert.match(src, /shareImage: safeExternalUrl\(pro\.profile_photo_url\)/);
  const layout = fs.readFileSync(path.join(__dirname, '..', 'lib', 'layout.js'), 'utf8');
  assert.match(layout, /property="og:image"/);
  assert.match(layout, /summary_large_image/);
});


test('booking links preserve sanitized campaign attribution end to end', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'routes', 'public.js'), 'utf8');
  assert.match(source, /const attributionSource = queryText\(ctx\.query\.source, 80\)\.replace/);
  assert.match(source, /const bookingHref = '\/book\/' \+ pro\.id \+ \(attributionSource \? '\?source=' \+ encodeURIComponent\(attributionSource\) : ''\);/);
  assert.match(source, /event_type, actor_user_id, source\) VALUES \(\?, 'booking_click', \?, \?\)/);
});

test('marketing and opening analytics keep their attribution buckets separate', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'routes', 'pro.js'), 'utf8');
  assert.match(source, /AND source LIKE 'marketing-%'/);
  assert.match(source, /source IN \('openings-today','profile-opening'\)/);
});
