'use strict';
// Local SEO inventory: which state / city / profession / specialty pages have enough real listings to exist.
//
// Rules (docs/seo/README.md):
// - A listing counts only when a customer can act on it or find it: professionals with a booking page or website (or
//   an owner), businesses with a phone, website, booking link or street address. Name-only licence rows never count.
// - A page exists only with MIN_LISTINGS listings, MIN_CONTACTABLE of which can be contacted or booked.
// - Aggregation happens in Postgres; only pages that qualify come back, so a whole state is a few KB.
const db = require('../db');
const { visibleSql } = require('./profile-page');

const MIN_LISTINGS = 5;
const MIN_CONTACTABLE = 3;
const PAGE_SIZE = 30;
const HOUR = 3600000;

const STATES = { AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware', DC: 'District of Columbia', FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia', WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming' };

// URL slug, heading, and the words used in sentences for the professionals and the businesses in each trade.
const TRADES = [
  { value: 'barber', slug: 'barbers', title: 'Barbers & barbershops', pros: 'barbers', shops: 'barbershops' },
  { value: 'stylist', slug: 'hairstylists', title: 'Hairstylists & hair salons', pros: 'hairstylists', shops: 'hair salons' },
  { value: 'colorist', slug: 'hair-colorists', title: 'Hair colorists', pros: 'hair colorists', shops: 'color salons' },
  { value: 'nail_technician', slug: 'nail-technicians', title: 'Nail technicians & nail salons', pros: 'nail technicians', shops: 'nail salons' },
  { value: 'eyelash_technician', slug: 'lash-technicians', title: 'Lash technicians & lash studios', pros: 'lash technicians', shops: 'lash studios' },
  { value: 'eyebrow_technician', slug: 'eyebrow-technicians', title: 'Eyebrow technicians & brow studios', pros: 'eyebrow technicians', shops: 'brow studios' },
  { value: 'waxing_specialist', slug: 'waxing', title: 'Waxing specialists & studios', pros: 'waxing specialists', shops: 'waxing studios' },
  { value: 'esthetician', slug: 'estheticians', title: 'Estheticians & skincare studios', pros: 'estheticians', shops: 'skincare studios' },
  { value: 'spray_tan_specialist', slug: 'spray-tanning', title: 'Spray tan specialists & studios', pros: 'spray tan specialists', shops: 'tanning studios' },
  { value: 'permanent_makeup_artist', slug: 'permanent-makeup', title: 'Permanent makeup artists & studios', pros: 'permanent makeup artists', shops: 'permanent makeup studios' },
  { value: 'threading_specialist', slug: 'threading', title: 'Threading specialists & studios', pros: 'threading specialists', shops: 'threading studios' },
  { value: 'tattoo_artist', slug: 'tattoo-artists', title: 'Tattoo artists & studios', pros: 'tattoo artists', shops: 'tattoo studios' },
  { value: 'massage_therapist', slug: 'massage-therapists', title: 'Massage therapists & studios', pros: 'massage therapists', shops: 'massage studios' },
  { value: 'makeup_artist', slug: 'makeup-artists', title: 'Makeup artists & studios', pros: 'makeup artists', shops: 'makeup studios' },
  { value: 'wedding_services', slug: 'wedding-beauty', title: 'Wedding hair & makeup', pros: 'wedding beauty pros', shops: 'bridal beauty studios' },
];
const TRADE_BY_SLUG = new Map(TRADES.map((t) => [t.slug, t]));
const TRADE_BY_VALUE = new Map(TRADES.map((t) => [t.value, t]));

// Specialties are matched only against what a listing says about itself (name, services, specialties, About text).
// `rx` is a Postgres regular expression with word boundaries. A page appears only once enough listings match.
const SPECIALTIES = [
  { slug: 'skin-fades', title: 'Fade haircuts', noun: 'fades', trade: 'barber', rx: '\\mfades?\\M' },
  { slug: 'beard-trims', title: 'Beard trims & shaping', noun: 'beard work', trade: 'barber', rx: '\\mbeards?\\M' },
  { slug: 'kids-haircuts', title: 'Kids’ haircuts', noun: 'kids’ haircuts', trade: 'stylist', rx: '\\m(kids?|children)\\W{0,3}s?\\W?(hair|cuts?)' },
  { slug: 'braids', title: 'Braids & braiding', noun: 'braids', trade: 'stylist', rx: '\\mbraid(s|ing|er|ers)?\\M' },
  { slug: 'locs', title: 'Locs & retwists', noun: 'locs', trade: 'stylist', rx: '\\m(locs|dreadlocks?|loctician|retwists?)\\M' },
  { slug: 'curly-hair', title: 'Curly hair specialists', noun: 'curly hair', trade: 'stylist', rx: '\\mcurly\\M' },
  { slug: 'hair-extensions', title: 'Hair extensions', noun: 'hair extensions', trade: 'stylist', rx: '\\mhair extensions?\\M' },
  { slug: 'balayage', title: 'Balayage', noun: 'balayage', trade: 'colorist', rx: '\\mbalayage\\M' },
  { slug: 'lash-extensions', title: 'Lash extensions', noun: 'lash extensions', trade: 'eyelash_technician', rx: '\\m(eye)?lash(es)?.?extensions?\\M' },
  { slug: 'brow-lamination', title: 'Brow lamination', noun: 'brow lamination', trade: 'eyebrow_technician', rx: '\\mbrow.?laminations?\\M' },
  { slug: 'microblading', title: 'Microblading', noun: 'microblading', trade: 'permanent_makeup_artist', rx: '\\mmicroblading\\M' },
  { slug: 'sugaring', title: 'Sugaring hair removal', noun: 'sugaring', trade: 'waxing_specialist', rx: '\\msugaring\\M' },
  { slug: 'facials', title: 'Facials', noun: 'facials', trade: 'esthetician', rx: '\\mfacials?\\M' },
  { slug: 'gel-and-acrylic-nails', title: 'Gel & acrylic nails', noun: 'gel or acrylic nails', trade: 'nail_technician', rx: '\\m(gel|acrylic)s?\\W?(nails?|manicures?|x)\\M' },
  { slug: 'deep-tissue-massage', title: 'Deep tissue massage', noun: 'deep tissue massage', trade: 'massage_therapist', rx: '\\mdeep.?tissue\\M' },
  { slug: 'prenatal-massage', title: 'Prenatal massage', noun: 'prenatal massage', trade: 'massage_therapist', rx: '\\mprenatal\\M' },
  { slug: 'fine-line-tattoos', title: 'Fine-line tattoos', noun: 'fine-line tattoos', trade: 'tattoo_artist', rx: '\\mfine.?line\\M' },
];
const SPECIALTY_BY_SLUG = new Map(SPECIALTIES.map((s) => [s.slug, s]));

function slugify(value) { return String(value || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, ''); }
const slugSql = (column) => `TRIM(BOTH '-' FROM REGEXP_REPLACE(LOWER(${column}), '[^a-z0-9]+', '-', 'g'))`;
// Source rows sometimes carry a street, a suite or a census label where the city belongs. Those never get a page.
function isCityName(value) {
  const text = String(value || '').trim();
  return /^[A-Za-z][A-Za-z .'’-]{2,39}$/.test(text) && !/^(suite|unit|ste|apt|po box)\b/i.test(text);
}
function displayCity(value) {
  const text = String(value || '').trim().replace(/\s+/g, ' ');
  return text === text.toUpperCase() || text === text.toLowerCase() ? text.toLowerCase().replace(/(^|[ .'-])([a-z])/g, (_, a, b) => a + b.toUpperCase()) : text;
}

const has = (...columns) => '(' + columns.map((c) => `COALESCE(${c}, '') <> ''`).join(' OR ') + ')';
// One row per usable listing. `scope` narrows both halves with the (UPPER(state), LOWER(city)) indexes.
function listingsSql({ state = false, cities = 0 } = {}, extra = { pro: '', shop: '' }) {
  const scope = (t) => (state ? ` AND UPPER(${t}.state) = ?` : '') + (cities ? ` AND LOWER(${t}.city) IN (${Array(cities).fill('?').join(',')})` : '');
  return `SELECT 'pro' AS kind, p.id, UPPER(p.state) AS state, p.city, TRUE AS contactable${extra.pro ? ', ' + extra.pro : ''}
      FROM pro_profiles p LEFT JOIN subscriptions rs ON rs.pro_id = p.id
      WHERE ${visibleSql('p')} AND (p.user_id IS NOT NULL OR ${has('p.booking_url', 'p.website_url')})${scope('p')}
    UNION ALL
    SELECT 'shop' AS kind, s.id, UPPER(s.state) AS state, s.city, (s.owner_user_id IS NOT NULL OR ${has('s.phone', 's.website_url', 's.booking_url')}) AS contactable${extra.shop ? ', ' + extra.shop : ''}
      FROM shops s
      WHERE COALESCE(s.operational_status, '') <> 'closed' AND COALESCE(s.name, '') <> '' AND ${require('./shop-approval').publicSql('s')}
        AND (s.owner_user_id IS NOT NULL OR ${has('s.phone', 's.website_url', 's.booking_url', 's.street_address')})${scope('s')}`;
}
const LISTING_CATEGORIES = "(SELECT 'pro' AS kind, pro_id AS id, category FROM pro_categories UNION ALL SELECT 'shop', shop_id, category FROM shop_categories)";
const ENOUGH = `HAVING COUNT(*) >= ${MIN_LISTINGS} AND COUNT(*) FILTER (WHERE contactable) >= ${MIN_CONTACTABLE}`;

// Small per-instance memo. The inventory changes when listings are imported, not per visitor.
const memo = new Map();
function remember(key, ttl, load) {
  const hit = memo.get(key);
  if (hit && hit.until > Date.now()) return hit.value;
  const value = load();
  if (memo.size >= 500) memo.delete(memo.keys().next().value);
  memo.set(key, { value, until: Date.now() + ttl });
  return value;
}

function toPlaces(rows) {
  const places = new Map();
  for (const row of rows) {
    if (row.category || !isCityName(row.city) || !STATES[row.state]) continue;
    places.set(row.state + '|' + row.slug, { state: row.state, slug: row.slug, city: displayCity(row.city), names: row.names || [], total: Number(row.n), trades: [] });
  }
  for (const row of rows) {
    const place = row.category && places.get(row.state + '|' + row.slug);
    if (place && TRADE_BY_VALUE.has(row.category)) place.trades.push({ ...TRADE_BY_VALUE.get(row.category), total: Number(row.n) });
  }
  for (const place of places.values()) place.trades.sort((a, b) => b.total - a.total || a.slug.localeCompare(b.slug));
  return [...places.values()].sort((a, b) => b.total - a.total || a.slug.localeCompare(b.slug));
}
// City rows (category NULL) and trade rows in one round trip. Listings are read once; plain counts are enough because
// a listing has one city and at most one row per category.
const withListings = (scope) => `WITH l AS MATERIALIZED (SELECT kind, id, state, city, contactable, ${slugSql('city')} AS slug FROM (${listingsSql(scope)}) src)`;
const citySql = `SELECT state, slug, NULL::text AS category, MODE() WITHIN GROUP (ORDER BY city) AS city, COUNT(*) AS n, ARRAY_AGG(DISTINCT LOWER(city)) AS names
    FROM l GROUP BY state, slug ${ENOUGH}`;
const placesSql = (scope) => `SELECT * FROM (${withListings(scope)}
    ${citySql}
    UNION ALL
    SELECT state, slug, category, NULL, COUNT(*), NULL FROM (
      SELECT l.state, l.slug, l.contactable, pc.category FROM l JOIN pro_categories pc ON pc.pro_id = l.id WHERE l.kind = 'pro'
      UNION ALL SELECT l.state, l.slug, l.contactable, sc.category FROM l JOIN shop_categories sc ON sc.shop_id = l.id WHERE l.kind = 'shop'
    ) lc GROUP BY state, slug, category ${ENOUGH}) places`;

// Every qualifying city in a state with its qualifying trades.
function statePlaces(state) {
  return remember('state|' + state, HOUR, () => toPlaces(db.prepare(placesSql({ state: true })).all(state, state)));
}
function placeBySlug(state, slug) { return statePlaces(state).find((p) => p.slug === slug) || null; }
// Same facts for one city, without loading its whole state: used by profile pages for their "more in" links.
function placeForCity(state, city) {
  const st = String(state || '').toUpperCase(); const name = String(city || '').toLowerCase();
  if (!STATES[st] || !isCityName(name)) return null;
  return remember('city|' + st + '|' + name, HOUR, () => toPlaces(db.prepare(placesSql({ state: true, cities: 1 })).all(st, name, st, name))[0] || null);
}
function allPlaces() { return toPlaces(db.prepare(placesSql({})).all()); }
function stateSummaries() {
  return remember('states', 6 * HOUR, () => db.prepare(`SELECT state, COUNT(*) AS cities, SUM(n) AS total FROM (${withListings({})} ${citySql}) q GROUP BY state`).all()
    .filter((r) => STATES[r.state] && Number(r.cities) > 0).map((r) => ({ state: r.state, name: STATES[r.state], cities: Number(r.cities), total: Number(r.total) }))
    .sort((a, b) => a.name.localeCompare(b.name)));
}

// What a listing says about itself, for specialty matching.
const EVIDENCE = {
  pro: `CONCAT_WS(' ', p.business_name, p.bio, (SELECT STRING_AGG(sv.name, ' ') FROM services sv WHERE sv.pro_id = p.id), (SELECT STRING_AGG(REPLACE(ps.specialty, '-', ' '), ' ') FROM pro_specialties ps WHERE ps.pro_id = p.id)) AS evidence`,
  shop: `CONCAT_WS(' ', s.name, CASE WHEN s.profile_published_at IS NOT NULL THEN CONCAT_WS(' ', s.specialties::text, s.description, (SELECT STRING_AGG(ss.name, ' ') FROM shop_services ss WHERE ss.shop_id = s.id)) END) AS evidence`,
};
const specialtyValues = `(VALUES ${SPECIALTIES.map(() => '(?::text, ?::text)').join(', ')}) sp(slug, rx)`;
const specialtyArgs = SPECIALTIES.flatMap((s) => [s.slug, s.rx]);
const ANY_SPECIALTY = SPECIALTIES.map((s) => s.rx).join('|');
function specialtyRows(scope, args) {
  return db.prepare(`SELECT l.state, ${slugSql('l.city')} AS city_slug, sp.slug, MODE() WITHIN GROUP (ORDER BY l.city) AS city, COUNT(*) AS n
    FROM (${listingsSql(scope, EVIDENCE)}) l JOIN ${specialtyValues} ON l.evidence ~* sp.rx
    WHERE l.evidence ~* ? GROUP BY l.state, ${slugSql('l.city')}, sp.slug ${ENOUGH}`)
    .all(...args, ...specialtyArgs, ANY_SPECIALTY)
    .filter((r) => isCityName(r.city) && STATES[r.state]).map((r) => ({ ...r, ...SPECIALTY_BY_SLUG.get(r.slug), total: Number(r.n) }));
}
function citySpecialties(place) {
  return remember('spec|' + place.state + '|' + place.slug, HOUR, () => specialtyRows({ state: true, cities: place.names.length }, [place.state, ...place.names, place.state, ...place.names]).sort((a, b) => b.total - a.total));
}
function allSpecialties() { return specialtyRows({}, []); }

// One page of listings for a city, optionally narrowed to a trade or a specialty. Returns ids only; cards are
// bulk-loaded afterwards. Bookable and complete listings lead, and one busy workplace cannot fill the page.
function listingPage(place, { trade = null, specialty = null, page = 1 } = {}) {
  const scope = [place.state, ...place.names]; const args = [...scope, ...scope]; let filter = '';
  if (trade) { filter = ` WHERE EXISTS (SELECT 1 FROM ${LISTING_CATEGORIES} lc WHERE lc.kind = l.kind AND lc.id = l.id AND lc.category = ?)`; args.push(trade.value); }
  if (specialty) { filter = ' WHERE l.evidence ~* ?'; args.push(specialty.rx); }
  const extra = {
    pro: "p.business_name AS name, (p.user_id IS NOT NULL) AS owned, (COALESCE(p.profile_photo_url, '') <> '') AS photo, (COALESCE(p.booking_url, '') LIKE 'https://%') AS bookable, LOWER(COALESCE(p.workplace_name, '')) AS workplace" + (specialty ? ', ' + EVIDENCE.pro : ''),
    shop: "s.name, (s.owner_user_id IS NOT NULL) AS owned, (COALESCE(s.logo_url, '') <> '') AS photo, (COALESCE(s.booking_url, '') LIKE 'https://%') AS bookable, '' AS workplace" + (specialty ? ', ' + EVIDENCE.shop : ''),
  };
  const rows = db.prepare(`SELECT kind, id, name, total, pros, bookable_total FROM (
      SELECT l.kind, l.id, l.name, l.owned, l.photo, l.bookable, l.contactable, COUNT(*) OVER () AS total, COUNT(*) FILTER (WHERE l.kind = 'pro') OVER () AS pros, COUNT(*) FILTER (WHERE l.bookable) OVER () AS bookable_total,
        ROW_NUMBER() OVER (PARTITION BY COALESCE(NULLIF(l.workplace, ''), l.kind || l.id) ORDER BY l.id DESC) AS workplace_rank
      FROM (${listingsSql({ state: true, cities: place.names.length }, extra)}) l${filter}) ranked
    ORDER BY owned DESC, photo DESC, bookable DESC, contactable DESC, LEAST(workplace_rank, 3), kind, id DESC LIMIT ${PAGE_SIZE} OFFSET ${(page - 1) * PAGE_SIZE}`).all(...args);
  const first = rows[0] || {};
  return { rows: rows.map((r) => ({ kind: r.kind, id: Number(r.id), name: r.name })), total: Number(first.total) || 0, pros: Number(first.pros) || 0, bookable: Number(first.bookable_total) || 0, pages: Math.ceil((Number(first.total) || 0) / PAGE_SIZE) };
}

// ---- which profile pages deserve a place in Google ---------------------------------------------------------------
const filled = (value) => String(value || '').trim() !== '';
// A business page with no phone, website or booking link is a bare licence row: useful for its owner to claim, thin
// for a searcher. It stays reachable and claimable, is marked noindex, and becomes indexable once it gains a detail.
function shopIsIndexable(shop) { return require('./shop-approval').isApproved(shop) && (shop.claim_status === 'claimed' || filled(shop.phone) || filled(shop.website_url) || filled(shop.booking_url)); }
function proIsIndexable(pro) { return pro.user_id != null || filled(pro.booking_url) || filled(pro.website_url); }
const shopIndexableSql = () => `${require('./shop-approval').publicSql('s')} AND COALESCE(s.name, '') <> '' AND COALESCE(s.city, '') <> '' AND COALESCE(s.state, '') <> '' AND COALESCE(s.operational_status, '') <> 'closed' AND (s.claim_status = 'claimed' OR (${has('s.source_url')} AND ${has('s.source_name')} AND ${has('s.phone', 's.website_url', 's.booking_url')}))`;
const proIndexableSql = () => `${visibleSql('p')} AND (p.user_id IS NOT NULL OR ${has('p.booking_url', 'p.website_url')})`;

const paths = {
  root: () => '/discover',
  state: (state) => '/discover/' + state.toLowerCase(),
  city: (place) => `/discover/${place.state.toLowerCase()}/${place.slug}`,
  page: (place, slug, page = 1) => `/discover/${place.state.toLowerCase()}/${place.slug}/${slug}` + (page > 1 ? '?page=' + page : ''),
};

module.exports = { MIN_LISTINGS, MIN_CONTACTABLE, PAGE_SIZE, STATES, TRADES, TRADE_BY_SLUG, TRADE_BY_VALUE, SPECIALTIES, SPECIALTY_BY_SLUG, slugify, isCityName, displayCity,
  statePlaces, placeBySlug, placeForCity, allPlaces, stateSummaries, citySpecialties, allSpecialties, listingPage, shopIsIndexable, proIsIndexable, shopIndexableSql, proIndexableSql, paths, clearMemo: () => memo.clear() };
