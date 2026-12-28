'use strict';

const db = require('../db');
const { favoriteIds, favoriteControl } = require('../lib/favorites');
const { layout } = require('../lib/layout');
const { send, flashFromQuery } = require('../lib/http');
const { escapeHtml, slugCategory } = require('../lib/util');
const { hydratePros } = require('../lib/pro-listing-data');
const { siteUrl } = require('../lib/site-url');
const seo = require('../lib/seo-local');
const { PROFESSIONAL_CATEGORIES } = require('../lib/pro-categories');

const ICON = {
  search: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="11" cy="11" r="6.5" stroke="currentColor" stroke-width="2"/><path d="m20 20-4.2-4.2" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  check: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m5 12.5 4.2 4.2L19 7" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  arrow: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M5 12h14m-5-5 5 5-5 5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  star: '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path fill="currentColor" d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.8-5.2 2.8 1-5.8-4.3-4.1 5.9-.9z"/></svg>',
};

// "Browse by service": all 15 professions as identical photo tiles in one carousel, in this order.
// A tile without an approved, licensed photo (img: null) shows the same tile with a neutral placeholder
// until its photo is approved. `photo` records where each image came from, for the approval sheet.
const CATALOG_VALUES = new Set(PROFESSIONAL_CATEGORIES.map((item) => item.value));
const SERVICE_TILES = [
  { value: 'barber', label: 'Barbers', sub: 'Fades, cuts, beards', img: '/images/editorial/tile-barber-720.webp', hi: 1060, alt: "A barber cleaning up a fade with clippers" },
  { value: 'stylist', label: 'Hairstylists', sub: 'Cuts, styling, blowouts', img: '/images/editorial/tile-stylist-720.webp', hi: 1060, alt: "A hairstylist cutting a section of a client's hair over a comb" },
  { value: 'colorist', label: 'Hair Colorists', sub: 'Balayage, highlights', img: '/images/editorial/tile-colorist-720.webp', hi: 1060, alt: "A colorist brushing color through a client's hair" },
  { value: 'nail_technician', label: 'Nail Technicians', sub: 'Manicures, nail art', img: '/images/editorial/tile-nails-720.webp', hi: null, alt: "A nail technician painting a client's nails" },
  { value: 'eyelash_technician', label: 'Lash Technicians', sub: 'Extensions, lifts', img: '/images/editorial/tile-lashes-720.webp', hi: 1060, alt: "A lash technician placing eyelash extensions with tweezers" },
  { value: 'eyebrow_technician', label: 'Eyebrow Technicians', sub: 'Tinting, shaping, lamination', img: '/images/editorial/tile-brows-720.webp', hi: 1060, alt: "A brow specialist shaping a client's eyebrow with tweezers" },
  { value: 'waxing_specialist', label: 'Waxing Specialists', sub: 'Face and body', img: '/images/services/waxing_specialist-720.webp', alt: "An esthetician stirring wax in a wax warmer" },
  { value: 'esthetician', label: 'Estheticians / Skincare', sub: 'Facials, skin treatments', img: '/images/editorial/tile-esthetician-720.webp', hi: 1060, alt: "An esthetician applying a facial treatment to a relaxed client" },
  { value: 'spray_tan_specialist', label: 'Spray Tan Specialists', sub: 'Sunless tanning', img: null },
  { value: 'permanent_makeup_artist', label: 'Permanent Makeup Artists', sub: 'Microblading, lip blush', img: 'https://images.pexels.com/photos/5128277/pexels-photo-5128277.jpeg?auto=compress&cs=tinysrgb&w=1200', alt: 'Professional eyebrow shaping and microblading treatment in a beauty studio' },
  { value: 'threading_specialist', label: 'Threading Specialists', sub: 'Brows and face', img: '/images/services/threading_specialist-720.webp', alt: "A threading specialist shaping a client's eyebrows with thread" },
  { value: 'tattoo_artist', label: 'Tattoo Artists', sub: 'Fine line to full sleeves', img: '/images/editorial/tile-tattoo-720.webp', hi: 1060, alt: "A tattoo artist working on a client's shoulder in a bright studio" },
  { value: 'massage_therapist', label: 'Massage Therapists', sub: 'Deep tissue, relaxation', img: '/images/services/massage_therapist-720.webp', alt: "A massage therapist massaging a client's neck and shoulders" },
  { value: 'makeup_artist', label: 'Makeup Artists', sub: 'Events, photoshoots', img: '/images/editorial/tile-makeup-720.webp', hi: 1020, alt: "A makeup artist applying lip color to a client" },
  { value: 'wedding_services', label: 'Wedding Beauty', sub: 'Bridal hair and makeup', img: '/images/editorial/tile-wedding-720.webp', hi: null, alt: "A makeup artist finishing a bride's makeup" },
].filter((item) => CATALOG_VALUES.has(item.value)); // only link categories the canonical catalog supports

