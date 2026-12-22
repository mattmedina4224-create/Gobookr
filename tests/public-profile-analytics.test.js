'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const src = fs.readFileSync(path.join(__dirname, '..', 'routes', 'public.js'), 'utf8');
const profileSrc = fs.readFileSync(path.join(__dirname, '..', 'lib', 'profile-page.js'), 'utf8');

test('public professional page preserves owner preview while enforcing customer visibility', () => {
  // Ownership comes only from the signed-in professional account linked to the profile.
  assert.match(src, /const isOwnProfile = Boolean\(ctx\.currentUser && ctx\.currentUser\.role === 'pro' && pro\.user_id != null && Number\(pro\.user_id\) === Number\(ctx\.currentUser\.id\)\);/);
  assert.match(src, /if \(!isOwnProfile && !isProPubliclyVisible\(pro\.id\)\)/);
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
  assert.match(profileSrc, /const source = String\(ctx\.query\.source \|\| ''\)\.replace\(\/\[\^A-Za-z0-9\._-\]\/g, ''\)\.slice\(0, 80\)/);
});


test('public profile hides empty sections for customers and guides owners instead', () => {
  // Customers never see placeholder copy; each section renders only with real content.
  for (const placeholder of ['coming soon', 'No reviews yet', 'Services coming soon']) assert.doesNotMatch(profileSrc, new RegExp(placeholder));
  assert.match(profileSrc, /function portfolioSection\(portfolio, pro\) \{\n  if \(!portfolio\.length\) return '';/);
  assert.match(profileSrc, /function servicesSection\(services, \{ bookingUrl, bookingHref, isOwn \}\) \{\n  if \(!services\.length\) return '';/);
  assert.match(profileSrc, /function reviewsSection\(reviews\) \{\n  if \(!reviews\.length\) return '';/);
  // Owners get concrete next steps from the completeness model.
  const steps = fs.readFileSync(path.join(__dirname, '..', 'lib', 'profile-completion.js'), 'utf8');
  assert.match(steps, /Write a short About section/);
  assert.match(steps, /Show at least 3 photos of your work/);
  assert.match(profileSrc, /\$\{isOwn \? ownerPanel\(pro, data, shareUrl\) : ''\}/);
});


test('professional structured data can use a real portfolio image when no avatar exists', () => {
  assert.match(src, /image: absoluteImage\(page\.headshot\) \|\| absoluteImage\(\(page\.featured \|\| portfolio\[0\] \|\| \{\}\)\.src\) \|\| undefined/);
  assert.match(src, /'@type': 'Person'/);
});


test('professional pages pass a safe photo into social share metadata', () => {
  // Only https images (cover, headshot, first photo) go into link previews; headshots pass safeImageUrl.
  assert.match(src, /shareImage: absoluteImage\(page\.featured && page\.featured\.src\) \|\| absoluteImage\(page\.headshot\)/);
  assert.match(src, /const absoluteImage = \(src\) => \{ const v = String\(src \|\| ''\); if \(v\.startsWith\('https:\/\/'\)\) return v;/);
  assert.match(profileSrc, /const headshot = safeImageUrl\(pro\.profile_photo_url\);/);
  const layout = fs.readFileSync(path.join(__dirname, '..', 'lib', 'layout.js'), 'utf8');
  assert.match(layout, /property="og:image"/);
  assert.match(layout, /summary_large_image/);
});


test('booking links preserve sanitized campaign attribution end to end', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'routes', 'public.js'), 'utf8');
  assert.match(profileSrc, /const bookingHref = `\/book\/\$\{Number\(pro\.id\)\}\$\{source \? '\?source=' \+ encodeURIComponent\(source\) : ''\}`;/);
  assert.match(source, /event_type, actor_user_id, source\) VALUES \(\?, 'booking_click', \?, \?\)/);
});

test('marketing and opening analytics keep their attribution buckets separate', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'routes', 'pro.js'), 'utf8');
  assert.match(source, /AND source LIKE 'marketing-%'/);
  assert.match(source, /source IN \('openings-today','profile-opening'\)/);
});
