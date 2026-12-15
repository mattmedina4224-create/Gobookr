'use strict';

const db = require('../db');
const { favoriteIds, favoriteControl } = require('../lib/favorites');
const { layout } = require('../lib/layout');
const { send, flashFromQuery } = require('../lib/http');
const { escapeHtml, slugCategory } = require('../lib/util');
const { hydratePros } = require('../lib/pro-listing-data');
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
  { value: 'barber', label: 'Barbers', sub: 'Fades, cuts, beards', img: '/images/services/barber-720.webp', alt: "A barber with tattooed forearms cutting a client's hair" },
  { value: 'stylist', label: 'Hairstylists', sub: 'Cuts, styling, blowouts', img: '/images/services/stylist-720.webp', alt: "A hairstylist working on a client's curly hair in a bright salon" },
  { value: 'colorist', label: 'Hair Colorists', sub: 'Balayage, highlights', img: '/images/services/colorist-720.webp', alt: "Gloved hands applying color to a client's hair with a brush" },
  { value: 'nail_technician', label: 'Nail Technicians', sub: 'Manicures, nail art', img: '/images/services/nail_technician-720.webp', alt: "A nail technician painting a client's nails red" },
  { value: 'eyelash_technician', label: 'Lash Technicians', sub: 'Extensions, lifts', img: '/images/services/eyelash_technician-720.webp', alt: "A lash technician applying eyelash extensions" },
  { value: 'eyebrow_technician', label: 'Eyebrow Technicians', sub: 'Tinting, shaping, lamination', img: '/images/services/eyebrow_technician-720.webp', alt: "A brow specialist shaping a client's eyebrow" },
  { value: 'waxing_specialist', label: 'Waxing Specialists', sub: 'Face and body', img: '/images/services/waxing_specialist-720.webp', alt: "An esthetician stirring wax in a wax warmer" },
  { value: 'esthetician', label: 'Estheticians / Skincare', sub: 'Facials, skin treatments', img: '/images/services/esthetician-720.webp', alt: "An esthetician giving a client a facial" },
  { value: 'spray_tan_specialist', label: 'Spray Tan Specialists', sub: 'Sunless tanning', img: null },
  { value: 'permanent_makeup_artist', label: 'Permanent Makeup Artists', sub: 'Microblading, lip blush', img: 'https://images.pexels.com/photos/5128277/pexels-photo-5128277.jpeg?auto=compress&cs=tinysrgb&w=1200', alt: 'Professional eyebrow shaping and microblading treatment in a beauty studio' },
  { value: 'threading_specialist', label: 'Threading Specialists', sub: 'Brows and face', img: '/images/services/threading_specialist-720.webp', alt: "A threading specialist shaping a client's eyebrows with thread" },
  { value: 'tattoo_artist', label: 'Tattoo Artists', sub: 'Fine line to full sleeves', img: '/images/services/tattoo_artist-720.webp', alt: "A tattoo artist tattooing a client in her studio" },
  { value: 'massage_therapist', label: 'Massage Therapists', sub: 'Deep tissue, relaxation', img: '/images/services/massage_therapist-720.webp', alt: "A massage therapist massaging a client's neck and shoulders" },
  { value: 'makeup_artist', label: 'Makeup Artists', sub: 'Events, photoshoots', img: '/images/services/makeup_artist-720.webp', alt: "A makeup artist applying powder to a client's face with a brush" },
  { value: 'wedding_services', label: 'Wedding Beauty', sub: 'Bridal hair and makeup', img: '/images/services/wedding_services-720.webp', alt: "A stylist finishing a bride's hair with a floral headpiece" },
].filter((item) => CATALOG_VALUES.has(item.value)); // only link categories the canonical catalog supports

