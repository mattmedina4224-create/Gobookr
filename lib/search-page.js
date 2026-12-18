'use strict';
// GET /search: understand the request, run one bounded query per result type, render.
const engine = require('./search-engine');
const geo = require('./geo-search');
const searchQuery = require('./search-query');
const specialtySearch = require('./specialty-search');
const { hydratePros } = require('./pro-listing-data');
const { PROFESSIONAL_CATEGORIES, categoryPlural } = require('./pro-categories');
const { escapeHtml } = require('./util');

const RADIUS_CHOICES = [1, 2, 3, 4, 5, 7, 9, 11, 13, 15, 17, 19];
const PAGE_SIZE = 24;
const ALL_PROS = 12;
const ALL_SHOPS = 8;
const MAX_PAGE = 40;
const RESULT_TYPES = new Set(['all', 'professionals', 'businesses']);
const CATEGORY_VALUES = new Set(PROFESSIONAL_CATEGORIES.map((c) => c.value));
const PLURAL = { barber: 'Barbers', stylist: 'Hairstylists', colorist: 'Colorists', nail_technician: 'Nail technicians', eyelash_technician: 'Lash technicians', eyebrow_technician: 'Brow specialists', waxing_specialist: 'Waxing specialists', tattoo_artist: 'Tattoo artists', massage_therapist: 'Massage therapists', makeup_artist: 'Makeup artists', wedding_services: 'Wedding beauty pros', esthetician: 'Estheticians', permanent_makeup_artist: 'Permanent makeup artists', threading_specialist: 'Threading specialists', spray_tan_specialist: 'Spray tan specialists' };
const SHORT = { barber: 'Barbers', stylist: 'Hair', colorist: 'Color', nail_technician: 'Nails', eyelash_technician: 'Lashes', eyebrow_technician: 'Brows', waxing_specialist: 'Waxing', esthetician: 'Skin', tattoo_artist: 'Tattoo', massage_therapist: 'Massage', makeup_artist: 'Makeup', wedding_services: 'Weddings', permanent_makeup_artist: 'PMU', threading_specialist: 'Threading', spray_tan_specialist: 'Spray tan' };
// Popular specialties per profession, all present in the service catalog (see tests/search-upgrade.test.js).
const POPULAR_SPECIALTIES = {
  barber: ['Skin fade', 'Taper fade', 'Beard trim', 'Line up', 'Hot towel shave', 'Kids haircut'],
  stylist: ['Blowout', 'Silk press', 'Curly haircut', 'Layered cut', 'Hair extensions', 'Knotless braids'],
  colorist: ['Balayage', 'Highlights', 'Gray coverage', 'Color correction', 'Root touch up', 'Lived in blonde'],
  nail_technician: ['Gel manicure', 'Gel X', 'Russian manicure', 'Acrylic nails', 'Nail art', 'Pedicure'],
  eyelash_technician: ['Classic lash extensions', 'Hybrid lash extensions', 'Volume lash extensions', 'Lash lift', 'Lash fill'],
  eyebrow_technician: ['Brow lamination', 'Brow tint', 'Microblading', 'Brow shaping', 'Henna brows'],
  waxing_specialist: ['Brazilian wax', 'Brow waxing', 'Full leg wax', 'Sugaring', 'Bikini wax'],
  esthetician: ['Facial', 'Dermaplaning', 'Chemical peel', 'Acne facial', 'Hydrating facial'],
  tattoo_artist: ['Fine line tattoo', 'Black and gray realism', 'American traditional tattoo', 'Microrealism', 'Tattoo cover up'],
  massage_therapist: ['Deep tissue massage', 'Swedish massage', 'Prenatal massage', 'Sports massage', 'Hot stone massage'],
  makeup_artist: ['Bridal makeup', 'Soft glam makeup', 'Full glam makeup', 'Airbrush makeup'],
  wedding_services: ['Bridal hair', 'Bridal makeup', 'Wedding updo', 'Bridesmaid hair'],
  permanent_makeup_artist: ['Powder brows', 'Lip blush', 'Microblading', 'Permanent eyeliner'],
  threading_specialist: ['Eyebrow threading', 'Full face threading'],
  spray_tan_specialist: ['Spray tan', 'Bridal spray tan', 'Mobile spray tan'],
};
// Order of the profession menu: the trades most customers search first.
const PROFESSION_ORDER = ['barber', 'stylist', 'colorist', 'nail_technician', 'eyelash_technician', 'eyebrow_technician', 'waxing_specialist', 'esthetician', 'massage_therapist', 'tattoo_artist', 'makeup_artist', 'permanent_makeup_artist', 'threading_specialist', 'spray_tan_specialist', 'wedding_services'].filter((v) => CATEGORY_VALUES.has(v));