// Each tile has a 720px square plus a larger square: 1600px for the earlier service photos, the real
// size for the editorial set (hi), or none when the source is too small for a second size (hi: null).
function tileSrcset(c, ext) {
  const base = c.img.replace('-720.webp', '');
  const hi = c.hi === undefined ? 1600 : c.hi;
  return [`${base}-720.${ext} 720w`, ...(hi ? [`${base}-${hi}.${ext} ${hi}w`] : [])].join(', ');
}

function serviceTile(c) {
  const media = c.img && c.img.startsWith('https://images.pexels.com/')
    ? `<img src="${escapeHtml(c.img)}" width="720" height="720" alt="${escapeHtml(c.alt)}" loading="lazy" decoding="async" referrerpolicy="no-referrer" />`
    : c.img
    ? `<picture><source type="image/avif" srcset="${tileSrcset(c, 'avif')}" sizes="(max-width: 760px) 40vw, 220px" /><img src="${c.img}" srcset="${tileSrcset(c, 'webp')}" sizes="(max-width: 760px) 40vw, 220px" width="720" height="720" alt="${escapeHtml(c.alt)}" loading="lazy" decoding="async" /></picture>`
    : '<span class="gb-cat-ph" aria-hidden="true"></span>';
  return `<a class="gb-cat home-photo-card${c.img ? '' : ' is-placeholder'}" href="/search?type=professionals&amp;category=${c.value}" data-category="${c.value}">${media}<span class="gb-cat-name">${escapeHtml(c.label)}<span class="gb-cat-sub">${escapeHtml(c.sub)}</span></span></a>`;
}

const POPULAR_SPECIALTIES = ['Skin fade', 'Balayage', 'Russian manicure', 'Lash extensions', 'Brow lamination', 'Silk press', 'Deep tissue massage', 'Fine-line tattoo', 'Bridal makeup', 'Beard trim'];

// Hero photo wall: three columns of approved editorial photographs that drift
// continuously (ClassPass-style). Each column's photos are rendered twice so a
// translateY(-50%) loop is seamless. Motion is pure CSS; editorial-gallery.js
// only wires the pause button and the reduced-motion default.
const WALL_COLUMNS = [
  [['hero-main', 'Barber finishing a client\'s cut'], ['tile-nails', ''], ['tile-barber', ''], ['tile-lashes', '']],
  [['tile-stylist', ''], ['hero-top', ''], ['tile-esthetician', ''], ['tile-tattoo', ''], ['tile-brows', '']],
  [['hero-bottom', ''], ['tile-colorist', ''], ['tile-wedding', ''], ['tile-makeup', '']],
];
const WALL_SHAPES = ['4 / 5', '1 / 1', '3 / 4', '4 / 5', '1 / 1'];
function wallPhoto(name, i, col, copy) {
  const eager = copy === 0 && i < 2;
  const src = `/images/editorial/${name}-480`;
  return `<figure class="tv-wall-photo" style="aspect-ratio:${WALL_SHAPES[(i + col) % WALL_SHAPES.length]}"${copy ? ' aria-hidden="true"' : ''}><picture><source type="image/avif" srcset="${src}.avif" /><img src="${src}.webp" alt="" width="480" height="480" ${eager ? 'fetchpriority="low"' : 'loading="lazy"'} decoding="async" /></picture></figure>`;
}
function editorialWall() {
  const cols = WALL_COLUMNS.map((photos, col) => {
    const set = (copy) => photos.map(([name], i) => wallPhoto(name, i, col, copy)).join('');
    return `<div class="tv-wall-col"><div class="tv-wall-track">${set(0)}${set(1)}</div></div>`;
  }).join('');
  return `<div class="gb-collage tv-wall" data-editorial-gallery role="group" aria-label="Photos of local beauty and grooming professionals at work">${cols}<button class="tv-gallery-toggle" type="button" aria-pressed="false" hidden>Pause photos</button></div>`;
}

