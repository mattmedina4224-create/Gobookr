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
  // Profile, booking redirect, openings and the search card's Book button all use the direct check.
  assert.equal((src.match(/directBookingUrl\(pro\.booking_url\)/g) || []).length, 4);
  assert.doesNotMatch(src, /const bookingUrl = safeExternalUrl\(pro\.booking_url\)/);
  assert.match(src, /Online booking isn't listed for/);
});

test('homepage shows all 15 services as tiles in one carousel, no separate buttons', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'routes', 'home.js'), 'utf8');
  const values = ['barber', 'stylist', 'colorist', 'nail_technician', 'eyelash_technician', 'eyebrow_technician', 'waxing_specialist', 'esthetician', 'spray_tan_specialist', 'permanent_makeup_artist', 'threading_specialist', 'tattoo_artist', 'massage_therapist', 'makeup_artist', 'wedding_services'];
  for (const v of values) assert.match(src, new RegExp(`value: '${v}'`), v);
  assert.match(src, /\$\{SERVICE_TILES\.map\(serviceTile\)\.join\(''\)\}/);
  assert.doesNotMatch(src, /gb-cat-more|PENDING_CATEGORIES/);
  assert.match(src, /href="\/search\?type=professionals&amp;category=\$\{c\.value\}"/);
});