function text(value, max = 100) { return String(value == null ? '' : value).trim().slice(0, max); }
function flag(value) { return value === '1' || value === 'true' || value === 'on'; }

function parse(query) {
  const requestedCategory = text(query.category, 40);
  const type = RESULT_TYPES.has(text(query.type, 20)) ? text(query.type, 20) : 'all';
  const radius = geo.parseRadius(query.radius) ?? 5;
  const latText = text(query.lat, 30); const lonText = text(query.lon, 30);
  const lat = Number(latText); const lon = Number(lonText);
  const hasGps = latText !== '' && lonText !== '' && Number.isFinite(lat) && lat >= -90 && lat <= 90 && Number.isFinite(lon) && lon >= -180 && lon <= 180;
  const page = Math.min(Math.max(parseInt(text(query.page, 3), 10) || 1, 1), MAX_PAGE);
  return {
    q: text(query.q), city: hasGps ? '' : text(query.city), category: CATEGORY_VALUES.has(requestedCategory) ? requestedCategory : '',
    type, radius, hasGps, lat: hasGps ? lat : null, lon: hasGps ? lon : null, page, exact: flag(query.exact),
    filters: { book: flag(query.book), rating: flag(query.rating), open: flag(query.open), verified: flag(query.verified) },
  };
}

// Resolve where to search: GPS, a resolvable city/ZIP (distance search) or plain location text (name match).
function locate(params, place) {
  if (params.hasGps) return { area: geo.searchArea(params.lat, params.lon, params.radius), label: 'your location', short: 'you', center: null };
  if (!place) return { area: null, label: '', short: '', center: null };
  const center = geo.resolveSearchCenter(place);
  if (center) return { area: { ...geo.searchArea(center.latitude, center.longitude, params.radius), centerCity: center.zip ? null : { city: center.city, state: center.state } }, label: center.zip ? `ZIP ${center.zip} (${center.label})` : center.label, short: center.zip || center.label, center };
  return { area: null, label: place, short: place, center: null, textOnly: true };
}

function execute(params, understood, where, overrides = {}) {
  const textQuery = overrides.text ?? understood.text;
  const base = { text: textQuery, softText: understood.softText, category: understood.category, area: where.area, locationText: where.textOnly ? where.short : '', filters: params.filters };
  const wantPros = params.type !== 'businesses'; const wantShops = params.type !== 'professionals';
  const prosLimit = params.type === 'all' ? ALL_PROS : PAGE_SIZE; const shopsLimit = params.type === 'all' ? ALL_SHOPS : PAGE_SIZE;
  const offset = params.type === 'all' ? 0 : (params.page - 1) * PAGE_SIZE;
  // One paged query for the visible type and a COUNT for the other tab's badge.
  const proRows = wantPros ? engine.run(engine.proSearch({ ...base, limit: prosLimit, offset })) : [];
  const shopRows = wantShops ? engine.run(engine.shopSearch({ ...base, limit: shopsLimit, offset })) : [];
  const proTotal = wantPros ? Number(proRows[0]?.total_count || 0) : engine.count(engine.proSearch({ ...base, countOnly: true }));
  const shopTotal = wantShops ? Number(shopRows[0]?.total_count || 0) : engine.count(engine.shopSearch({ ...base, countOnly: true }));
  // Offsets past the end return no rows, so totals come from the first page when needed.
  return { proRows, shopRows, proTotal: proRows.length ? proTotal : (offset && wantPros ? engine.count(engine.proSearch({ ...base, countOnly: true })) : proTotal), shopTotal, facets: proRows[0] || {}, text: textQuery };
}

