'use strict';
const { recordSearch } = require('../lib/marketplace-events');
const { isLikelyHuman } = require('../lib/shop-analytics');

const db = require('../db');
const { favoriteIds, favoriteControl } = require('../lib/favorites');
const { layout } = require('../lib/layout');
const { send, redirect, flashFromQuery } = require('../lib/http');
const { escapeHtml, money, slugCategory, avgRating } = require('../lib/util');
const { isDirectoryPage } = require('../lib/booking-platforms');
const { isProPubliclyVisible } = require('../lib/subscription');
const { sendNotFound } = require('../lib/not-found');
const profilePage = require('../lib/profile-page');
const businessTeam = require('../lib/business-team');
const { hydratePros } = require('../lib/pro-listing-data');
const { suggestPlaces } = require('../lib/geo-search');
const searchPage = require('../lib/search-page');
const searchSuggest = require('../lib/search-suggest');
const { PROFESSIONAL_CATEGORIES, PROFESSIONAL_CATEGORY_VALUES } = require('../lib/pro-categories');
const { shopCategoryLabel } = require('../lib/shop-categories');

const CATEGORIES = [{ value: '', label: 'All services' }, ...PROFESSIONAL_CATEGORIES.map((item) => ({ value: item.value, label: item.plural }))];
const CATEGORY_VALUES = new Set(['', ...PROFESSIONAL_CATEGORY_VALUES]);
function sendJson(res, payload, maxAge) {
  res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': `public, max-age=60, s-maxage=${Number(maxAge) || 60}, stale-while-revalidate=86400` });
  res.end(JSON.stringify(payload));
}

function queryText(value, max = 100) { return String(value || '').trim().slice(0, max); }
// Location text when no map center is known. "Lakewood, CO" must match city = Lakewood and state = CO; matching the
// whole string against the city column found nothing for any "City, ST" search.
function textLocationFilter(value, prefix = '') {
  const parts = String(value || '').split(',').map((part) => part.trim()).filter(Boolean);
  if (parts.length === 2 && parts[0] && /^[A-Za-z]{2}$/.test(parts[1])) return { sql: ` AND LOWER(${prefix}city) = LOWER(?) AND UPPER(${prefix}state) = ?`, args: [parts[0], parts[1].toUpperCase()] };
  const like = likeValue(value);
  return { sql: ` AND (${prefix}city LIKE ? ESCAPE '\\' OR ${prefix}state LIKE ? ESCAPE '\\' OR ${prefix}zip_code LIKE ? ESCAPE '\\')`, args: [like, like, like] };
}
function likeValue(value) { return '%' + String(value).replace(/[\\%_]/g, (char) => '\\' + char) + '%'; }
// The professional's own booking page, or '' when the stored link is unsafe or only a marketplace search page.
function directBookingUrl(value) {
  const url = safeExternalUrl(value);
  return url && !isDirectoryPage(url) ? url : '';
}
function safeExternalUrl(value) {
  const clean = String(value || '').trim();
  if (!clean || clean.length > 2048) return '';
  try { const url = new URL(clean); if (!['http:', 'https:'].includes(url.protocol) || !url.hostname) return ''; url.username = ''; url.password = ''; return url.toString(); } catch (_) { return ''; }
}
function categoryBadges(categories) { return (categories || []).map((category) => `<span class="badge category">${escapeHtml(slugCategory(category))}</span>`).join(' '); }
function verifiedBadge() { return `<span class="verified-badge" title="License verified by Tovara" aria-label="License verified by Tovara"><svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2.5l2.2 2.1 3-.4.9 2.9 2.7 1.4-.9 2.9 1.3 2.7-2.4 1.8-.1 3-3 .5-2 2.3-2.7-1.3-2.7 1.3-2-2.3-3-.5-.1-3-2.4-1.8 1.3-2.7-.9-2.9 2.7-1.4.9-2.9 3 .4L12 2.5z"/><path d="M8.4 12.1l2.2 2.2 5-5" fill="none" stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></span>`; }

// Service shortcuts with illustrative photos at the top of search results.
const SEARCH_SERVICE_PHOTOS = [
  { value: 'barber', label: 'Barbers', img: '/images/editorial/tile-barber-thumb.webp' },
  { value: 'stylist', label: 'Hair', img: '/images/editorial/tile-stylist-thumb.webp' },
  { value: 'nail_technician', label: 'Nails', img: '/images/editorial/tile-nails-thumb.webp' },
  { value: 'eyelash_technician', label: 'Lashes', img: '/images/editorial/tile-lashes-thumb.webp' },
  { value: 'eyebrow_technician', label: 'Brows', img: '/images/editorial/tile-brows-thumb.webp' },
  { value: 'massage_therapist', label: 'Massage', img: '/images/editorial/massage-thumb.webp' },
  { value: 'tattoo_artist', label: 'Tattoo', img: '/images/editorial/tile-tattoo-thumb.webp' },
];