function serviceTile(c) {
  const media = c.img && c.img.startsWith('https://images.pexels.com/')
    ? `<img src="${escapeHtml(c.img)}" width="720" height="720" alt="${escapeHtml(c.alt)}" loading="lazy" decoding="async" referrerpolicy="no-referrer" />`
    : c.img
    ? `<picture><source type="image/avif" srcset="${c.img.replace('.webp', '.avif')} 720w, ${c.img.replace('-720.webp', '-1600.avif')} 1600w" sizes="(max-width: 760px) 40vw, 220px" /><img src="${c.img}" srcset="${c.img} 720w, ${c.img.replace('-720.webp', '-1600.webp')} 1600w" sizes="(max-width: 760px) 40vw, 220px" width="720" height="720" alt="${escapeHtml(c.alt)}" loading="lazy" decoding="async" /></picture>`
    : '<span class="gb-cat-ph" aria-hidden="true"></span>';
  return `<a class="gb-cat home-photo-card${c.img ? '' : ' is-placeholder'}" href="/search?type=professionals&amp;category=${c.value}" data-category="${c.value}">${media}<span class="gb-cat-name">${escapeHtml(c.label)}<span class="gb-cat-sub">${escapeHtml(c.sub)}</span></span></a>`;
}

const POPULAR_SPECIALTIES = ['Skin fade', 'Balayage', 'Russian manicure', 'Lash extensions', 'Brow lamination', 'Silk press', 'Deep tissue massage', 'Fine-line tattoo', 'Bridal makeup', 'Beard trim'];

function initials(name) {
  return String(name || '').trim().split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0].toUpperCase()).join('') || 'G';
}