function initials(name) {
  return String(name || '').trim().split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0].toUpperCase()).join('') || 'G';
}

// Small illustrative thumbnails for the popular specialty chips.
const SPECIALTY_PHOTOS = {
  'Skin fade': '/images/editorial/tile-barber-thumb.webp', 'Beard trim': '/images/editorial/tile-barber-thumb.webp',
  'Balayage': '/images/editorial/tile-colorist-thumb.webp', 'Silk press': '/images/editorial/tile-stylist-thumb.webp',
  'Russian manicure': '/images/editorial/tile-nails-thumb.webp', 'Lash extensions': '/images/editorial/tile-lashes-thumb.webp',
  'Brow lamination': '/images/editorial/tile-brows-thumb.webp', 'Bridal makeup': '/images/editorial/tile-wedding-thumb.webp',
  'Deep tissue massage': '/images/editorial/massage-thumb.webp', 'Fine-line tattoo': '/images/editorial/tile-tattoo-thumb.webp',
};

function homeCard(pro, ctx, savedIds) {
  // Only the professional's own photo is shown; without one the card is name-first.
  const ownPhoto = pro.profile_photo_url || (pro.coverPhoto && pro.coverPhoto.image_url) || '';
  const media = ownPhoto ? `<div class="gb-pro-media"><img src="${escapeHtml(ownPhoto)}" alt="${escapeHtml(pro.business_name)}" loading="lazy" decoding="async" onerror="this.closest('.gb-pro-card').classList.add('no-photo');this.parentNode.remove()" /></div>` : '';
  const rating = pro.rating != null
    ? `<span class="gb-rating"><span class="gb-star">${ICON.star}</span>${pro.rating} <span class="muted">(${pro.reviewCount})</span></span>`
    : '';
  const place = [pro.city, pro.state].filter(Boolean).join(', ');
  const specialtyLabels = (pro.categories || []).slice(0, 3).map(slugCategory);
  return `<div class="favorite-card gb-pro-card-wrap"><a class="gb-pro-card has-cover${ownPhoto ? '' : ' no-photo'}" href="/pro/${pro.id}">${media}<div class="gb-pro-body"><h3>${escapeHtml(pro.business_name)}</h3>${pro.workplace_name && pro.workplace_name !== pro.business_name ? `<p class="gb-pro-work">${escapeHtml(pro.workplace_name)}</p>` : ''}<p class="gb-pro-sub">${escapeHtml(specialtyLabels.join(' · ') || 'Professional')}</p><div class="gb-pro-foot">${place ? `<span>${escapeHtml(place)}</span>` : ''}${rating}</div></div></a>${favoriteControl(pro, ctx, savedIds.has(Number(pro.id)))}</div>`;
}

function businessCard(shop) {
  const place = [shop.city, shop.state].filter(Boolean).join(', ');
  const labels = (shop.categories || []).slice(0, 2).map(slugCategory);
  return `<a class="gb-biz-card" href="/shop/${shop.id}"><h3>${escapeHtml(shop.name)}</h3><p class="gb-biz-kind">${escapeHtml(labels.join(' · ') || 'Shop or studio')}</p><p>${escapeHtml(place)}</p></a>`;
}