function search(params, { isPlace = geo.isKnownPlace } = {}) {
  const understood = searchQuery.understand({ q: params.q, city: params.city, category: params.category }, { isPlace });
  const where = locate(params, understood.place);
  let result = execute(params, understood, where);
  let corrected = '';
  // Spelling tolerance: only when the words as typed find nothing at all, try the vocabulary correction.
  if (!params.exact && understood.text && result.proTotal + result.shopTotal === 0) {
    const fix = searchQuery.correct(understood.text);
    if (fix) {
      const fixedUnderstanding = searchQuery.understand({ q: fix, city: understood.place, category: params.category }, { isPlace });
      const retry = execute(params, fixedUnderstanding, where);
      if (retry.proTotal + retry.shopTotal > 0) { result = retry; corrected = fix; Object.assign(understood, { text: fixedUnderstanding.text, softText: fixedUnderstanding.softText, category: fixedUnderstanding.category, professionFromQuery: fixedUnderstanding.professionFromQuery }); }
    }
  }
  // Nothing within the radius: say how many there are at the widest distance (one COUNT, empty results only).
  let widerCount = 0;
  if (where.area && result.proTotal + result.shopTotal === 0 && params.radius < 19) {
    const wide = { ...where, area: where.center ? { ...geo.searchArea(where.center.latitude, where.center.longitude, 19), centerCity: where.area.centerCity } : geo.searchArea(params.lat, params.lon, 19) };
    const base = { text: understood.text, softText: understood.softText, category: understood.category, area: wide.area, filters: params.filters };
    widerCount = (params.type !== 'businesses' ? engine.count(engine.proSearch({ ...base, countOnly: true })) : 0) + (params.type !== 'professionals' ? engine.count(engine.shopSearch({ ...base, countOnly: true })) : 0);
  }
  return { understood, where, result, corrected, widerCount };
}

function hydrate(result, query) {
  const pros = hydratePros(result.proRows.map((row) => ({ ...row, latitude: row.latitude, longitude: row.longitude })));
  const byId = new Map(result.proRows.map((row) => [Number(row.id), row]));
  return pros.map((pro) => {
    const row = byId.get(Number(pro.id)) || {};
    const distance = row.distance_miles == null ? null : Number(row.distance_miles);
    return { ...pro, distanceMiles: Number.isFinite(distance) ? distance : null, distanceKind: row.distance_kind || '', search_score: row.search_score, matchReason: query ? specialtySearch.explain(pro, query) : '' };
  });
}

// ---------------------------------------------------------------- rendering
function link(state, overrides) {
  const merged = { q: state.q, city: state.city, category: state.category, type: state.type === 'all' ? '' : state.type, radius: state.radius === 5 ? '' : state.radius, lat: state.lat ?? '', lon: state.lon ?? '', book: state.filters.book ? 1 : '', rating: state.filters.rating ? 1 : '', open: state.filters.open ? 1 : '', verified: state.filters.verified ? 1 : '', exact: state.exact ? 1 : '', ...overrides };
  if (merged.lat !== '' && merged.lat != null) merged.city = '';
  const qs = new URLSearchParams(Object.entries(merged).filter(([, v]) => v !== '' && v !== null && v !== undefined && v !== false));
  const s = qs.toString();
  return '/search' + (s ? '?' + s : '');
}
function distanceLabel(item) {
  if (item.distanceMiles == null) return '';
  if (item.distanceKind === 'exact') return `${item.distanceMiles.toFixed(1)} mi away`;
  if (item.distanceKind === 'zip') return item.distanceMiles < 1 ? 'Under 1 mi away' : `About ${Math.round(item.distanceMiles)} mi away`;
  return item.city ? `In ${item.city}` : '';
}
const ICON = {
  search: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="11" cy="11" r="6.5" stroke="currentColor" stroke-width="2"/><path d="m20 20-4.2-4.2" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  locate: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 2v3M12 19v3M2 12h3M19 12h3" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="12" cy="12" r="6" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="2" fill="currentColor"/></svg>',
  chevron: '<svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="m5 8 5 5 5-5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  close: '<svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="m6 6 8 8M14 6l-8 8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  check: '<svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="m5 10.5 3.2 3L15 7" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
};

function stripPlace(q, understood) {
  const raw = String(q || '');
  const at = raw.toLowerCase().lastIndexOf(String(understood.placeFromQuery || '').toLowerCase());
  if (at <= 0) return raw;
  return raw.slice(0, at).replace(/\s+(?:in|near|around)\s*$/i, '').trim() || raw;
}