const CARD_ICONS = {
  pin: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z" stroke="currentColor" stroke-width="1.8"/><circle cx="12" cy="10" r="2.6" stroke="currentColor" stroke-width="1.8"/></svg>',
  person: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="8" r="3.6" stroke="currentColor" stroke-width="1.8"/><path d="M5 20c.9-3.6 3.6-5.6 7-5.6s6.1 2 7 5.6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  store: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 9.5 5.4 5h13.2L20 9.5M4 9.5h16M4 9.5c0 1.5 1.2 2.5 2.7 2.5s2.6-1 2.6-2.5c0 1.5 1.2 2.5 2.7 2.5s2.7-1 2.7-2.5c0 1.5 1.1 2.5 2.6 2.5S20 11 20 9.5M5.5 12v7h13v-7M10 19v-4h4v4" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>',
};
function proCard(pro, ctx, savedIds) {
  const prices = (pro.services || []).map((s) => Number(s.price)).filter((n) => Number.isFinite(n) && n > 0); // free consultations are not a starting price
  const startingPrice = prices.length ? money(Math.min(...prices)) + '+' : (pro.price_min ? money(pro.price_min) + '+' : '');
  const ratingHtml = pro.rating != null
    ? `<div class="market-rating"><span class="market-star" aria-hidden="true">★</span><strong>${pro.rating}</strong><span class="market-review-count">(${pro.reviewCount} review${pro.reviewCount === 1 ? '' : 's'})</span></div>`
    : '';
  const specialties = (pro.categories || [pro.category]).filter(Boolean);
  const specialtyLabels = specialties.slice(0, 3).map((category) => escapeHtml(slugCategory(category))).join(' · ');
  const extraSpecialties = specialties.length > 3 ? ` <span class="market-specialty-more">+${specialties.length - 3}</span>` : '';
  const serviceNames = (pro.services || []).slice(0, 2).map((s) => escapeHtml(s.name)).join(' · ');
  const specialtyHtml = specialtyLabels ? `<div class="market-specialties" aria-label="Specialties">${specialtyLabels}${extraSpecialties}</div>` : '';
  const hasLocation = pro.latitude !== null && pro.latitude !== '' && pro.longitude !== null && pro.longitude !== '' && Number.isFinite(Number(pro.latitude)) && Number.isFinite(Number(pro.longitude));
  const locationAttrs = hasLocation ? ` data-lat="${Number(pro.latitude)}" data-lon="${Number(pro.longitude)}"` : '';
  const distanceHtml = pro.distanceText ? `<span class="market-distance">${escapeHtml(pro.distanceText)}</span>` : pro.cityOnly ? '<span class="market-distance">Distance unavailable</span>' : typeof pro.distanceMiles === 'number' && Number.isFinite(pro.distanceMiles) ? `<span class="market-distance">${pro.distanceMiles.toFixed(1)} mi</span>` : '';
  const workplaceHtml = pro.workplace_name && pro.workplace_name !== pro.business_name ? `<div class="market-workplace">${escapeHtml(pro.workplace_name)}</div>` : '';
  const ownPhoto = pro.profile_photo_url || (pro.coverPhoto && pro.coverPhoto.image_url) || '';
  // Only the professional's own photo is ever shown; no photo means a clean name-first card.
  const photoHtml = ownPhoto ? `<div class="market-cover"><img class="market-cover-img" src="${escapeHtml(ownPhoto)}" alt="${escapeHtml(pro.business_name)}" loading="lazy" decoding="async" onerror="this.closest('.favorite-card').classList.add('no-photo');this.parentNode.remove()" /></div>` : '';
  const claimAction = pro.claim_status === 'unclaimed' ? `<a class="market-claim-link" href="/pro/${pro.id}/claim">Is this you? Claim profile</a>` : '';
  const place = pro.city ? `<span class="market-place">${CARD_ICONS.pin}${escapeHtml(pro.city)}, ${escapeHtml(pro.state)}</span>` : '';
  const canBook = Boolean(directBookingUrl(pro.booking_url));
  const actions = `<div class="tv-card-actions">${canBook ? `<a class="btn tv-card-book" href="/book/${pro.id}?source=search" target="_blank" rel="noopener" aria-label="Book ${escapeHtml(pro.business_name)} (opens their booking site)">Book <span aria-hidden="true">↗</span></a>` : ''}<a class="btn secondary tv-card-view" href="/pro/${pro.id}">View profile</a></div>`;
  return `<div class="favorite-card tv-result tv-result-pro${ownPhoto ? ' has-photo' : ' no-photo'}"><a class="pro-card market-pro-card has-cover${ownPhoto ? '' : ' no-photo'}" href="/pro/${pro.id}"${locationAttrs}>
    ${photoHtml}
    <div class="market-pro-info">
      <span class="tv-kind">${CARD_ICONS.person}Professional</span>
      <div class="market-name-row"><h3>${escapeHtml(pro.business_name)}</h3>${pro.license_verified ? verifiedBadge() : ''}</div>
      ${pro.professional_handle ? `<div class="market-handle">@${escapeHtml(pro.professional_handle)}</div>` : ''}
      ${specialtyHtml}
      ${workplaceHtml}
      ${ratingHtml}
      ${pro.matchReason ? `<div class="market-match-reason">${escapeHtml(pro.matchReason)}</div>` : ''}
      ${serviceNames ? `<div class="market-service">${serviceNames}</div>` : ''}
      <div class="market-meta">${place}${distanceHtml}${startingPrice ? `<span class="market-price">From ${startingPrice}</span>` : ''}</div>
    </div>
  </a>${actions}${claimAction}${favoriteControl(pro, ctx, savedIds.has(Number(pro.id)))}</div>`;
}
function shopCategoryLabels(shop) {
  return (shop.categories || []).map(shopCategoryLabel).filter(Boolean);
}
function businessCard(shop) {
  // Owner content (logo, tagline, description) shows only once the owner publishes their page.
  const published = shop.claim_status === 'claimed' && Boolean(shop.profile_published_at);
  let logo = ''; try { const u = new URL(String(shop.logo_url || '')); if (['http:', 'https:'].includes(u.protocol)) logo = u.toString(); } catch (_) {}
  const location = [shop.city, shop.state].filter(Boolean).join(', ');
  const street = String(shop.street_address || '').trim();
  const labels = shopCategoryLabels(shop);
  const distanceHtml = shop.distanceText ? '<span class="market-distance">' + escapeHtml(shop.distanceText) + '</span>' : shop.cityOnly ? '<span class="distance-away">Distance unavailable</span>' : typeof shop.distanceMiles === 'number' && Number.isFinite(shop.distanceMiles) ? '<span class="distance-away">' + shop.distanceMiles.toFixed(1) + ' mi</span>' : '';
  const media = published && logo ? '<div class="market-cover"><img class="market-cover-img" src="' + escapeHtml(logo) + '" alt="" loading="lazy" onerror="this.closest(\'.favorite-card\').classList.add(\'no-photo\');this.parentNode.remove()" /></div>' : '';
  const action = shop.claim_status === 'unclaimed' ? 'View &amp; claim business' : 'View business';
  const summary = (published && (shop.tagline || shop.description)) ? escapeHtml(String(shop.tagline || shop.description).slice(0, 140)) : '';
  const bookUrl = published ? safeExternalUrl(shop.booking_url) : '';
  return '<div class="favorite-card tv-result tv-result-biz' + (media ? ' has-photo' : ' no-photo') + '"><a class="pro-card business-card has-cover' + (media ? '' : ' no-photo') + '" href="/shop/' + shop.id + '">' + media +
    '<div class="market-pro-info"><span class="tv-kind tv-kind-biz">' + CARD_ICONS.store + 'Business</span><div class="market-name-row"><h3>' + escapeHtml(shop.name) + '</h3>' + (shop.claim_status === 'claimed' ? '<span class="tv-claimed" title="Claimed by the business">Claimed</span>' : '') + '</div>' +
    '<div class="market-specialties">' + escapeHtml(labels.join(' · ') || 'Local service business') + '</div>' +
    (summary ? '<div class="market-service">' + summary + '</div>' : '') +
    '<div class="market-meta">' + (location ? '<span class="market-place">' + CARD_ICONS.pin + escapeHtml(street ? street + ', ' + location : location) + '</span>' : '') + distanceHtml + '</div>' +
    '</div></a><div class="tv-card-actions">' + (bookUrl ? '<a class="btn tv-card-book" href="' + escapeHtml(bookUrl) + '" target="_blank" rel="noopener">Book <span aria-hidden="true">↗</span></a>' : '') + '<a class="btn secondary tv-card-view view-profile" href="/shop/' + shop.id + '">' + action + '</a></div></div>';
}