// Small illustrative thumbnails for the popular specialty chips.
const SPECIALTY_PHOTOS = {
  'Skin fade': '/images/category-barber-v1.webp', 'Beard trim': '/images/category-barber-v1.webp',
  'Balayage': '/images/category-hair-v1.webp', 'Silk press': '/images/category-hair-v1.webp',
  'Russian manicure': '/images/category-nails-art-v1.webp', 'Lash extensions': '/images/category-lashes-ext-v1.webp',
  'Brow lamination': '/images/category-brows-tint-v1.webp', 'Bridal makeup': '/images/category-hair-v1.webp',
  'Deep tissue massage': '/images/category-massage-stock-v1.webp', 'Fine-line tattoo': '/images/category-tattoos-v1.webp',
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
    const businesses = safeAll('SELECT id, name, city, state FROM shops ORDER BY id DESC LIMIT 4');
    if (businesses.length) {
      const cats = safeAll(`SELECT shop_id, category FROM shop_categories WHERE shop_id IN (${businesses.map(() => '?').join(',')})`, ...businesses.map((shop) => shop.id));
      for (const shop of businesses) shop.categories = cats.filter((row) => Number(row.shop_id) === Number(shop.id)).map((row) => row.category);
    }
    const cities = safeAll("SELECT city, state, COUNT(*) AS total FROM pro_profiles WHERE city <> '' GROUP BY city, state ORDER BY total DESC, city ASC LIMIT 10");

    // Only point to same-day openings when professionals have actually posted some today.
    const openingsToday = Number((safeAll("SELECT COUNT(*) AS n FROM marketing_campaigns WHERE status = 'published' AND campaign_type IN ('openings-today','last-minute') AND created_at >= CURRENT_DATE")[0] || {}).n) || 0;
    const savedIds = favoriteIds(ctx, featured);
    const body = `
<link rel="stylesheet" href="/home-specialty-autocomplete.css">
<script src="/specialty-suggestions.js" defer></script>
<script src="/home-specialty-autocomplete.js" defer></script>
<div class="gb-home home-shell">
  <section class="gb-hero home-hero" aria-labelledby="home-title">
    <div class="container">
      <div class="gb-hero-copy">
        <h1 id="home-title">Find the pro you’ll keep going back to.</h1>
        <p class="lede">See the work of local barbers, stylists, makeup artists and nail and lash pros, then book where they already take appointments.</p>

        <div class="gb-search home-search-card" id="find">
          <form class="gb-search-form" method="GET" action="/search" role="search">
            <div class="gb-search-field gb-search-field--suggestions">
              <label for="home-q">What</label>
              <input id="home-q" type="text" name="q" maxlength="100" placeholder="Service, specialty, or name" aria-label="Service, specialty, or professional name" role="combobox" aria-autocomplete="list" aria-controls="home-specialty-suggestions" aria-expanded="false" autocomplete="off" />
              <div id="home-specialty-suggestions" class="home-specialty-suggestions" role="listbox" aria-label="Matching service and specialty keywords" hidden></div>
              <span id="home-specialty-status" class="home-specialty-status" role="status" aria-live="polite"></span>
            </div>
            <div class="gb-search-field">
              <label for="home-city">Where</label>
              <input id="home-city" type="text" name="city" maxlength="100" placeholder="City or ZIP" aria-label="City or ZIP" autocomplete="address-level2" />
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

      <div class="gb-collage" aria-hidden="true">
        <figure class="gb-collage-main"><img src="/images/category-hair-v1.webp" alt="" width="720" height="720" fetchpriority="high" decoding="async" /></figure>
        <figure class="gb-collage-top"><img src="/images/category-barber-v1.webp" alt="" width="720" height="720" decoding="async" /></figure>
        <figure class="gb-collage-bottom"><img src="/images/category-nails-polish-v1.webp" alt="" width="720" height="1076" decoding="async" /></figure>
      </div>
    </div>
  </section>

  <link rel="stylesheet" href="/specialty-search.css"><a class="specialty-search-launch" href="/search?type=professionals" data-specialty-open aria-label="Open specialty search" aria-controls="specialty-search" aria-expanded="false"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3a9 9 0 0 0-7.5 14L3 21l4.3-1.3A9 9 0 1 0 12 3Z" fill="currentColor"/><circle cx="8" cy="12" r="1" fill="white"/><circle cx="12" cy="12" r="1" fill="white"/><circle cx="16" cy="12" r="1" fill="white"/></svg></a><dialog id="specialty-search" aria-labelledby="specialty-search-title"><header class="specialty-chat-header"><span class="specialty-chat-avatar" aria-hidden="true">T</span><span>Tovara<span class="specialty-chat-subtitle">Your specialty finder</span></span><button class="specialty-search-close" type="button" aria-label="Close specialty search">×</button></header><div class="specialty-chat-body"><h2 id="specialty-search-title">What specialty are you looking for?</h2><p>Tell us what you have in mind—razor fades, balayage, black and gray realism, or something else.</p><form method="GET" action="/search"><input type="hidden" name="type" value="professionals"><label class="specialty-input-label" for="specialty-query">Your specialty</label><input id="specialty-query" role="combobox" aria-autocomplete="list" aria-controls="specialty-suggestions" aria-expanded="false" autocomplete="off" name="q" type="search" maxlength="100" required placeholder="Type your specialty…"><div id="specialty-suggestions" class="specialty-suggestions" role="listbox" aria-label="Specialty suggestions" hidden></div><span id="specialty-suggestions-status" class="specialty-suggestions-status" role="status" aria-live="polite"></span><label class="specialty-input-label" for="specialty-city">City or ZIP</label><input id="specialty-city" name="city" maxlength="100" placeholder="Where are you looking?"><button class="btn" type="submit">Show matching pros <span aria-hidden="true">→</span></button></form><p class="specialty-chat-note">Find someone who specializes in your style.</p></div></dialog><script src="/specialty-search.js" defer></script><script src="/specialty-suggestions.js" defer></script><script src="/specialty-autocomplete.js" defer></script>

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
      <div class="gb-section-head"><div><h2 id="home-why-title">Why Tovara</h2><p>One place to find local beauty and personal-care professionals, and to be found by new clients.</p></div></div>
      <div class="tv-why">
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
        <article class="tv-why-card is-pro">
          <h3>For professionals and businesses</h3>
          <p>Your profile may already be here. Claim it and make it yours.</p>
          <ul>
            <li>${ICON.check}<span><strong>Get found nearby</strong>Show up when clients search your service and city.</span></li>
            <li>${ICON.check}<span><strong>Keep your booking site</strong>Clients go straight to the scheduling tool you already use.</span></li>
            <li>${ICON.check}<span><strong>Simple pricing</strong>Business pages are free. Tovara Professional is free for 30 days, then $20/month.</span></li>
          </ul>
          <a class="btn" href="/join">Claim or create your profile</a>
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
        <ul class="gb-city-list">${cities.map((row) => `<li><a href="/search?city=${encodeURIComponent(row.city)}">${escapeHtml(row.city)}, ${escapeHtml(row.state)}<span>${Number(row.total)} ${Number(row.total) === 1 ? 'pro' : 'pros'}</span></a></li>`).join('')}</ul>
      </div>` : ''}
    </div>
  </section>

  <section class="gb-section" aria-labelledby="home-how-title">
    <div class="container">
      <div class="gb-section-head"><div><h2 id="home-how-title">How booking works</h2></div></div>
      <ol class="gb-steps">
        <li><figure class="gb-step-photo"><img src="/images/category-brows-tint-v1.webp" alt="" width="960" height="636" loading="lazy" decoding="async" /></figure><h3>Search by service and city</h3><p>Look for a service, a specialty like balayage, or a professional by name.</p></li>
        <li><figure class="gb-step-photo"><img src="/images/category-tattoos-v1.webp" alt="" width="720" height="720" loading="lazy" decoding="async" /></figure><h3>Compare profiles</h3><p>Check where they work, what they offer, and photos of their work when they've added them.</p></li>
        <li><figure class="gb-step-photo"><img src="/images/category-massage-v1.webp" alt="" width="720" height="720" loading="lazy" decoding="async" /></figure><h3>Book on their site</h3><p>Booking opens the scheduling page the professional already uses, like Booksy or Vagaro.</p></li>
      </ol>
    </div>
  </section>

  <section class="gb-section" aria-labelledby="home-pro-title" style="padding-top:0">
    <div class="container">
      <div class="gb-pro-band home-pro-claim-entry">
        <div>
          <div class="gb-band-photos" aria-hidden="true"><img src="/images/category-barber-v1.webp" alt="" loading="lazy" decoding="async" /><img src="/images/category-nails-art-v1.webp" alt="" loading="lazy" decoding="async" /><img src="/images/category-tattoos-stock-v1.webp" alt="" loading="lazy" decoding="async" /></div>
          <h2 id="home-pro-title">Get found by clients searching near you.</h2>
          <p>Already listed? Find and claim your profile. Not on Tovara yet? Create a new profile from scratch.</p>
          <ul>
            <li>${ICON.check}Keep your profile accurate and up to date</li>
            <li>${ICON.check}Send clients to the booking site you already use</li>
            <li>${ICON.check}Post same-day openings when you have time to fill</li>
          </ul>
        </div>
        <div class="gb-claim-card">
          <strong>Are you a professional?</strong>
          <p>Search your name or business to see if you’re already on Tovara.</p>
          <form class="home-claim-form" method="GET" action="/search" data-no-radius>
            <input type="hidden" name="type" value="professionals" />
            <input class="home-claim-input" type="search" name="q" maxlength="100" placeholder="Search your name or business" aria-label="Search your professional profile" />
            <button class="home-claim-button btn" type="submit">Find &amp; claim my profile</button>
          </form>
          <div class="gb-claim-divider">or</div>
          <div class="home-pro-entry-actions">
            <a class="home-create-profile btn secondary gb-lg" href="/join">Create a new profile — 30 days free</a>
            <span class="muted gb-fine">$20/month after your free trial. Cancel anytime.</span>
          </div>
        </div>
      </div>
    </div>
  </section>
</div>
`;

    send(ctx.res, layout({ title: 'Find trusted local pros', canonical: 'https://gobookr.com/', currentUser: ctx.currentUser, session: ctx.session, flash: flashFromQuery(ctx.query), body }));
  });
};