function searchForm(state, placeValue) {
  const usingGps = state.lat != null;
  return `<form class="gb-search-form tv-search-form" method="GET" action="/search" role="search" data-search-form data-no-radius>
    <div class="gb-search-field tv-suggest" data-suggest="what">
      <label for="refine-q">What</label>
      <input id="refine-q" type="text" inputmode="search" name="q" maxlength="100" value="${escapeHtml(state.q)}" placeholder="Service, specialty, or name" autocomplete="off" enterkeyhint="search" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="refine-q-list" />
      <div id="refine-q-list" class="tv-suggest-list" role="listbox" aria-label="Suggestions" hidden></div>
    </div>
    <div class="gb-search-field tv-suggest" data-suggest="where">
      <label for="refine-city">Where</label>
      <input id="refine-city" type="text" name="city" maxlength="100" value="${escapeHtml(usingGps ? 'Current location' : placeValue)}" placeholder="City or ZIP" autocomplete="off" enterkeyhint="search" data-gps-ready="1" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="refine-city-list" />
      <button type="button" class="tv-locate-btn" data-locate aria-label="Use my current location" title="Use my current location">${ICON.locate}</button>
      <div id="refine-city-list" class="tv-suggest-list" role="listbox" aria-label="Places" hidden></div>
      <input type="hidden" name="lat" value="${usingGps ? escapeHtml(String(state.lat)) : ''}" data-geo-lat /><input type="hidden" name="lon" value="${usingGps ? escapeHtml(String(state.lon)) : ''}" data-geo-lon />
    </div>
    ${state.category && !state.categoryFromQuery ? `<input type="hidden" name="category" value="${escapeHtml(state.category)}" />` : ''}${state.type !== 'all' ? `<input type="hidden" name="type" value="${escapeHtml(state.type)}" />` : ''}${state.radius !== 5 ? `<input type="hidden" name="radius" value="${state.radius}" />` : ''}
    <button class="btn gb-search-submit" type="submit">${ICON.search}<span>Search</span></button>
  </form>`;
}

function chipMenu(id, label, active, items, title) {
  return `<details class="tv-chip-menu" data-chip-menu>
    <summary class="tv-chip${active ? ' is-active' : ''}" aria-haspopup="true"><span>${label}</span>${ICON.chevron}</summary>
    <div class="tv-menu" role="menu" aria-label="${escapeHtml(title)}"><div class="tv-menu-head"><strong>${escapeHtml(title)}</strong></div>${items.map((item) => `<a role="menuitemradio" aria-checked="${item.selected ? 'true' : 'false'}" class="tv-menu-item${item.selected ? ' is-selected' : ''}" href="${escapeHtml(item.href)}">${escapeHtml(item.label)}${item.selected ? ICON.check : ''}</a>`).join('')}</div>
  </details>`;
}

function filterBar(state, facets, hasArea) {
  const profItems = [{ label: 'All services', href: link(state, { category: '', q: state.categoryFromQuery ? '' : state.q, page: '' }), selected: !state.category }]
    .concat(PROFESSION_ORDER.map((value) => ({ label: PLURAL[value] || categoryPlural(value), href: link(state, { category: value, q: state.categoryFromQuery ? '' : state.q, page: '' }), selected: state.category === value })));
  const distItems = RADIUS_CHOICES.map((m) => ({ label: `Within ${m} mile${m === 1 ? '' : 's'}`, href: link(state, { radius: m, page: '' }), selected: state.radius === m }));
  const toggle = (key, label, show) => (show || state.filters[key]) ? `<a class="tv-chip${state.filters[key] ? ' is-active' : ''}" role="switch" aria-checked="${state.filters[key] ? 'true' : 'false'}" href="${escapeHtml(link(state, { [key]: state.filters[key] ? '' : 1, page: '' }))}">${state.filters[key] ? ICON.check : ''}<span>${label}</span></a>` : '';
  const anyFilter = state.category || state.filters.book || state.filters.rating || state.filters.open || state.filters.verified || state.radius !== 5;
  return `<div class="tv-filterbar" role="toolbar" aria-label="Filter results">
    ${chipMenu('prof', escapeHtml(state.category ? (PLURAL[state.category] || categoryPlural(state.category)) : 'Profession'), Boolean(state.category), profItems, 'Profession')}
    ${hasArea ? chipMenu('dist', `Within ${state.radius} mi`, state.radius !== 5, distItems, 'Distance') : ''}
    ${toggle('book', 'Books online', Number(facets.bookable_count) > 0)}
    ${toggle('rating', 'Rated 4+', Number(facets.rated_count) > 0)}
    ${toggle('open', 'Openings today', Number(facets.open_count) > 0)}
    ${toggle('verified', 'License verified', Number(facets.verified_count) > 0)}
    ${anyFilter ? `<a class="tv-chip tv-chip-clear" href="${escapeHtml(link(state, { category: '', radius: '', book: '', rating: '', open: '', verified: '', page: '', q: state.categoryFromQuery ? '' : state.q }))}">Clear filters</a>` : ''}
  </div>`;
}

