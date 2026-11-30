'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { isDirectoryPage } = require('../lib/booking-platforms');

test('marketplace search pages are not treated as a professional booking link', () => {
  assert.equal(isDirectoryPage('https://booksy.com/en-us/s/nail-salon/134761_denver'), true);
  assert.equal(isDirectoryPage('https://booksy.com/en-us/s/tattoo-shop/14950_franktown'), true);
  assert.equal(isDirectoryPage('https://booksy.com/en-us/1293247_janexy-the-barber_hair-salon_134761_denver'), false);
  assert.equal(isDirectoryPage('https://fadeawaymikes.booksy.com/a/'), false);
  assert.equal(isDirectoryPage('https://book.solasalonstudios.com/eyebrows-inc/pro'), false);
  assert.equal(isDirectoryPage('not a url'), false);
});

test('profile, booking redirect and openings use the direct booking check', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'routes', 'public.js'), 'utf8');
  assert.equal((src.match(/directBookingUrl\(pro\.booking_url\)/g) || []).length, 3);
  assert.doesNotMatch(src, /const bookingUrl = safeExternalUrl\(pro\.booking_url\)/);
  assert.match(src, /Online booking isn't listed for/);
});

test('homepage hides service links that would open an empty search', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'routes', 'home.js'), 'utf8');
  assert.match(src, /SELECT category, COUNT\(\*\) AS n FROM pro_categories GROUP BY category/);
  assert.match(src, /PHOTO_CATEGORIES\.filter\(listed\)/);
  assert.match(src, /PENDING_CATEGORIES\.filter\(listed\)/);
});
