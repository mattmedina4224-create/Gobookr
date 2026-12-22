'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const sq = require('../lib/search-query');
const geo = require('../lib/geo-search');
const catalog = require('../lib/service-catalog');
const { POPULAR_SPECIALTIES, PROFESSION_ORDER } = require('../lib/search-page');
const { PROFESSIONAL_CATEGORIES } = require('../lib/pro-categories');

const isPlace = geo.isKnownPlace;

test('a trade typed in the box browses the whole profession', () => {
  for (const [q, category] of [['barbers', 'barber'], ['nail salon', 'nail_technician'], ['Lashes', 'eyelash_technician'], ['eyebrows', 'eyebrow_technician'], ['massage', 'massage_therapist'], ['tattoo shop', 'tattoo_artist'], ['facials', 'esthetician'], ['hair', 'stylist']]) {
    const u = sq.understand({ q }, { isPlace });
    assert.equal(u.category, category, q);
    assert.equal(u.text, '', q);
    assert.equal(u.softText, q, 'typed words still rank listings that repeat them');
  }
  // A newly typed trade replaces an earlier chosen one.
  assert.equal(sq.understand({ q: 'nails', category: 'barber' }).category, 'nail_technician');
  // Services and names stay text searches.
  for (const q of ['balayage', 'skin fade', 'fine line tattoo', 'Steadyhand', '@fine_ink']) assert.equal(sq.understand({ q }, { isPlace }).text, q);
});

test('places inside the query are understood without breaking names', () => {
  const cases = [
    ['barber in aurora', 'barber', 'aurora'], ['lashes near 80206', 'eyelash_technician', '80206'], ['nails denver', 'nail_technician', 'denver'],
    ['massage in Lakewood, CO', 'massage_therapist', 'Lakewood, CO'],
  ];
  for (const [q, category, place] of cases) { const u = sq.understand({ q }, { isPlace }); assert.equal(u.category, category, q); assert.equal(u.place, place, q); }
  assert.equal(sq.understand({ q: 'skin fade 80206' }, { isPlace }).text, 'skin fade');
  assert.equal(sq.understand({ q: 'skin fade 80206' }, { isPlace }).place, '80206');
  for (const name of ['Hair by Valorie Rose', 'Christi Canada', 'Denver Barber Co']) assert.equal(sq.understand({ q: name }, { isPlace }).place, '', name);
  const nearMe = sq.understand({ q: 'best barber near me' }, { isPlace });
  assert.equal(nearMe.nearMe, true); assert.equal(nearMe.place, ''); assert.equal(nearMe.category, 'barber');
  // An explicit Where wins over a place in the query.
  assert.equal(sq.understand({ q: 'barber in aurora', city: 'Denver, CO' }, { isPlace }).place, 'Denver, CO');
});

test('spelling tolerance fixes service words and leaves names alone', () => {
  assert.equal(sq.correct('balyage'), 'balayage');
  assert.equal(sq.correct('barbr'), 'barber');
  assert.equal(sq.correct('eyelash extentions'), 'eyelash extensions');
  assert.equal(sq.correct('brazillian wax'), 'brazilian wax');
  assert.equal(sq.correct('masage'), 'massage');
  assert.equal(sq.correct('tatoo'), 'tattoo');
  assert.equal(sq.correct('balayage'), '');
  assert.equal(sq.correct('@janexy'), '');
  assert.equal(sq.correct('cut'), '', 'short words are not guessed at');
  assert.equal(sq.editDistance('fade', 'fdae'), 1);
});

test('every popular specialty chip is a real catalog entry for that profession', () => {
  const values = new Set(PROFESSIONAL_CATEGORIES.map((c) => c.value));
  for (const [category, labels] of Object.entries(POPULAR_SPECIALTIES)) {
    assert.ok(values.has(category), category);
    for (const label of labels) assert.ok(catalog.entries.some((e) => e.label === label), `${label} missing from the catalog`);
  }
  assert.deepEqual([...PROFESSION_ORDER].sort(), [...values].sort());
});

test('places resolve offline, including suburbs USPS files under other post offices', () => {
  for (const place of ['Lakewood, CO', 'Centennial, CO', 'Highlands Ranch, CO', 'Edgewater CO', 'aurora co', '80206']) assert.ok(geo.resolveSearchCenter(place), place);
  const area = geo.searchArea(39.7392, -104.9903, 5);
  assert.ok(area.zips.some((z) => z.zip === '80206'));
  assert.ok(area.cities.some((c) => c.city === 'glendale'));
  assert.ok(area.zips.every((z) => z.miles <= 5));
  assert.equal(geo.suggestPlaces('lake')[0].label, 'Lakewood, CO');
  assert.equal(geo.suggestPlaces('den')[0].label, 'Denver, CO');
  assert.equal(geo.suggestPlaces('8020')[0].detail, 'Denver, CO');
  assert.deepEqual(geo.suggestPlaces(''), []);
});