function specialtyRow(state) {
  const list = POPULAR_SPECIALTIES[state.category];
  if (!list) return '';
  const current = String(state.q || '').toLowerCase();
  return `<nav class="tv-specialties" aria-label="Popular ${escapeHtml((PLURAL[state.category] || '').toLowerCase())} specialties"><span class="tv-specialties-label">Popular</span>${list.map((label) => {
    const on = current === label.toLowerCase();
    return `<a class="tv-pill${on ? ' is-active' : ''}" href="${escapeHtml(link(state, { q: on ? '' : label, category: state.category, page: '' }))}"${on ? ' aria-current="true"' : ''}>${escapeHtml(label)}</a>`;
  }).join('')}</nav>`;
}

// Photo shortcuts to the most-searched trades (illustrative photos, never shown as a listing's own).
function serviceRow(state, photos) {
  if (!photos.length) return '';
  return `<nav class="gb-svc-row" aria-label="Browse by service">${photos.map((item) => `<a href="${escapeHtml(link(state, { category: item.value, q: state.categoryFromQuery ? '' : state.q, page: '' }))}"><img src="${escapeHtml(item.img)}" alt="" width="72" height="72" loading="lazy" decoding="async" /><span>${escapeHtml(item.label)}</span></a>`).join('')}</nav>`;
}

function tabs(state, proTotal, shopTotal) {
  const fmt = (n) => n > 999 ? '999+' : String(n);
  const tab = (value, label, n) => `<a class="tv-tab${state.type === value ? ' is-active' : ''}" href="${escapeHtml(link(state, { type: value === 'all' ? '' : value, page: '' }))}"${state.type === value ? ' aria-current="page"' : ''}>${label}${n == null ? '' : ` <span class="tv-tab-count">${fmt(n)}</span>`}</a>`;
  return `<nav class="tv-tabs" aria-label="Result type">${tab('all', 'All', null)}${tab('professionals', 'Professionals', proTotal)}${tab('businesses', 'Businesses', shopTotal)}</nav>`;
}

