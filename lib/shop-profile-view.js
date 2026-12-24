'use strict';
// Public business page. Pure rendering: callers pass already-loaded data (no queries here).
// mode: 'public' (published or unclaimed listing), 'base' (claimed but unpublished: factual listing only),
//       'preview' (owner preview of everything, published or not).
// Every section renders only when it has real content. There are no placeholders, no stock photos and no initials
// tiles: a listing without photos is name-first and still looks finished.
const { escapeHtml: e } = require('./util');
const { shopCategoryLabel } = require('./shop-categories');
const P = require('./shop-profile');
const { PROFESSIONAL_CATEGORIES } = require('./pro-categories');
const { identifyBookingPlatform } = require('./booking-platforms');
const PRO_LABELS = Object.fromEntries(PROFESSIONAL_CATEGORIES.map((c) => [c.value, c.label]));

// schema.org has no barbershop type; HairSalon is the closest business type it defines.
const SCHEMA_TYPES = { barber: 'HairSalon', stylist: 'HairSalon', colorist: 'HairSalon', nail_technician: 'NailSalon', tattoo_artist: 'TattooParlor',
  massage_therapist: 'HealthAndBeautyBusiness', esthetician: 'DaySpa' };
const DAY_SCHEMA = { mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday' };

const stroke = (d, w = 1.8) => `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="${d}" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const icon = {
  check: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 1.8 12 3.6l2.7-.3.8 2.6 2.4 1.3-.8 2.6 1.2 2.4-2.2 1.6-.1 2.7-2.7.5-1.8 2.1L10 17.9l-2.5 1.1-1.8-2.1-2.7-.5-.1-2.7-2.2-1.6 1.2-2.4-.8-2.6 2.4-1.3.8-2.6 2.7.3L10 1.8Z" fill="currentColor"/><path d="m6.6 10.2 2.2 2.1 4.6-4.6" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  pin: stroke('M12 21s-6.5-6.1-6.5-11a6.5 6.5 0 1 1 13 0c0 4.9-6.5 11-6.5 11ZM12 12.3a2.3 2.3 0 1 0 0-4.6 2.3 2.3 0 0 0 0 4.6Z'),
  phone: stroke('M5 4h3l2 5-2.5 1.5a11 11 0 0 0 6 6L15 14l5 2v3a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2'),
  globe: stroke('M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM3 12h18M12 3c2.5 3 2.5 15 0 18M12 3c-2.5 3-2.5 15 0 18'),
  share: stroke('M12 15V3m0 0L7.5 7.5M12 3l4.5 4.5M5 12v6.5A2.5 2.5 0 0 0 7.5 21h9a2.5 2.5 0 0 0 2.5-2.5V12'),
  clock: stroke('M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12 7v5l3 2'),
  arrow: '<svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M7 13 13 7M8 7h5v5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  grid: stroke('M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z'),
  close: stroke('m6 6 12 12M18 6 6 18', 2),
  prev: stroke('m15 5-7 7 7 7', 2),
  next: stroke('m9 5 7 7-7 7', 2),
};

function addressLine(shop) {
  return [[shop.street_address, shop.suite].filter(Boolean).join(', '), shop.city, [shop.state, shop.zip_code].filter(Boolean).join(' ')].filter(Boolean).join(', ');
}
function directionsUrl(shop) {
  const q = shop.latitude && shop.longitude && !shop.street_address ? `${shop.latitude},${shop.longitude}` : [shop.name, addressLine(shop) || `${shop.city} ${shop.state}`].filter(Boolean).join(', ');
  return 'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(q);
}
function mapEmbed(shop) {
  const lat = Number(shop.latitude), lon = Number(shop.longitude);
  if (!shop.latitude || !Number.isFinite(lat) || !Number.isFinite(lon) || (lat === 0 && lon === 0)) return '';
  const d = 0.006;
  const src = `https://www.openstreetmap.org/export/embed.html?bbox=${lon - d},${lat - d * 0.6},${lon + d},${lat + d * 0.6}&layer=mapnik&marker=${lat},${lon}`;
  return `<div class="bp-map"><iframe title="Map showing ${e(shop.name)}" src="${e(src)}" loading="lazy" referrerpolicy="no-referrer"></iframe><a class="bp-map-credit" href="https://www.openstreetmap.org/?mlat=${lat}&amp;mlon=${lon}#map=17/${lat}/${lon}" target="_blank" rel="noopener">© OpenStreetMap</a></div>`;
}
const tel = (phone) => String(phone || '').replace(/[^\d+]/g, '');
const firstNameInitial = (name) => {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return 'Tovara customer';
  return parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1][0].toUpperCase()}.` : parts[0];
};
const stars = (n) => '★★★★★'.slice(0, Math.round(n)) + '☆☆☆☆☆'.slice(0, 5 - Math.round(n));
const specialtyOf = (p) => { const s = PRO_LABELS[p.category] || String(p.category || 'Professional').replace(/_/g, ' '); return s.charAt(0).toUpperCase() + s.slice(1); };
const minPrice = (services) => services.filter((s) => s.price_cents != null && s.price_cents > 0).reduce((m, s) => Math.min(m, s.price_cents), Infinity);
const money = (cents) => '$' + (cents % 100 ? (cents / 100).toFixed(2) : String(cents / 100));

// ---- sections ---------------------------------------------------------------------------------------------------
function aboutSection(shop, about, specialties, amenities) {
  if (!about && !specialties.length && !amenities.length) return '';
  return `<section class="bp-section" id="about" aria-labelledby="bp-about-h"><h2 id="bp-about-h">About</h2>
    ${about ? `<div class="bp-bio${about.length > 420 ? ' is-long' : ''}" data-bio id="bp-bio">${about.split(/\n{2,}/).map((para) => `<p>${e(para).replace(/\n/g, '<br>')}</p>`).join('')}</div>${about.length > 420 ? '<button type="button" class="bp-textbtn" data-bio-toggle aria-expanded="false" aria-controls="bp-bio">Read more</button>' : ''}` : ''}
    ${specialties.length ? `<h3 class="bp-sub">Specialties</h3><ul class="bp-tags">${specialties.map((s) => `<li>${e(s)}</li>`).join('')}</ul>` : ''}
    ${amenities.length ? `<h3 class="bp-sub">Good to know</h3><ul class="bp-amenities">${amenities.map((a) => `<li>${e(a)}</li>`).join('')}</ul>` : ''}
  </section>`;
}

function teamSection(team, { verified, shopName, shopId, reviews }) {
  if (!team.length) return '';
  // Links from a verified team carry ?source=shop-<id> so the business can see visits that started on its page.
  const tag = verified && shopId ? `?source=shop-${Number(shopId)}` : '';
  const heading = verified ? 'Meet the team' : 'Professionals who list this business';
  return `<section class="bp-section" id="team" aria-labelledby="bp-team-h"><div class="bp-section-head"><h2 id="bp-team-h">${heading}</h2>${verified ? `<span class="bp-section-meta">${team.length} ${team.length === 1 ? 'professional' : 'professionals'}</span>` : ''}</div>
    ${verified ? '' : `<p class="bp-lede">These professionals name ${e(shopName)} on their own Tovara profiles. The business has not confirmed them as staff.</p>`}
    <ul class="bp-team">${team.map((p) => {
      const photo = P.imageUrl(p.profile_photo_url);
      const book = P.publicUrl(p.booking_url);
      const r = verified && reviews.byPro[Number(p.id)];
      const profile = `/pro/${Number(p.id)}${tag}`;
      return `<li class="bp-member${photo ? ' has-photo' : ''}">
        <a class="bp-member-main" href="${profile}">${photo ? `<img src="${e(photo)}" alt="" loading="lazy" decoding="async" width="64" height="64" onerror="this.remove()">` : ''}
          <span class="bp-member-text"><strong>${e(p.business_name)}</strong><span>${p.title ? `${e(p.title)} · ` : ''}${e(specialtyOf(p))}</span>
          ${p.license_verified || r ? `<span class="bp-member-meta">${r ? `<span class="bp-rating"><span class="bp-star" aria-hidden="true">★</span> ${r.average.toFixed(1)} <span class="bp-muted">(${r.n})</span></span>` : ''}${p.license_verified ? '<span class="bp-license">License verified</span>' : ''}</span>` : ''}</span></a>
        <div class="bp-member-actions">${book ? `<a class="btn small bp-member-book" href="/book/${Number(p.id)}${tag}" rel="nofollow">Book</a>` : ''}<a class="bp-textlink" href="${profile}">Profile</a></div>
      </li>`;
    }).join('')}</ul></section>`;
}

function servicesSection(services, { bookHref }) {
  if (!services.length) return '';
  const groups = P.groupServices(services);
  return `<section class="bp-section" id="services" aria-labelledby="bp-services-h"><div class="bp-section-head"><h2 id="bp-services-h">Services</h2><span class="bp-section-meta">${services.length} ${services.length === 1 ? 'service' : 'services'}</span></div>
    ${groups.length > 1 ? `<nav class="bp-chips-scroll" aria-label="Service categories">${groups.map((g, i) => `<a href="#svc-${i}">${e(g.label)}</a>`).join('')}</nav>` : ''}
    ${groups.map((g, i) => `<div class="bp-menu" id="svc-${i}">${groups.length > 1 ? `<h3>${e(g.label)}</h3>` : ''}<ul>${g.items.map((s) => {
      const price = P.formatPrice(s), dur = P.formatDuration(s.duration_minutes);
      return `<li><div class="bp-menu-text"><strong>${e(s.name)}</strong>${dur || s.description ? `<span>${[dur, s.description].filter(Boolean).map(e).join(' · ')}</span>` : ''}</div>
        <div class="bp-menu-side">${price ? `<span class="bp-price">${e(price)}</span>` : ''}${bookHref ? `<a class="bp-mini-book" href="${bookHref}" rel="nofollow" aria-label="Book ${e(s.name)}">Book</a>` : ''}</div></li>`;
    }).join('')}</ul></div>`).join('')}
    <p class="bp-fineprint">Prices and durations are set by the business and may vary. Confirm when you book.</p></section>`;
}

// Tile counts that always fill the grid (1, 2, 3, 5 or 9); every photo is still in the full-screen viewer.
function gallerySection(photos, shopName) {
  const list = photos.map((ph) => ({ src: P.imageUrl(ph.image_url), caption: String(ph.caption || ''), kind: P.PHOTO_KINDS[ph.kind] || '' })).filter((ph) => ph.src);
  if (!list.length) return '';
  const n = list.length;
  const tiles = n >= 9 ? 9 : n >= 5 ? 5 : n >= 3 ? 3 : n;
  const shown = list.slice(0, tiles);
  return `<section class="bp-section" id="photos" aria-labelledby="bp-photos-h"><div class="bp-section-head"><h2 id="bp-photos-h">Photos</h2>${n > 1 ? `<button type="button" class="bp-textbtn" data-lightbox-index="0">${icon.grid}<span>View all ${n}</span></button>` : ''}</div>
    <div class="bp-gallery bp-gallery-${tiles}">${shown.map((ph, i) => `<a class="bp-shot${i === 0 ? ' bp-shot-lead' : ''}" href="${e(ph.src)}" data-lightbox-index="${i}" aria-label="Open photo ${i + 1} of ${n}${ph.caption ? ': ' + e(ph.caption) : ''}">
      <img src="${e(ph.src)}" alt="${e(ph.caption || (ph.kind ? `${ph.kind} at ${shopName}` : `Photo of ${shopName}`))}" loading="${i < 3 ? 'eager' : 'lazy'}" decoding="async" width="600" height="600" onerror="this.closest('.bp-shot').remove()">
      ${i === tiles - 1 && n > tiles ? `<span class="bp-shot-more">+${n - tiles}</span>` : ''}${tiles === 9 && i === 4 ? `<span class="bp-shot-more bp-more-phone" aria-hidden="true">+${n - 5}</span>` : ''}</a>`).join('')}</div>
    <script type="application/json" id="bp-gallery-data">${JSON.stringify(list.map(({ src, caption }) => ({ src, caption }))).replace(/</g, '\\u003c')}</script>
  </section>`;
}

function reviewsSection(reviews) {
  if (!reviews || !reviews.total) return '';
  const pct = (n) => Math.round((100 * n) / reviews.total);
  return `<section class="bp-section" id="reviews" aria-labelledby="bp-reviews-h"><div class="bp-section-head"><h2 id="bp-reviews-h">Reviews</h2><span class="bp-section-meta">From Tovara customers of this team</span></div>
    <div class="bp-rating-summary"><div class="bp-rating-big"><strong>${reviews.average.toFixed(1)}</strong><span class="bp-stars" aria-label="${reviews.average.toFixed(1)} out of 5">${stars(reviews.average)}</span><span>${reviews.total} ${reviews.total === 1 ? 'review' : 'reviews'}</span></div>
      <div class="bp-bars">${reviews.distribution.map((count, i) => `<div><span>${5 - i}</span><i><b style="width:${pct(count)}%"></b></i></div>`).join('')}</div></div>
    <ul class="bp-reviews">${reviews.recent.map((r) => `<li><div class="bp-review-top"><strong>${e(firstNameInitial(r.customer_name))}</strong><span class="bp-stars" aria-label="${Number(r.rating)} out of 5">${stars(Number(r.rating))}</span></div>
      <p class="bp-review-for">for ${e(r.pro_name)}</p>${r.comment ? `<p>${e(r.comment)}</p>` : ''}</li>`).join('')}</ul>
    <p class="bp-fineprint">Reviews are written by Tovara customers about individual professionals on this team.</p></section>`;
}

function hoursBlock(hours, open) {
  const rows = P.hoursRows(hours);
  if (!rows.length) return '';
  return `<div class="bp-hours"><h3>Hours</h3><table>${rows.map((h) => `<tr${open && open.day === h.day ? ' class="is-today"' : ''}><th scope="row">${h.label}${open && open.day === h.day ? ' <span class="bp-sr">(today)</span>' : ''}</th><td>${e(h.text)}</td></tr>`).join('')}</table></div>`;
}

function visitSection(shop, { full, open }) {
  const addr = addressLine(shop);
  const phone = String(shop.phone || '').trim();
  const website = P.publicUrl(shop.website_url);
  const social = full ? Object.entries(shop.social_links || {}).filter(([k, v]) => P.SOCIAL[k] && P.publicUrl(v)) : [];
  const hours = full ? hoursBlock(shop.hours, open) : '';
  return `<section class="bp-section bp-visit" id="visit" aria-labelledby="bp-visit-h"><h2 id="bp-visit-h">Visit</h2>
    ${mapEmbed(shop)}
    <div class="bp-visit-grid"><div>
      <div class="bp-row">${icon.pin}<div><strong>${e(shop.name)}</strong><p>${e(addr || `${shop.city}, ${shop.state}`)}</p><a class="bp-textlink" href="${e(directionsUrl(shop))}" target="_blank" rel="noopener noreferrer">Get directions ${icon.arrow}</a></div></div>
      ${phone ? `<div class="bp-row">${icon.phone}<a class="bp-textlink" href="tel:${e(tel(phone))}">${e(phone)}</a></div>` : ''}
      ${website ? `<div class="bp-row">${icon.globe}<a class="bp-textlink" href="${e(website)}" target="_blank" rel="noopener noreferrer">${e(new URL(website).hostname.replace(/^www\./, ''))}</a></div>` : ''}
      ${social.length ? `<div class="bp-social">${social.map(([k, v]) => `<a href="${e(v)}" target="_blank" rel="noopener noreferrer nofollow">${e(P.SOCIAL[k].label)} ${icon.arrow}</a>`).join('')}</div>` : ''}
    </div>${hours}</div>
  </section>`;
}

function joinCard(shop, relationship, csrf) {
  if (!relationship) return '';
  const manage = '<a class="bp-textlink" href="/dashboard/pro/businesses">My workplaces</a>';
  const body = {
    none: `<div><h2>Work here?</h2><p>Ask to appear on this page with your Tovara profile. The owner approves your request.</p></div><form method="POST" action="/shop/${Number(shop.id)}/join"><input type="hidden" name="_csrf" value="${e(csrf || '')}"><button class="btn secondary" type="submit">Request to join</button></form>`,
    requested: `<div><h2>Request sent</h2><p>Your request to join is waiting for the owner.</p></div>${manage}`,
    pending: `<div><h2>You’re invited</h2><p>This business invited you to join its page.</p></div><a class="btn" href="/dashboard/pro/businesses">Review invitation</a>`,
    accepted: `<div><h2>You’re on this team</h2><p>You can leave at any time from ${manage}.</p></div>`,
  }[relationship.status];
  return body ? `<section class="bp-card-note bp-join">${body}</section>` : '';
}

function claimCard(shop) {
  const checked = shop.source_checked_at ? new Date(shop.source_checked_at) : null;
  const source = shop.source_name ? `${e(shop.source_name)}${checked && !Number.isNaN(checked.getTime()) ? `, checked ${e(checked.toISOString().slice(0, 10))}` : ''}` : '';
  return `<section class="bp-card-note bp-claim" aria-labelledby="bp-claim-h"><div><h2 id="bp-claim-h">Own this business?</h2>
    <p>Claim this page for free to add your photos, services, hours and team, and see how many people view and book. Business pages are always free.</p></div>
    <a class="btn secondary" href="/shop/${Number(shop.id)}/claim" rel="nofollow">Claim this business</a></section>
    <p class="bp-provenance">This listing was created from public business records${source ? ` (${source})` : ''}. Details may have changed. <a href="/report?type=shop&amp;id=${Number(shop.id)}" rel="nofollow">Suggest a correction</a></p>`;
}

// ---- page -------------------------------------------------------------------------------------------------------
function renderProfile({ shop, profile, listedPros = [], mode = 'public', canEdit = false, relationship = null, csrf = '', reviews = null, saveControl = '', saveControlCompact = '', shareUrl = '' }) {
  const claimed = shop.claim_status === 'claimed';
  const full = claimed && (mode === 'preview' || (mode === 'public' && shop.profile_published_at));
  const categories = profile.categories.map(shopCategoryLabel).filter(Boolean);
  const booking = P.publicUrl(shop.booking_url);
  const website = P.publicUrl(shop.website_url);
  const phone = String(shop.phone || '').trim();
  const place = [shop.neighborhood && full ? shop.neighborhood : '', shop.city, shop.state].filter(Boolean).join(', ');
  const services = full ? profile.services : [];
  const photos = full ? profile.photos : [];
  const team = full ? profile.team : (!claimed ? listedPros : []);
  const teamReviews = full && reviews ? reviews : { total: 0, byPro: {}, recent: [], distribution: [0, 0, 0, 0, 0], average: 0 };
  const specialties = full ? (shop.specialties || []) : [];
  const amenities = full ? (shop.amenities || []) : [];
  const about = full ? String(shop.description || '').trim() : '';
  const open = full ? P.openState(shop.hours) : null;
  // Featured cover: the owner's chosen cover, else their first gallery photo. Never a stock image.
  const coverUrl = full ? (P.imageUrl(shop.cover_url) || (photos[0] && P.imageUrl(photos[0].image_url)) || '') : '';
  const logoUrl = full ? P.imageUrl(shop.logo_url) : '';
  const platform = booking ? identifyBookingPlatform(booking) : null;
  const bookHref = booking ? `/shop/${Number(shop.id)}/book` : '';
  const bookableTeam = team.filter((p) => P.publicUrl(p.booking_url)).length;
  // Primary action: the business's own booking link; otherwise send customers to choose a professional.
  const primary = bookHref ? { href: bookHref, label: 'Book appointment', external: true }
    : bookableTeam ? { href: '#team', label: full ? 'Choose a professional' : 'See professionals', external: false } : null;
  const from = minPrice(services);
  const chips = [
    teamReviews.total ? `<a class="bp-chip" href="#reviews"><span class="bp-star" aria-hidden="true">★</span> ${teamReviews.average.toFixed(1)} <span>(${teamReviews.total})</span></a>` : '',
    full && team.length ? `<a class="bp-chip" href="#team">${team.length} ${team.length === 1 ? 'professional' : 'professionals'}</a>` : '',
    Number.isFinite(from) ? `<a class="bp-chip" href="#services">From ${money(from)}</a>` : '',
    platform ? `<span class="bp-chip">Books on ${e(platform.name)}</span>` : '',
  ].filter(Boolean);
  const primaryBtn = (cls = '') => primary ? `<a class="btn bp-book${cls}" href="${e(primary.href)}"${primary.external ? ' rel="nofollow"' : ''}>${e(primary.label)}${primary.external ? ` ${icon.arrow}` : ''}</a>` : '';
  const shareBtn = `<button type="button" class="bp-icon-btn" hidden data-share data-share-url="${e(shareUrl)}" data-share-title="${e(shop.name)} on Tovara" aria-label="Share ${e(shop.name)}">${icon.share}<span>Share</span></button>`;
  const sections = [
    about || specialties.length || amenities.length ? ['about', 'About'] : null, team.length ? ['team', 'Team'] : null, services.length ? ['services', 'Services'] : null,
    photos.length ? ['photos', 'Photos'] : null, teamReviews.total ? ['reviews', 'Reviews'] : null, ['visit', 'Visit'],
  ].filter(Boolean);

  const waiting = !require('./shop-approval').isApproved(shop);
  const banner = waiting ? `<div class="bp-preview-bar" role="status"><div class="bp-wrap"><span><strong>Private preview.</strong> Customers can’t see this page until Tovara approves it.</span>${canEdit ? `<a class="btn small" href="/dashboard/shop?shop=${Number(shop.id)}">Back to dashboard</a>` : '<a class="btn small" href="/admin/business-approvals">Back to approvals</a>'}</div></div>` : mode === 'preview' ? `<div class="bp-preview-bar" role="status"><div class="bp-wrap"><span><strong>Preview.</strong> ${shop.profile_published_at ? 'This is how customers see your page.' : 'Customers see a basic listing until you publish.'}</span><a class="btn small" href="/dashboard/shop?shop=${Number(shop.id)}${shop.profile_published_at ? '' : '&step=6'}">${shop.profile_published_at ? 'Back to dashboard' : 'Review and publish'}</a></div></div>` : '';
  const closed = shop.operational_status === 'closed' ? '<p class="bp-alert">This business may have closed. We are reviewing this listing.</p>' : '';
  const openLine = open && open.known ? `<span class="bp-open${open.open ? ' is-open' : ''}">${icon.clock}${e(open.text)}</span>` : '';

  return `<link rel="stylesheet" href="/shop-profile.css?v=4">${banner}
  <article class="bp${primary ? ' has-sticky' : ''}" data-business>
    <header class="bp-hero${coverUrl ? ' has-cover' : ''}">
      ${coverUrl ? `<div class="bp-cover"><img src="${e(coverUrl)}" alt="" fetchpriority="high" decoding="async" style="object-position:50% ${Number(shop.cover_position ?? 50)}%" onerror="this.parentNode.remove()"></div>` : ''}
      <div class="bp-wrap bp-identity${logoUrl ? ' has-logo' : ''}">
        ${logoUrl ? `<img class="bp-logo" src="${e(logoUrl)}" alt="${e(shop.name)} logo" width="104" height="104" decoding="async" onerror="this.remove()">` : ''}
        <div class="bp-title">
          ${categories.length ? `<p class="bp-kind">${categories.map(e).join(' · ')}</p>` : ''}
          <h1>${e(shop.name)}</h1>
          ${full && shop.tagline ? `<p class="bp-tagline">${e(shop.tagline)}</p>` : ''}
          <p class="bp-where"><span>${e(place)}</span>${openLine}</p>
          ${claimed ? `<div class="bp-badges"><span class="bp-badge">${icon.check}<span>Claimed by the business</span></span></div>` : '<p class="bp-unclaimed">Unclaimed listing</p>'}
        </div>
      </div>
      <div class="bp-wrap">
        ${chips.length ? `<div class="bp-chips">${chips.join('')}</div>` : ''}
        <div class="bp-actions">${primaryBtn()}<div class="bp-secondary">${saveControl}${shareBtn}${website ? `<a class="bp-icon-btn" href="${e(website)}" target="_blank" rel="noopener noreferrer">${icon.globe}<span>Website</span></a>` : ''}${phone ? `<a class="bp-icon-btn" href="tel:${e(tel(phone))}">${icon.phone}<span>Call</span></a>` : ''}${canEdit ? `<a class="bp-icon-btn" href="/dashboard/shop?shop=${Number(shop.id)}">Edit page</a>` : ''}</div></div>
        ${platform && bookHref ? `<p class="bp-book-note">You’ll book on ${e(platform.name)}.</p>` : ''}
        ${closed}
      </div>
    </header>
    ${sections.length > 2 ? `<nav class="bp-tabs" aria-label="On this page"><div class="bp-wrap">${sections.map(([id, label]) => `<a href="#${id}">${label}</a>`).join('')}</div></nav>` : ''}
    <div class="bp-wrap bp-layout">
      <div class="bp-main">
        ${aboutSection(shop, about, specialties, amenities)}
        ${teamSection(team, { verified: full, shopName: shop.name, shopId: shop.id, reviews: teamReviews })}
        ${servicesSection(services, { bookHref })}
        ${gallerySection(photos, shop.name)}
        ${reviewsSection(teamReviews)}
        ${visitSection(shop, { full, open })}
        ${claimed ? joinCard(shop, canEdit ? null : relationship, csrf) : claimCard(shop)}
      </div>
      <aside class="bp-side" aria-label="Book ${e(shop.name)}">
        <div class="bp-card">
          <strong class="bp-card-name">${e(shop.name)}</strong>
          ${openLine ? `<p class="bp-card-open">${openLine}</p>` : ''}
          <p class="bp-card-where">${e(addressLine(shop) || place)}</p>
          ${primaryBtn(' block')}
          ${platform && bookHref ? `<p class="bp-book-note">You’ll book on ${e(platform.name)}.</p>` : ''}
          <div class="bp-secondary">${saveControl}${shareBtn}</div>
          <a class="bp-textlink" href="${e(directionsUrl(shop))}" target="_blank" rel="noopener noreferrer">Get directions ${icon.arrow}</a>
        </div>
      </aside>
    </div>
    ${primary ? `<div class="bp-sticky" role="region" aria-label="Book ${e(shop.name)}"><div class="bp-sticky-id"><strong>${e(shop.name)}</strong><span>${e(open && open.known ? open.text : (categories[0] || place))}</span></div>${saveControlCompact ? `<div class="bp-sticky-fav">${saveControlCompact}</div>` : ''}${primaryBtn()}</div>` : ''}
    ${photos.length ? `<dialog class="bp-lightbox" aria-label="Photos of ${e(shop.name)}" data-lightbox>
      <div class="bp-lb-bar"><span class="bp-lb-count" aria-live="polite"></span><button type="button" class="bp-lb-close" data-lb-close aria-label="Close">${icon.close}</button></div>
      <figure class="bp-lb-stage"><img alt="" data-lb-img><figcaption data-lb-caption></figcaption></figure>
      <button type="button" class="bp-lb-nav bp-lb-prev" data-lb-prev aria-label="Previous photo">${icon.prev}</button><button type="button" class="bp-lb-nav bp-lb-next" data-lb-next aria-label="Next photo">${icon.next}</button>
    </dialog>` : ''}
    <div class="bp-toast" role="status" aria-live="polite" hidden data-toast></div>
  </article>
  <script src="/shop-profile.js?v=4" defer></script>`;
}

function structuredData(shop, profile, full, url = require('./site-url').siteUrl('/shop/' + Number(shop.id))) {
  const type = SCHEMA_TYPES[profile.categories[0]] || 'HealthAndBeautyBusiness';
  const hours = full && shop.hours ? Object.entries(shop.hours).filter(([, h]) => h && !h.closed && h.open).map(([d, h]) => ({ '@type': 'OpeningHoursSpecification', dayOfWeek: DAY_SCHEMA[d], opens: h.open, closes: h.close })) : [];
  const images = full ? [P.publicUrl(shop.cover_url), ...profile.photos.slice(0, 6).map((p) => P.publicUrl(p.image_url))].filter(Boolean) : [];
  const sameAs = [P.publicUrl(shop.website_url), ...(full ? Object.values(shop.social_links || {}).map(P.publicUrl) : [])].filter(Boolean);
  const data = {
    '@context': 'https://schema.org', '@type': type, '@id': url, name: shop.name, url,
    description: (full && (shop.tagline || shop.description)) || undefined,
    image: images.length ? [...new Set(images)] : undefined, logo: (full && P.publicUrl(shop.logo_url)) || undefined, telephone: shop.phone || undefined,
    address: { '@type': 'PostalAddress', streetAddress: [shop.street_address, shop.suite].filter(Boolean).join(', ') || undefined, addressLocality: shop.city || undefined, addressRegion: shop.state || undefined, postalCode: shop.zip_code || undefined, addressCountry: 'US' },
    geo: Number.isFinite(Number(shop.latitude)) && shop.latitude ? { '@type': 'GeoCoordinates', latitude: Number(shop.latitude), longitude: Number(shop.longitude) } : undefined,
    openingHoursSpecification: hours.length ? hours : undefined,
    sameAs: sameAs.length ? sameAs : undefined,
    makesOffer: full && profile.services.length ? profile.services.slice(0, 50).map((s) => ({ '@type': 'Offer', itemOffered: { '@type': 'Service', name: s.name }, ...(s.price_cents != null && s.price_type === 'fixed' ? { price: (s.price_cents / 100).toFixed(2), priceCurrency: 'USD' } : {}) })) : undefined,
  };
  return JSON.parse(JSON.stringify(data));
}

function metaDescription(shop, profile, full) {
  const cats = profile.categories.map(shopCategoryLabel).filter(Boolean).slice(0, 2).join(' and ').toLowerCase();
  const lead = full && (shop.tagline || shop.description) ? String(shop.tagline || shop.description).slice(0, 110).trim() + '. ' : '';
  // Only promise what the page really shows: an unclaimed listing has contact details, not photos or a team.
  const has = full ? [profile.services.length && 'services', profile.photos.length && 'photos', profile.team.length && 'the team', 'hours and location'] : [shop.phone && 'phone number', shop.website_url && 'website', shop.booking_url && 'booking link', shop.street_address && 'directions'];
  const list = has.filter(Boolean);
  const offers = list.length > 1 ? list.slice(0, -1).join(', ') + ' and ' + list[list.length - 1] : list[0];
  const where = [!full && shop.street_address, shop.city, shop.state].filter(Boolean).join(', ');
  return `${lead}${shop.name}${cats ? `, ${cats}` : ''} ${!full && shop.street_address ? 'at' : 'in'} ${where}. ${offers ? `Find ${offers} on Tovara.` : 'Listed on Tovara.'}`.slice(0, 300);
}

module.exports = { renderProfile, structuredData, metaDescription, addressLine, directionsUrl, firstNameInitial };