module.exports = function (router) {
  router.get('/specialties', async (ctx) => {
    const catalog = require('../lib/service-catalog');
    const groups = PROFESSIONAL_CATEGORIES.map(category => `<section class="panel"><h2>${escapeHtml(category.plural)}</h2><div class="category-pills">${catalog.entries.filter(entry => entry.category === category.value).map(entry => `<a href="/search?type=professionals&q=${encodeURIComponent(entry.label)}">${escapeHtml(entry.label)}</a>`).join('')}</div></section>`).join('');
    const body = `<section class="section container"><h1>Explore services &amp; specialties</h1><p>${catalog.entries.length} profession-specific entries. This growing discovery catalog includes services, techniques, and styles—not a promise that any particular pro offers them. Search results are based on each pro’s actual profile.</p><p>Don’t see your specialty? <a href="/#find">Search any term</a>—we also check bios and About Me text.</p>${groups}<section class="panel"><h2>Catalog notes</h2><p>Curated starter vocabulary, not an exhaustive inventory. Researched October 13, 2026 using public service menus and style guides, with editorial additions and search aliases. Confirm services and any required credentials directly with the professional.</p><a href="/service-catalog.json">Download catalog JSON</a></section></section>`;
    send(ctx.res, layout({title:'Explore services & specialties',currentUser:ctx.currentUser,session:ctx.session,body}));
  });
  router.get('/', async (ctx) => {
    const featured = hydratePros(db.prepare('SELECT * FROM pro_profiles ORDER BY id DESC LIMIT 20').all()).sort((a, b) => (b.rating || 0) - (a.rating || 0)).slice(0, 6);
    const savedIds = favoriteIds(ctx, featured);
    const body = `<section class="hero"><div class="container"><h1>Find a local professional you can actually trust.</h1><p class="lede">Discover barbers, hairstylists, colorists, nail technicians, lash and brow professionals, waxing specialists, massage therapists, tattoo artists, and more — then book directly with the professional.</p><div class="search-card"><form method="GET" action="/search"><select name="category" aria-label="Service">${CATEGORIES.map((c) => `<option value="${c.value}">${c.label}</option>`).join('')}</select><input type="text" name="city" maxlength="100" placeholder="City or ZIP" /><select name="radius" aria-label="Search radius"><option value="1">1 mile</option><option value="2">2 miles</option><option value="3">3 miles</option><option value="4">4 miles</option><option value="5" selected>5 miles</option><option value="7">7 miles</option><option value="9">9 miles</option><option value="11">11 miles</option><option value="13">13 miles</option><option value="15">15 miles</option><option value="17">17 miles</option><option value="19">19 miles</option></select><input type="hidden" name="lat" value="" /><input type="hidden" name="lon" value="" /><input type="text" name="q" maxlength="100" placeholder="Name, @handle, or business" /><button class="btn" type="submit">Search</button></form></div><div class="category-pills">${CATEGORIES.filter((c) => c.value).map((c) => `<a href="/search?category=${c.value}">${c.label}</a>`).join('')}<a href="/search">Browse everyone</a></div><div class="seo-local-links"><strong>Explore Denver professionals</strong><div class="category-pills">${CATEGORIES.filter((item)=>item.value).map((item)=>`<a href="/discover/denver/${item.value}">${item.label} in Denver</a>`).join('')}</div></div></div></section><section class="section container discovery-page"><div class="section-head"><div><h2>Top-rated professionals</h2><p class="muted" style="margin:4px 0 0;">Explore local work, services, reviews, and booking options.</p></div><a class="btn secondary small" href="/search">See all</a></div><div class="pro-grid">${featured.map(pro => proCard(pro, ctx, savedIds)).join('') || '<p class="muted">No professionals listed yet.</p>'}</div></section><section class="section container"><div class="card" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:16px;"><div><h2 style="margin-bottom:4px;">Are you a personal-service professional?</h2><p style="margin:0;">Show your work, build trust, and send new clients straight to your booking page.</p></div><a class="btn" href="/signup?role=pro">Start 30 days free</a></div></section>`;
    send(ctx.res, layout({ title: 'Find trusted local pros', currentUser: ctx.currentUser, session: ctx.session, flash: flashFromQuery(ctx.query), body }));
  });

  router.get('/discover/:city/:category', async (ctx) => {
    const citySlug = queryText(ctx.params.city, 80).toLowerCase(); const category = queryText(ctx.params.category, 40);
    if (!/^[a-z0-9-]+$/.test(citySlug)) return sendNotFound(ctx);
    if (!CATEGORY_VALUES.has(category) || !category) return sendNotFound(ctx);
    const cityName = citySlug.split('-').filter(Boolean).map((part)=>part.charAt(0).toUpperCase()+part.slice(1)).join(' ');
    if (!cityName) return sendNotFound(ctx);
    const rows = db.prepare("SELECT * FROM pro_profiles WHERE LOWER(city) = LOWER(?) AND EXISTS (SELECT 1 FROM pro_categories pc WHERE pc.pro_id = pro_profiles.id AND pc.category = ?) ORDER BY id DESC LIMIT 100").all(cityName, category);
    const results = hydratePros(rows); const savedIds = favoriteIds(ctx, results); const categoryLabel = slugCategory(category); const canonical = 'https://gobookr.com/discover/' + encodeURIComponent(citySlug) + '/' + encodeURIComponent(category);
    const relatedCategories = new Set(db.prepare("SELECT DISTINCT pc.category FROM pro_profiles p JOIN pro_categories pc ON pc.pro_id=p.id WHERE LOWER(p.city)=LOWER(?)").all(cityName).map((row)=>row.category));
    const related = CATEGORIES.filter((item)=>item.value && item.value!==category && relatedCategories.has(item.value)).slice(0,8).map((item)=>`<a href="/discover/${encodeURIComponent(citySlug)}/${item.value}">${item.label} in ${escapeHtml(cityName)}</a>`).join('');
    const body = `<section class="section container search-results-page"><div class="results-toolbar"><div><a class="back-search" href="/search">‹ Browse all</a><h1>${escapeHtml(categoryLabel)} in ${escapeHtml(cityName)}</h1><p>${results.length ? `${results.length} local ${results.length === 1 ? 'professional' : 'professionals'} · ` : ''}Compare portfolios, reviews, services, and booking options.</p></div></div><div class="pro-grid">${results.map(pro=>proCard(pro,ctx,savedIds)).join('') || `<div class="empty-state"><h3>More professionals coming soon</h3><p>Try another service or browse all professionals near ${escapeHtml(cityName)}.</p><a class="btn secondary" href="/search?city=${encodeURIComponent(cityName)}">Browse ${escapeHtml(cityName)}</a></div>`}</div>${related ? `<nav class="seo-related" aria-label="Related local services"><h2>More professionals in ${escapeHtml(cityName)}</h2><div class="category-pills">${related}</div></nav>` : ''}</section>`;
    send(ctx.res, layout({ title:`${categoryLabel} in ${cityName}`, description:`Find ${categoryLabel.toLowerCase()} in ${cityName}. Compare local professionals, portfolios, reviews, services, and booking options on Tovara.`, canonical, robots:results.length ? 'index,follow' : 'noindex,follow', currentUser:ctx.currentUser, session:ctx.session, body }));
  });

  router.get('/openings', async (ctx) => {
    const city = queryText(ctx.query.city, 100);
    const requestedCategory = queryText(ctx.query.category, 40);
    const category = CATEGORY_VALUES.has(requestedCategory) ? requestedCategory : '';
    let openings = [];
    try {
      let sql = `SELECT mc.id AS campaign_id, mc.available_slots, mc.copy, mc.created_at, p.*
        FROM marketing_campaigns mc
        JOIN pro_profiles p ON p.id = mc.pro_id
        WHERE mc.status = 'published'
          AND mc.campaign_type IN ('openings-today','last-minute')
          AND mc.created_at >= CURRENT_DATE`;
      const args = [];
      if (city) { const loc = textLocationFilter(city, 'p.'); sql += loc.sql; args.push(...loc.args); }
      if (category) { sql += ' AND EXISTS (SELECT 1 FROM pro_categories pc WHERE pc.pro_id = p.id AND pc.category = ?)'; args.push(category); }
      sql += ' ORDER BY mc.created_at DESC LIMIT 100';
      openings = db.prepare(sql).all(...args);
    } catch (err) { console.error('Public openings unavailable', err); }
    const visible = hydratePros(openings);
    const savedIds = favoriteIds(ctx, visible);
    const cards = visible.map((pro) => {
      const slots = Array.isArray(pro.available_slots) ? pro.available_slots.filter(Boolean).slice(0, 8) : [];
      return `<div class="opening-card"><div class="opening-card-head"><span class="badge category">Available today</span><span class="muted">${slots.length} open ${slots.length === 1 ? 'time' : 'times'}</span></div>${proCard(pro, ctx, savedIds)}<div class="opening-times">${slots.map((slot) => `<span>${escapeHtml(slot)}</span>`).join('')}</div><a class="btn block" href="/pro/${pro.id}/opening">See today’s openings</a></div>`;
    }).join('');
    const categoryOptions = CATEGORIES.map((item) => `<option value="${escapeHtml(item.value)}"${item.value === category ? ' selected' : ''}>${escapeHtml(item.label)}</option>`).join('');
    const filter = `<form class="openings-filter" method="GET" action="/openings"><label><span>Service</span><select name="category">${categoryOptions}</select></label><label><span>City or ZIP</span><input name="city" value="${escapeHtml(city)}" maxlength="100" placeholder="Denver" /></label><button class="btn" type="submit">Find openings</button>${city || category ? '<a class="btn ghost" href="/openings">Clear</a>' : ''}</form>`;
    const summary = visible.length ? `${visible.length} professional${visible.length === 1 ? '' : 's'} with openings today` : 'No matching openings posted yet today';
    const openingCount = visible.reduce((total, pro) => total + (Array.isArray(pro.available_slots) ? pro.available_slots.filter(Boolean).length : 0), 0);
    const body = `<section class="section container"><div class="results-toolbar"><div><span class="badge category">Openings Today</span><h1>Appointments you can grab today</h1><p>These times were posted by local professionals today. Availability can change, so confirm the time on the professional's booking page.</p></div><a class="btn secondary" href="/search">Browse all professionals</a></div>${filter}<p class="openings-summary" aria-live="polite">${escapeHtml(summary)}${openingCount ? ` · ${openingCount} posted ${openingCount === 1 ? 'time' : 'times'}` : ''}</p><div class="openings-grid">${cards || '<div class="empty-state"><h3>No openings match that search yet</h3><p>Try another service or location, browse professionals nearby, or check back as pros post last-minute availability.</p><a class="btn" href="/search">Find a professional</a></div>'}</div></section>`;
    send(ctx.res, layout({ title: 'Openings Today', description: 'Find same-day appointments posted by local personal-service professionals on Tovara.', canonical: 'https://gobookr.com/openings', robots: city || category || !visible.length ? 'noindex,follow' : 'index,follow', currentUser: ctx.currentUser, session: ctx.session, body }));
  });

  router.get('/pro/:id/opening', async (ctx) => {
    const id = Number(ctx.params.id);
    if (!Number.isInteger(id) || id <= 0) return redirect(ctx.res, '/openings');
    const pro = hydratePros(db.prepare('SELECT * FROM pro_profiles WHERE id = ?').all(id))[0];
    if (!pro) return redirect(ctx.res, '/openings?error=' + encodeURIComponent('That professional is not currently available.'));
    let opening = null;
    try { opening = db.prepare("SELECT id, available_slots, copy FROM marketing_campaigns WHERE pro_id = ? AND status = 'published' AND campaign_type IN ('openings-today','last-minute') AND created_at >= CURRENT_DATE ORDER BY created_at DESC LIMIT 1").get(id) || null; } catch (err) { console.error('Opening detail unavailable', err); }
    if (!opening) return redirect(ctx.res, '/pro/' + id);
    const slots = Array.isArray(opening.available_slots) ? opening.available_slots.filter(Boolean).slice(0, 8) : [];
    const bookingHref = '/book/' + id + '?source=openings-today';
    const shareUrl = 'https://gobookr.com/pro/' + id + '/opening';
    const shareText = pro.business_name + ' has openings today on Tovara.';
    const body = `<section class="section container narrow"><a class="back-link" href="/openings">← Openings Today</a><div class="opening-detail"><span class="badge category">Available today</span><h1>${escapeHtml(pro.business_name)}</h1>${pro.city ? `<p class="muted">${escapeHtml(pro.city)}, ${escapeHtml(pro.state)}</p>` : ''}<p>${escapeHtml(opening.copy || 'I have openings today.')}</p><div class="opening-times opening-times-large">${slots.map((slot) => `<span>${escapeHtml(slot)}</span>`).join('')}</div>${directBookingUrl(pro.booking_url) ? `<a class="btn block" href="${bookingHref}">Check availability &amp; book</a>` : '<a class="btn block" href="/pro/' + id + '">View professional profile</a>'}<p class="helptext">Times are posted by the professional and can change. Confirm the appointment time on their booking page before making plans.</p><div class="opening-detail-actions"><button class="btn secondary block opening-share" type="button" data-share-url="${escapeHtml(shareUrl)}" data-share-text="${escapeHtml(shareText)}">Share these openings</button><a class="btn ghost block" href="/pro/${id}">See full profile &amp; work</a></div></div></section><script>(()=>{const b=document.querySelector('.opening-share');if(!b)return;b.addEventListener('click',async()=>{const data={title:'Openings Today · Tovara',text:b.dataset.shareText,url:b.dataset.shareUrl};try{if(navigator.share){await navigator.share(data);return;}await navigator.clipboard.writeText(data.url);b.textContent='Link copied';setTimeout(()=>b.textContent='Share these openings',1800);}catch(e){if(e&&e.name!=='AbortError')b.textContent='Copy the page link to share';}});})();</script>`;
    send(ctx.res, layout({ title: `Today's openings · ${pro.business_name}`, description: `See today's appointment openings posted by ${pro.business_name} on Tovara.`, canonical: shareUrl, shareImage: pro.profile_photo_url || pro.image_url || '', robots: 'noindex,follow', currentUser: ctx.currentUser, session: ctx.session, body }));
  });

  router.get('/search', async (ctx) => {
    const page = searchPage.render(ctx, { proCard, businessCard, savedIdsFor: (pros) => favoriteIds(ctx, pros), servicePhotos: SEARCH_SERVICE_PHOTOS });
    const { params, understood, where, total } = page;
    recordSearch({ req: ctx.req, category: understood.category, place: where.center ? where.center.label : (params.hasGps ? 'Current location' : where.label), hasQuery: Boolean(params.q), resultCount: total, page: params.page });
    const category = understood.category; const placeName = where.short === 'you' ? '' : where.short;
    const searchTitle = category ? `${slugCategory(category)} near ${placeName || 'you'}` : `Personal-service professionals${placeName ? ' near ' + placeName : ''}`;
    // Only plain category/location browse pages are worth indexing; filtered, paged and text searches are not.
    const indexable = !params.q && !params.hasGps && params.page === 1 && !Object.values(params.filters).some(Boolean) && params.type === 'all' && total > 0;
    send(ctx.res, layout({ title: searchTitle, description: `Find ${category ? slugCategory(category).toLowerCase() : 'personal-service professionals'}${placeName ? ' in ' + placeName : ''}. Compare profiles, work, reviews, and booking options on Tovara.`, canonical: 'https://gobookr.com/search' + (category ? '?category=' + encodeURIComponent(category) : ''), robots: indexable ? 'index,follow' : 'noindex,follow', currentUser: ctx.currentUser, session: ctx.session, body: page.body }));
  });

  // Autocomplete for the What box: trades and services from the catalog (no database), then matching
  // professional and business names (two small indexed-or-tiny queries, cached at the edge for 10 minutes).
  router.get('/api/search/suggest', async (ctx) => {
    const q = queryText(ctx.query.q, 60);
    const payload = searchSuggest.suggest(q, { near: queryText(ctx.query.near, 100) });
    sendJson(ctx.res, payload, q.length >= 2 ? 600 : 3600);
  });
  router.get('/api/search/places', async (ctx) => {
    sendJson(ctx.res, { places: suggestPlaces(queryText(ctx.query.q, 60), 6) }, 86400);
  });

  router.post('/dashboard/pro/location', async (ctx) => {
    if (!ctx.currentUser || ctx.currentUser.role !== 'pro') return send(ctx.res, 'Unauthorized', 401);
    const latitude = Number(ctx.body.latitude); const longitude = Number(ctx.body.longitude);
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) return send(ctx.res, 'Invalid location.', 400);
    const profile = db.prepare('SELECT id FROM pro_profiles WHERE user_id = ?').get(ctx.currentUser.id); if (!profile) return send(ctx.res, 'Professional profile not found.', 404);
    db.prepare('UPDATE pro_profiles SET latitude = ?, longitude = ? WHERE id = ?').run(latitude, longitude, profile.id); send(ctx.res, 'Location saved.');
  });

  router.get('/book/:id', async (ctx) => {
    const proId = Number(ctx.params.id);
    if (!Number.isInteger(proId) || proId <= 0) return sendNotFound(ctx, 'pro');
    const pro = db.prepare('SELECT id, booking_url FROM pro_profiles WHERE id = ?').get(proId);
    if (!pro || !isProPubliclyVisible(proId)) return sendNotFound(ctx, 'pro');
    const bookingUrl = directBookingUrl(pro.booking_url);
    if (!bookingUrl) return redirect(ctx.res, '/pro/' + proId + '?error=' + encodeURIComponent('Online booking is not connected yet.'));
    // Crawlers and link previews still get the redirect, but are not counted as booking clicks.
    if (isLikelyHuman(ctx.req)) try {
      db.prepare('INSERT INTO booking_clicks (pro_id, customer_user_id) VALUES (?, ?)').run(proId, ctx.currentUser ? ctx.currentUser.id : null);
      db.prepare("INSERT INTO pro_events (pro_id, event_type, actor_user_id, source) VALUES (?, 'booking_click', ?, ?)").run(proId, ctx.currentUser ? ctx.currentUser.id : null, queryText(ctx.query.source, 80).replace(/[^A-Za-z0-9._-]/g, '').slice(0, 80) || 'profile');
    } catch (err) {
      console.error('Booking click tracking failed', err);
    }
    redirect(ctx.res, bookingUrl);
  });

  router.get('/pro/:id', async (ctx) => {
    // /pro/123 and the shareable /pro/123-display-name both work; the number is what identifies the profile.
    const idMatch = /^(\d{1,12})(?:-[a-z0-9-]{0,80})?$/.exec(String(ctx.params.id || ''));
    const proId = idMatch ? Number(idMatch[1]) : NaN; if (!Number.isInteger(proId) || proId <= 0) return sendNotFound(ctx, 'pro');
    const pro = profilePage.loadPro(proId); if (!pro) return sendNotFound(ctx, 'pro');
    // Ownership comes from the signed-in session only: the professional account linked to this profile.
    const isOwnProfile = Boolean(ctx.currentUser && ctx.currentUser.role === 'pro' && pro.user_id != null && Number(pro.user_id) === Number(ctx.currentUser.id));
    if (!isOwnProfile && !isProPubliclyVisible(pro.id)) return sendNotFound(ctx, 'pro');
    if (!isOwnProfile && isLikelyHuman(ctx.req)) {
      try { db.prepare("INSERT INTO pro_events (pro_id, event_type, actor_user_id, source) VALUES (?, 'profile_view', ?, ?)").run(pro.id, ctx.currentUser ? ctx.currentUser.id : null, queryText(ctx.query.source, 80).replace(/[^A-Za-z0-9._-]/g, '').slice(0, 80) || 'marketplace'); }
      catch (err) { console.error('Profile view tracking failed', err); }
    }
    const page = profilePage.render(ctx, pro, { isOwn: isOwnProfile });
    // Link previews and search engines need absolute https image URLs.
    const absoluteImage = (src) => { const v = String(src || ''); if (v.startsWith('https://')) return v; if (v.startsWith('/')) return profilePage.siteOrigin(ctx) + v; return ''; };
    const { portfolio, reviews, categories } = page.data;
    const rating = avgRating(reviews);
    const profileUrl = 'https://gobookr.com/pro/' + pro.id;
    const structuredData = { '@context': 'https://schema.org', '@type': 'Person', name: pro.business_name, url: profileUrl, description: pro.bio || undefined, image: absoluteImage(page.headshot) || absoluteImage((page.featured || portfolio[0] || {}).src) || undefined, jobTitle: (categories.length ? categories : [pro.category]).map(slugCategory).join(', '), address: (pro.city || pro.state) ? { '@type': 'PostalAddress', addressLocality: pro.city || undefined, addressRegion: pro.state || undefined } : undefined, worksFor: pro.workplace_name ? { '@type': 'Organization', name: pro.workplace_name } : undefined };
    if (rating != null && reviews.length) structuredData.aggregateRating = { '@type': 'AggregateRating', ratingValue: rating, reviewCount: reviews.length };
    const trade = (categories.length ? categories : [pro.category]).map(slugCategory).join(', ');
    send(ctx.res, layout({ title: `${pro.business_name} · ${trade ? trade + ' in ' : ''}${pro.city}, ${pro.state}`, description: `${pro.business_name}${trade ? ', ' + trade.toLowerCase() : ''}${pro.city ? ' in ' + pro.city + ', ' + pro.state : ''}. See work, services, prices and book on Tovara.`, canonical: profileUrl, robots: isOwnProfile && !pro.onboarding_completed ? 'noindex, nofollow' : '', structuredData, shareImage: absoluteImage(page.featured && page.featured.src) || absoluteImage(page.headshot) || absoluteImage(portfolio[0] && portfolio[0].src), currentUser: ctx.currentUser, session: ctx.session, flash: flashFromQuery(ctx.query), body: page.body }));
  });
};