function render(ctx, { proCard, businessCard, savedIdsFor, servicePhotos = [] }) {
  const params = parse(ctx.query);
  const outcome = search(params);
  const { understood, where, result, corrected, widerCount } = outcome;
  const state = { ...params, category: understood.category, categoryFromQuery: Boolean(understood.professionFromQuery) && !params.category, city: params.city || understood.placeFromQuery || '' };
  // A trade typed in the box keeps the typed words in the box; links built from this state keep them too.
  if (understood.professionFromQuery && params.category && params.category !== understood.category) state.categoryFromQuery = true;
  // "barber in aurora" -> What: barber, Where: Aurora, CO, so the form and every link start from what we understood.
  const placeValue = params.city || (understood.placeFromQuery ? (where.center ? (where.center.zip || where.center.label) : understood.placeFromQuery) : '');
  if (understood.placeFromQuery && !params.city) { state.q = stripPlace(params.q, understood); state.city = placeValue; }
  const queryForExplain = result.text || understood.softText || '';
  const pros = hydrate(result, result.text);
  const shops = result.shopRows.map((row) => ({ ...row, distanceMiles: row.distance_miles == null ? null : Number(row.distance_miles), distanceKind: row.distance_kind || '' }));
  attachShopCategories(shops);
  const savedIds = savedIdsFor(pros);
  const total = result.proTotal + result.shopTotal;
  const hasArea = Boolean(where.area);

  const what = understood.category ? (PLURAL[understood.category] || categoryPlural(understood.category)) : (result.text ? `“${result.text}”` : (params.type === 'businesses' ? 'Businesses' : params.type === 'professionals' ? 'Professionals' : 'Beauty & wellness pros'));
  const heading = what + (understood.category && result.text ? ` · ${result.text}` : '') + (where.short ? ` near ${where.short}` : '');
  const counts = [result.proTotal ? `${result.proTotal.toLocaleString('en-US')} professional${result.proTotal === 1 ? '' : 's'}` : '', result.shopTotal ? `${result.shopTotal.toLocaleString('en-US')} business${result.shopTotal === 1 ? '' : 'es'}` : ''].filter(Boolean).join(' · ');
  const scope = hasArea ? ` ${where.area.centerCity ? 'in or ' : ''}within ${params.radius} mile${params.radius === 1 ? '' : 's'} of ${escapeHtml(where.label)}` : (where.textOnly ? ` matching “${escapeHtml(where.label)}”` : '');

  const notes = [];
  if (corrected) notes.push(`<p class="tv-note tv-note-fix">Showing results for <strong>${escapeHtml(corrected)}</strong>. <a href="${escapeHtml(link(state, { q: params.q, exact: 1, page: '' }))}">Search instead for “${escapeHtml(params.q)}”</a></p>`);
  if (understood.nearMe && !hasArea) notes.push(`<p class="tv-note">Add a city or ZIP, or <button type="button" class="tv-link-btn" data-use-location>use your current location</button>, to see who’s closest.</p>`);
  if (where.textOnly) notes.push(`<p class="tv-note">We couldn’t map “${escapeHtml(where.label)}”, so these listings match it by name. Add the state (like “Denver, CO”) or a ZIP code to search by distance.</p>`);
  const relatedOnly = result.text && specialtySearch.inferredCategories(result.text).length > 0 && pros.length > 0 && pros.every((pro) => !pro.matchReason);
  if (relatedOnly) notes.push(`<p class="tv-note">No profiles mention “${escapeHtml(result.text)}” yet, so these are ${escapeHtml(specialtySearch.inferredCategories(result.text).map((c) => categoryPlural(c).toLowerCase()).join(' and '))}${shops.length ? ' and salons' : ''} who usually offer it. Confirm the service when you book.</p>`);
  const approx = [...pros, ...shops].some((item) => item.distanceKind && item.distanceKind !== 'exact');

  const proGrid = pros.length ? `<div class="pro-grid tv-results" data-results="professionals">${pros.map((pro) => proCard({ ...pro, distanceText: distanceLabel(pro) }, ctx, savedIds)).join('')}</div>` : '';
  const shopGrid = shops.length ? `<div class="pro-grid tv-results" data-results="businesses">${shops.map((shop) => businessCard({ ...shop, distanceText: distanceLabel(shop) })).join('')}</div>` : '';
  const more = (shown, totalN, type) => {
    const offset = params.type === 'all' ? 0 : (params.page - 1) * PAGE_SIZE;
    if (params.type === 'all') return totalN > shown ? `<div class="tv-more"><a class="btn secondary" href="${escapeHtml(link(state, { type, page: '' }))}">See all ${totalN.toLocaleString('en-US')} ${type === 'businesses' ? 'businesses' : 'professionals'}</a></div>` : '';
    const next = offset + shown < totalN && params.page < MAX_PAGE;
    const range = totalN ? `<p class="tv-range">Showing ${(offset + 1).toLocaleString('en-US')}–${(offset + shown).toLocaleString('en-US')} of ${totalN.toLocaleString('en-US')}</p>` : '';
    return `<div class="tv-more" data-more>${range}${next ? `<a class="btn secondary" data-load-more href="${escapeHtml(link(state, { page: params.page + 1 }))}">Show more</a>` : ''}</div>`;
  };

  let resultsHtml;
  if (!total) {
    const actions = [
      hasArea && params.radius < 19 && widerCount > 0 ? `<a class="btn" href="${escapeHtml(link(state, { radius: 19, page: '' }))}">See ${widerCount.toLocaleString('en-US')} within 19 miles</a>` : '',
      (state.filters.book || state.filters.rating || state.filters.open || state.filters.verified) ? `<a class="btn secondary" href="${escapeHtml(link(state, { book: '', rating: '', open: '', verified: '', page: '' }))}">Remove filters</a>` : '',
      understood.category && result.text ? `<a class="btn secondary" href="${escapeHtml(link(state, { q: '', page: '' }))}">All ${escapeHtml((PLURAL[understood.category] || '').toLowerCase())}${where.short ? ' near ' + escapeHtml(where.short) : ''}</a>` : '',
      understood.category && !result.text ? `<a class="btn secondary" href="${escapeHtml(link(state, { category: '', q: '', page: '' }))}">All services</a>` : '',
    ].filter(Boolean).join('');
    const ideas = ['Skin fade', 'Balayage', 'Gel manicure', 'Lash lift', 'Brow lamination', 'Deep tissue massage'].map((label) => `<a class="tv-pill" href="${escapeHtml(link(state, { q: label, category: '', page: '', exact: '' }))}">${label}</a>`).join('');
    resultsHtml = `<div class="empty-state tv-empty"><h2>No matches${where.short ? ' near ' + escapeHtml(where.short) : ''} yet</h2><p>${hasArea && widerCount ? `There ${widerCount === 1 ? 'is' : 'are'} ${widerCount.toLocaleString('en-US')} within 19 miles.` : 'Try a broader search, or check the spelling of a name.'}</p>${actions ? `<div class="empty-search-actions">${actions}</div>` : ''}<div class="tv-empty-ideas"><span>Popular right now</span>${ideas}</div></div>`;
  } else if (params.type === 'all') {
    resultsHtml = (pros.length ? `<section class="tv-section" aria-labelledby="tv-pros-h"><div class="tv-section-head"><h2 id="tv-pros-h">Professionals <span>${result.proTotal.toLocaleString('en-US')}</span></h2></div>${proGrid}${more(pros.length, result.proTotal, 'professionals')}</section>` : '')
      + (shops.length ? `<section class="tv-section" aria-labelledby="tv-shops-h"><div class="tv-section-head"><h2 id="tv-shops-h">Businesses <span>${result.shopTotal.toLocaleString('en-US')}</span></h2><p>Salons, studios and shops that bring several professionals together.</p></div>${shopGrid}${more(shops.length, result.shopTotal, 'businesses')}</section>` : '');
  } else {
    resultsHtml = params.type === 'businesses' ? `${shopGrid}${more(shops.length, result.shopTotal, 'businesses')}` : `${proGrid}${more(pros.length, result.proTotal, 'professionals')}`;
  }

  const body = `<section class="section container search-results-page tv-search" data-search-page>
  <button type="button" class="tv-search-summary" data-search-summary aria-expanded="false" aria-controls="tv-refine" hidden>${ICON.search}<span><strong>${escapeHtml(result.text || understood.softText || (understood.category ? (PLURAL[understood.category] || '') : 'All services'))}</strong><span>${escapeHtml(where.short === 'you' ? 'Near you' : (where.short || 'Anywhere'))}${hasArea ? ` · ${params.radius} mi` : ''}</span></span><em>Edit</em></button>
  <div class="gb-search gb-refine" id="tv-refine">${searchForm(state, placeValue)}</div>
  ${filterBar(state, result.facets, hasArea)}
  ${state.category ? specialtyRow(state) : serviceRow(state, servicePhotos)}
  <div class="tv-results-head">
    <div><h1>${escapeHtml(heading)}</h1><p class="tv-count" aria-live="polite">${total ? `${counts}${scope}` : `0 results${scope}`}</p></div>
    ${tabs(state, result.proTotal, result.shopTotal)}
  </div>
  ${notes.join('')}
  <div class="tv-results-wrap" data-results-wrap>${resultsHtml}</div>
  ${approx ? '<p class="tv-footnote">Listings without an exact address are placed at their ZIP code or city center, so distances are approximate.</p>' : ''}
</section>
<script src="/specialty-suggestions.js?v=2" defer></script><script src="/search-suggest.js?v=1" defer></script><script src="/search-page.js?v=1" defer></script>`;
  return { body, params, understood, where, total, queryForExplain, page: params.page, state };
}

// One query for all listed shops (no per-shop lookups).
function attachShopCategories(shops) {
  const db = require('../db');
  const ids = [...new Set(shops.map((shop) => Number(shop.id)).filter(Number.isInteger))];
  if (!ids.length) return;
  try {
    const rows = db.prepare(`SELECT shop_id, category FROM shop_categories WHERE shop_id IN (${ids.map(() => '?').join(',')}) ORDER BY category`).all(...ids);
    const byShop = new Map();
    for (const row of rows) { const key = Number(row.shop_id); if (!byShop.has(key)) byShop.set(key, []); byShop.get(key).push(row.category); }
    for (const shop of shops) shop.categories = byShop.get(Number(shop.id)) || [];
  } catch (_) { /* shop_categories not migrated */ }
}

module.exports = { parse, search, render, link, distanceLabel, POPULAR_SPECIALTIES, PROFESSION_ORDER, PLURAL, SHORT, RADIUS_CHOICES, PAGE_SIZE };
