'use strict';
// Public professional profile: server-rendered layout contract (replaces the client-side "V3" tabs).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const src = fs.readFileSync(path.join(__dirname, '..', 'routes', 'public.js'), 'utf8');
const nav = fs.readFileSync(path.join(__dirname, '..', 'public', 'site-navigation.js'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'gobookr-ui.css'), 'utf8');

test('profile is fully server-rendered; no client-side rebuild of the page', () => {
  assert.doesNotMatch(nav, /profile-v3/);
  assert.match(src, /class="tv-profile-grid"><main>/);
});

test('booking hands off truthfully to the professional’s own scheduling site', () => {
  assert.match(src, /Opens \$\{escapeHtml\(bookingPlatform\.name\)\}, where/);
  assert.match(src, /You’ll book on this professional’s own scheduling site\./);
  assert.doesNotMatch(src + nav, /Real-time availability/);
  assert.match(src, /bookingHref = '\/book\/' \+ pro\.id/);
});

test('visitors never see empty sections; owners get prompts instead', () => {
  assert.match(src, /Visitors never see empty sections/);
  assert.match(src, /Add an About section so customers understand your specialties/);
  assert.match(src, /Add portfolio photos to show customers your work/);
  assert.doesNotMatch(src, /No reviews yet/);
  assert.doesNotMatch(src, /Services coming soon/);
});

test('unclaimed profiles explain booking from public facts and offer a claim path', () => {
  assert.match(src, /Booking with \$\{escapeHtml\(firstName\)\}/);
  assert.match(src, /Is this your profile\?/);
  assert.match(src, /href="\/pro\/\$\{pro\.id\}\/claim">Claim this profile/);
});

test('mobile keeps a booking bar that reserves space instead of covering content', () => {
  assert.match(src, /profile-mobile-actions tv-book-bar/);
  assert.match(css, /\.tv-profile\.has-book-bar \{ padding-bottom: 92px/);
});