function safeAll(sql, ...args) {
  try { return db.prepare(sql).all(...args); } catch (err) { console.error('Homepage section unavailable', err && err.message); return []; }
}

module.exports = function (router) {
  router.get('/', async (ctx) => {
    const featured = hydratePros(
      db.prepare('SELECT * FROM pro_profiles ORDER BY id DESC LIMIT 30').all(),
      { includeServices: false }
    )
      .sort((a, b) => (b.rating || 0) - (a.rating || 0))
      .slice(0, 6);
    const businesses = safeAll(`SELECT id, name, city, state FROM shops WHERE ${require('../lib/shop-approval').publicSql('shops')} ORDER BY id DESC LIMIT 4`);
    if (businesses.length) {
      const cats = safeAll(`SELECT shop_id, category FROM shop_categories WHERE shop_id IN (${businesses.map(() => '?').join(',')})`, ...businesses.map((shop) => shop.id));
      for (const shop of businesses) shop.categories = cats.filter((row) => Number(row.shop_id) === Number(shop.id)).map((row) => row.category);
    }
    // Colorado leads while it is the launch market; the largest cities elsewhere follow.
    const cities = safeAll("SELECT city, state, total FROM (SELECT city, state, COUNT(*) AS total, ROW_NUMBER() OVER (PARTITION BY state = 'CO' ORDER BY COUNT(*) DESC, city ASC) AS place FROM pro_profiles WHERE city <> '' GROUP BY city, state) ranked WHERE place <= CASE WHEN state = 'CO' THEN 6 ELSE 4 END ORDER BY (state = 'CO') DESC, total DESC, city ASC");

    // Only point to same-day openings when professionals have actually posted some today.
    const openingsToday = Number((safeAll("SELECT COUNT(*) AS n FROM marketing_campaigns WHERE status = 'published' AND campaign_type IN ('openings-today','last-minute') AND created_at >= CURRENT_DATE")[0] || {}).n) || 0;
    const savedIds = favoriteIds(ctx, featured);
    const body = `
<script src="/specialty-suggestions.js?v=2" defer></script>
<script src="/search-suggest.js?v=1" defer></script>
<div class="gb-home home-shell">
  <section class="gb-hero home-hero" aria-labelledby="home-title">
    <div class="container">
      <div class="gb-hero-copy">
        <h1 id="home-title">Find the pro you’ll keep going back to.</h1>
        <p class="lede">See the work of local barbers, stylists, makeup artists and nail and lash pros, then book where they already take appointments.</p>

        <div class="gb-search home-search-card" id="find">
          <form class="gb-search-form" method="GET" action="/search" role="search" data-search-form data-no-radius>
            <div class="gb-search-field tv-suggest" data-suggest="what">
              <label for="home-q">What</label>
              <input id="home-q" type="text" inputmode="search" name="q" maxlength="100" placeholder="Service, specialty, or name" aria-label="Service, specialty, or professional name" role="combobox" aria-autocomplete="list" aria-controls="home-q-list" aria-expanded="false" autocomplete="off" enterkeyhint="search" />
              <div id="home-q-list" class="tv-suggest-list" role="listbox" aria-label="Suggestions" hidden></div>
            </div>
            <div class="gb-search-field tv-suggest" data-suggest="where">
              <label for="home-city">Where</label>
              <input id="home-city" type="text" name="city" maxlength="100" placeholder="City or ZIP" aria-label="City or ZIP" role="combobox" aria-autocomplete="list" aria-controls="home-city-list" aria-expanded="false" autocomplete="off" enterkeyhint="search" data-gps-ready="1" />
              <button type="button" class="tv-locate-btn" data-locate aria-label="Use my current location" title="Use my current location"><svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 2v3M12 19v3M2 12h3M19 12h3" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="12" cy="12" r="6" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="2" fill="currentColor"/></svg></button>
              <div id="home-city-list" class="tv-suggest-list" role="listbox" aria-label="Places" hidden></div>
              <input type="hidden" name="lat" value="" data-geo-lat /><input type="hidden" name="lon" value="" data-geo-lon />
            </div>
            <button class="btn gb-search-submit" type="submit">${ICON.search}<span>Search</span></button>
          </form>
        </div>
        <p class="gb-search-hint home-search-hint">Try a service or specialty like <a href="/search?q=Russian%20manicure">Russian manicure</a>, <a href="/search?q=skin%20fade">skin fade</a>, or <a href="/search?q=balayage">balayage</a>, then add your location.</p>
        ${openingsToday ? `<a class="home-openings-cta gb-openings" href="/openings"><span class="gb-live-dot" aria-hidden="true"></span><strong>Need something today?</strong><span>See appointments professionals just opened up</span></a>` : ''}

        <ul class="gb-hero-proof" aria-label="Why use Tovara">
          <li>${ICON.check}Real local professionals</li>
          <li>${ICON.check}Book on their own scheduling site</li>
          <li>${ICON.check}Free for customers</li>
        </ul>
      </div>

      ${editorialWall()}
    </div>
  </section>
  <script src="/editorial-gallery.js?v=2" defer></script>

  <link rel="stylesheet" href="/specialty-search.css"><a class="specialty-search-launch" href="/search?type=professionals" data-specialty-open aria-label="Open specialty search" aria-controls="specialty-search" aria-expanded="false"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3a9 9 0 0 0-7.5 14L3 21l4.3-1.3A9 9 0 1 0 12 3Z" fill="currentColor"/><circle cx="8" cy="12" r="1" fill="white"/><circle cx="12" cy="12" r="1" fill="white"/><circle cx="16" cy="12" r="1" fill="white"/></svg></a><dialog id="specialty-search" aria-labelledby="specialty-search-title"><header class="specialty-chat-header"><span class="specialty-chat-avatar" aria-hidden="true">T</span><span>Tovara<span class="specialty-chat-subtitle">Your specialty finder</span></span><button class="specialty-search-close" type="button" aria-label="Close specialty search">×</button></header><div class="specialty-chat-body"><h2 id="specialty-search-title">What specialty are you looking for?</h2><p>Tell us what you have in mind—razor fades, balayage, black and gray realism, or something else.</p><form method="GET" action="/search"><input type="hidden" name="type" value="professionals"><label class="specialty-input-label" for="specialty-query">Your specialty</label><input id="specialty-query" role="combobox" aria-autocomplete="list" aria-controls="specialty-suggestions" aria-expanded="false" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="search" name="q" type="search" maxlength="100" required placeholder="Type your specialty…"><div id="specialty-suggestions" class="specialty-suggestions" role="listbox" aria-label="Specialty suggestions" hidden></div><span id="specialty-suggestions-status" class="specialty-suggestions-status" role="status" aria-live="polite"></span><label class="specialty-input-label" for="specialty-city">City or ZIP</label><input id="specialty-city" name="city" maxlength="100" placeholder="Where are you looking?" autocomplete="off" autocapitalize="words" enterkeyhint="search"><button class="btn" type="submit">Show matching pros <span aria-hidden="true">→</span></button></form><p class="specialty-chat-note">Find someone who specializes in your style.</p></div></dialog><script src="/specialty-search.js" defer></script><script src="/specialty-suggestions.js" defer></script><script src="/specialty-autocomplete.js" defer></script>

  <section class="gb-section" aria-labelledby="home-cats-title">
    <div class="container">
      <div class="gb-section-head"><div><h2 id="home-cats-title">Browse by service</h2><p>Start with what you need. Every result is a real, local professional.</p></div><a class="gb-link" href="/specialties">All services &amp; specialties ${ICON.arrow}</a></div>
      <div class="gb-cat-rail-wrap">
      <button class="gb-rail-btn gb-rail-prev" type="button" aria-label="Previous services" hidden><svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m15 6-6 6 6 6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
      <div class="gb-cat-rail" id="service-rail" role="region" aria-label="Services, scroll sideways for more" tabindex="0">
        ${SERVICE_TILES.map(serviceTile).join('')}
      </div>
      <button class="gb-rail-btn gb-rail-next" type="button" aria-label="More services" aria-controls="service-rail"><svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m9 6 6 6-6 6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
      </div>
      <script>(() => { const rail = document.getElementById('service-rail'); if (!rail) return; const wrap = rail.parentNode; const prev = wrap.querySelector('.gb-rail-prev'); const next = wrap.querySelector('.gb-rail-next'); const step = () => Math.max(rail.clientWidth * 0.8, 200); const sync = () => { prev.hidden = rail.scrollLeft < 8; next.hidden = rail.scrollLeft + rail.clientWidth >= rail.scrollWidth - 8; }; prev.addEventListener('click', () => rail.scrollBy({ left: -step() })); next.addEventListener('click', () => rail.scrollBy({ left: step() })); rail.addEventListener('scroll', sync, { passive: true }); window.addEventListener('resize', sync); sync(); })();</script>
    </div>
  </section>

  <section class="gb-section" aria-labelledby="home-why-title" style="padding-top:0">
    <div class="container">
      <div class="gb-section-head"><div><h2 id="home-why-title">Why Tovara</h2><p>One place to find and book local beauty and personal-care professionals.</p></div></div>
      <div>
        <article class="tv-why-card">
          <h3>For customers</h3>
          <p>Find the right person, not just the closest chair.</p>
          <ul>
            <li>${ICON.check}<span><strong>Real local listings</strong>Built from public business and booking records, then kept current by the professionals who claim them.</span></li>
            <li>${ICON.check}<span><strong>Compare before you book</strong>See specialties, where they work, services and photos when they’ve added them.</span></li>
            <li>${ICON.check}<span><strong>Book where they already book</strong>Booking opens the professional’s own scheduling page. Tovara is free for customers.</span></li>
          </ul>
          <a class="btn secondary" href="/search?type=professionals">Find a professional</a>
        </article>

      </div>
    </div>
  </section>

  <section class="gb-section is-tinted" aria-labelledby="home-pros-title">
    <div class="container">
      <div class="gb-section-head"><div><h2 id="home-pros-title">Professionals worth knowing</h2><p>Recently added to Tovara. Open a profile to see services, location, and where to book.</p></div><a class="gb-link" href="/search?type=professionals">Browse all professionals ${ICON.arrow}</a></div>
      <div class="gb-pro-grid">${featured.map((pro) => homeCard(pro, ctx, savedIds)).join('') || '<div class="empty-state"><h3>No professionals listed yet</h3><p>Check back soon, or search a nearby city.</p></div>'}</div>
    </div>
  </section>

  ${businesses.length ? `<section class="gb-section" aria-labelledby="home-biz-title">
    <div class="container">
      <div class="gb-section-head"><div><h2 id="home-biz-title">Shops and studios</h2><p>See who works where, then pick the professional who fits.</p></div><a class="gb-link" href="/search?type=businesses">Find a business ${ICON.arrow}</a></div>
      <div class="gb-biz-grid">${businesses.map(businessCard).join('')}</div>
    </div>
  </section>` : ''}

  <section class="gb-section${businesses.length ? ' is-tinted' : ''}" aria-label="Popular specialties and cities">
    <div class="container gb-split">
      <div>
        <h2>Popular specialties</h2>
        <div class="gb-chips gb-photo-chips">${POPULAR_SPECIALTIES.map((term) => `<a href="/search?q=${encodeURIComponent(term)}">${SPECIALTY_PHOTOS[term] ? `<img src="${SPECIALTY_PHOTOS[term]}" alt="" loading="lazy" decoding="async" />` : ''}${escapeHtml(term)}</a>`).join('')}</div>
      </div>
      ${cities.length ? `<div>
        <h2>Explore by city</h2>
        <ul class="gb-city-list">${cities.map((row) => `<li><a href="${Number(row.total) >= seo.MIN_LISTINGS && seo.STATES[row.state] && seo.isCityName(row.city) ? '/discover/' + row.state.toLowerCase() + '/' + seo.slugify(row.city) : '/search?city=' + encodeURIComponent(row.city + ', ' + row.state)}">${escapeHtml(row.city)}, ${escapeHtml(row.state)}<span>${Number(row.total)} ${Number(row.total) === 1 ? 'pro' : 'pros'}</span></a></li>`).join('')}</ul>
        <p><a class="gb-link" href="/discover">See all cities ${ICON.arrow}</a></p>
      </div>` : ''}
    </div>
  </section>

  <section class="gb-section" aria-labelledby="home-how-title">
    <div class="container">
      <div class="gb-section-head"><div><h2 id="home-how-title">How booking works</h2></div></div>
      <ol class="gb-steps">
        <li><figure class="gb-step-photo"><picture><source type="image/avif" srcset="/images/editorial/step-search-640.avif 640w, /images/editorial/step-search-960.avif 960w" sizes="(max-width: 760px) 92vw, 380px" /><img src="/images/editorial/step-search-640.webp" srcset="/images/editorial/step-search-640.webp 640w, /images/editorial/step-search-960.webp 960w" sizes="(max-width: 760px) 92vw, 380px" alt="" width="960" height="540" loading="lazy" decoding="async" /></picture></figure><h3>Search by service and city</h3><p>Look for a service, a specialty like balayage, or a professional by name.</p></li>
        <li><figure class="gb-step-photo"><picture><source type="image/avif" srcset="/images/editorial/step-compare-640.avif 640w, /images/editorial/step-compare-960.avif 960w" sizes="(max-width: 760px) 92vw, 380px" /><img src="/images/editorial/step-compare-640.webp" srcset="/images/editorial/step-compare-640.webp 640w, /images/editorial/step-compare-960.webp 960w" sizes="(max-width: 760px) 92vw, 380px" alt="" width="960" height="540" loading="lazy" decoding="async" /></picture></figure><h3>Compare profiles</h3><p>Check where they work, what they offer, and photos of their work when they've added them.</p></li>
        <li><figure class="gb-step-photo"><picture><source type="image/avif" srcset="/images/editorial/step-book-640.avif 640w, /images/editorial/step-book-960.avif 960w" sizes="(max-width: 760px) 92vw, 380px" /><img src="/images/editorial/step-book-640.webp" srcset="/images/editorial/step-book-640.webp 640w, /images/editorial/step-book-960.webp 960w" sizes="(max-width: 760px) 92vw, 380px" alt="" width="960" height="540" loading="lazy" decoding="async" /></picture></figure><h3>Book on their site</h3><p>Booking opens the scheduling page the professional already uses, like Booksy or Vagaro.</p></li>
      </ol>
    </div>
  </section>

  <section class="gb-section" aria-labelledby="home-pro-title" style="padding-top:0">
    <div class="container">
      <article class="tv-why-card is-pro">
        <p class="gb-fine">Built for beauty professionals</p>
        <h2 id="home-pro-title">Grow your business with Tovara.</h2>
        <p>Get discovered by new clients, showcase your work and keep the booking system you already love.</p>
        <a class="btn" href="/join">Get started for free</a>
        <p style="margin:14px 0 0;"><a class="gb-link" href="/search?type=professionals">Already listed? Claim your profile</a></p>
      </article>
    </div>
  </section>
</div>
`;

    send(ctx.res, layout({ title: 'Find and book local barbers, stylists and beauty pros', description: 'Find local barbers, hairstylists, nail techs, lash and brow artists, estheticians and more. Compare real professionals and book directly on their own scheduling page.', canonical: siteUrl('/'),
      structuredData: { '@context': 'https://schema.org', '@graph': [{ '@type': 'Organization', '@id': siteUrl('/#organization'), name: 'Tovara', url: siteUrl('/'), logo: siteUrl('/tovara-mark.svg') }, { '@type': 'WebSite', '@id': siteUrl('/#website'), name: 'Tovara', url: siteUrl('/'), publisher: { '@id': siteUrl('/#organization') } }] }, currentUser: ctx.currentUser, session: ctx.session, flash: flashFromQuery(ctx.query), body }));
  });
};
