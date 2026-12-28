'use strict';
// Public professional profile (/pro/:id). Mobile-first, editorial, and honest:
// every section appears only when there is real data for it, so sparse imported profiles still look finished,
// and nothing is ever filled with placeholder text or stock photography.
const db = require('../db');
const { escapeHtml, money, slugCategory, avgRating } = require('./util');
const { identifyBookingPlatform, isDirectoryPage } = require('./booking-platforms');
const { favoriteIds, favoriteControl } = require('./favorites');
const { followIds, followControl, publicUpdates, renderUpdate } = require('./following');
const portfolioStore = require('./portfolio');
const { completion } = require('./profile-completion');
const businessTeam = require('./business-team');

// ------------------------------------------------------------------ helpers
function safeExternalUrl(value) {
  const clean = String(value || '').trim();
  if (!clean || clean.length > 2048) return '';
  try { const url = new URL(clean); if (!['http:', 'https:'].includes(url.protocol) || !url.hostname) return ''; url.username = ''; url.password = ''; return url.toString(); } catch (_) { return ''; }
}
function directBookingUrl(value) { const url = safeExternalUrl(value); return url && !isDirectoryPage(url) ? url : ''; }
// Images we serve: our own uploads or https URLs (Supabase Storage). Anything else is dropped.
function safeImageUrl(value) {
  const clean = String(value || '').trim();
  if (/^\/uploads\/[A-Za-z0-9/_.-]+\.(?:jpe?g|png|webp|gif|avif|heic|heif)$/i.test(clean) && !clean.includes('..')) return clean;
  const url = safeExternalUrl(clean);
  return url && url.startsWith('https://') ? url : '';
}
function slugify(text) { return String(text || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60); }
function profilePath(pro) { const slug = slugify(pro.business_name); return `/pro/${Number(pro.id)}${slug ? '-' + slug : ''}`; }
function siteOrigin() { return require('./site-url').appOrigin(); }
function firstNameInitial(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return 'Tovara customer';
  return parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1][0].toUpperCase()}.` : parts[0];
}
function duration(minutes) {
  const m = Number(minutes); if (!Number.isFinite(m) || m <= 0) return '';
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60); const r = m % 60;
  return r ? `${h} hr ${r} min` : `${h} hr${h > 1 ? 's' : ''}`;
}

const ICON = {
  check: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 1.8 12 3.6l2.7-.3.8 2.6 2.4 1.3-.8 2.6 1.2 2.4-2.2 1.6-.1 2.7-2.7.5-1.8 2.1L10 17.9l-2.5 1.1-1.8-2.1-2.7-.5-.1-2.7-2.2-1.6 1.2-2.4-.8-2.6 2.4-1.3.8-2.6 2.7.3L10 1.8Z" fill="currentColor"/><path d="m6.6 10.2 2.2 2.1 4.6-4.6" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  share: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 15V3m0 0L7.5 7.5M12 3l4.5 4.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M5 12v6.5A2.5 2.5 0 0 0 7.5 21h9a2.5 2.5 0 0 0 2.5-2.5V12" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  pin: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 21s-6.5-6.1-6.5-11a6.5 6.5 0 1 1 13 0c0 4.9-6.5 11-6.5 11Z" stroke="currentColor" stroke-width="1.8"/><circle cx="12" cy="10" r="2.3" stroke="currentColor" stroke-width="1.8"/></svg>',
  arrow: '<svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M7 13 13 7M8 7h5v5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  close: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  prev: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m15 5-7 7 7 7" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  next: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m9 5 7 7-7 7" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  grid: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="4" y="4" width="7" height="7" rx="1.5" stroke="currentColor" stroke-width="1.8"/><rect x="13" y="4" width="7" height="7" rx="1.5" stroke="currentColor" stroke-width="1.8"/><rect x="4" y="13" width="7" height="7" rx="1.5" stroke="currentColor" stroke-width="1.8"/><rect x="13" y="13" width="7" height="7" rx="1.5" stroke="currentColor" stroke-width="1.8"/></svg>',
};

// ------------------------------------------------------------------ data (bounded: one query per section)
const PRO_COLUMNS = `id, user_id, business_name, category, bio, city, state, workplace_name, street_address, suite, zip_code,
  license_verified, license_number, license_state, latitude, longitude, instagram_url, tiktok_url, facebook_url, website_url,
  booking_url, onboarding_completed, price_min, price_max, years_experience, claim_status, claimed_at, source_name, source_url,
  profile_photo_url, professional_handle,
  (SELECT string_agg(pc.category, ',' ORDER BY pc.category) FROM pro_categories pc WHERE pc.pro_id = pro_profiles.id) AS category_list`;
function loadPro(proId) { return db.prepare(`SELECT ${PRO_COLUMNS} FROM pro_profiles WHERE id = ?`).get(proId); }

function visibleSql(alias) {
  const p = alias; const s = 'rs';
  let sql = `((${p}.user_id IS NULL AND ${p}.claim_status IN ('unclaimed','claim_pending') AND COALESCE(${p}.business_name,'') <> '' AND COALESCE(${p}.city,'') <> '' AND COALESCE(${p}.state,'') <> '' AND COALESCE(${p}.source_url,'') <> '' AND COALESCE(${p}.source_name,'') <> '') OR (${p}.user_id IS NOT NULL AND (${p}.onboarding_completed=1 OR (${p}.claimed_at IS NOT NULL AND COALESCE(${p}.source_url,'') <> '' AND COALESCE(${p}.business_name,'') <> '' AND COALESCE(${p}.city,'') <> '' AND COALESCE(${p}.state,'') <> '')) AND (${s}.status='active' OR (${s}.status='trialing' AND ${s}.trial_ends_at > CURRENT_TIMESTAMP) OR (${s}.status IN ('past_due','unpaid') AND ${s}.past_due_since IS NOT NULL AND ${s}.past_due_since > CURRENT_TIMESTAMP - INTERVAL '7 days'))))`;
  if (businessTeam.enabled()) sql = sql.replace(`${s}.status='active'`, `EXISTS(SELECT 1 FROM (${businessTeam.coverageSql}) sponsored WHERE sponsored.pro_id=${p}.id) OR ${s}.status='active'`);
  return sql;
}

// Up to 4 nearby colleagues in the same trade: same workplace first, then same ZIP, then the same city.
function loadRelated(pro, categories) {
  const trade = categories[0] || pro.category;
  if (!trade || !pro.city || !pro.state) return [];
  try {
    return db.prepare(`SELECT rp.id, rp.business_name, rp.category, rp.city, rp.state, rp.workplace_name, rp.profile_photo_url, rp.claim_status, rp.license_verified
      FROM pro_profiles rp LEFT JOIN subscriptions rs ON rs.pro_id = rp.id
      WHERE rp.id <> ? AND LOWER(rp.city) = LOWER(?) AND UPPER(rp.state) = UPPER(?) AND ${visibleSql('rp')}
        AND EXISTS (SELECT 1 FROM pro_categories rc WHERE rc.pro_id = rp.id AND rc.category = ?)
      ORDER BY (LOWER(COALESCE(rp.workplace_name, '')) = LOWER(?) AND COALESCE(rp.workplace_name, '') <> '') DESC,
        (COALESCE(rp.zip_code, '') = ? AND COALESCE(?, '') <> '') DESC, (rp.claim_status = 'claimed') DESC,
        (COALESCE(rp.profile_photo_url, '') <> '') DESC, rp.id DESC
      LIMIT 4`).all(pro.id, pro.city, pro.state, trade, pro.workplace_name || '', pro.zip_code || '', pro.zip_code || '');
  } catch (err) { console.error('Related professionals unavailable', err && err.message); return []; }
}

// The business this professional belongs to: an accepted team membership, else a listed business with the same
// name in the same city (indexed on lower(name), lower(city), upper(state)).
function loadBusiness(pro) {
  try {
    const team = db.prepare("SELECT s.id, s.name FROM shop_team_members m JOIN shops s ON s.id = m.shop_id WHERE m.pro_id = ? AND m.status = 'accepted' ORDER BY m.accepted_at DESC NULLS LAST LIMIT 1").get(pro.id);
    if (team) return team;
  } catch (_) { /* team tables not migrated */ }
  if (!pro.workplace_name || !pro.city) return null;
  try {
    return db.prepare(`SELECT id, name FROM shops WHERE LOWER(name) = LOWER(?) AND LOWER(city) = LOWER(?) AND UPPER(state) = UPPER(?) AND COALESCE(operational_status, 'uncertain') <> 'closed' AND ${require('./shop-approval').publicSql('shops')} LIMIT 1`).get(pro.workplace_name, pro.city, pro.state) || null;
  } catch (_) { return null; }
}

function loadOpening(proId) {
  try {
    const row = db.prepare("SELECT id, available_slots FROM marketing_campaigns WHERE pro_id = ? AND status = 'published' AND campaign_type IN ('openings-today','last-minute') AND created_at >= CURRENT_DATE ORDER BY created_at DESC LIMIT 1").get(proId);
    return row && Array.isArray(row.available_slots) ? row.available_slots.filter(Boolean).slice(0, 8) : [];
  } catch (err) { console.error('Profile opening lookup failed', err); return []; }
}

function load(pro) {
  const categories = pro.category_list ? String(pro.category_list).split(',').filter(Boolean) : (pro.category ? [pro.category] : []);
  const services = db.prepare('SELECT id, name, price, duration_minutes FROM services WHERE pro_id = ? ORDER BY price ASC, id').all(pro.id);
  const portfolio = portfolioStore.load(pro.id).map((item) => ({ ...item, src: safeImageUrl(item.image_url) })).filter((item) => item.src);
  const reviews = db.prepare('SELECT reviews.id, reviews.rating, reviews.comment, reviews.created_at, users.name AS customer_name FROM reviews JOIN users ON users.id = reviews.customer_id WHERE reviews.pro_id = ? ORDER BY reviews.created_at DESC LIMIT 50').all(pro.id);
  return { categories, services, portfolio, reviews, slots: loadOpening(pro.id), business: loadBusiness(pro), related: loadRelated(pro, categories) };
}

// ------------------------------------------------------------------ rendering
function badges(pro) {
  const out = [];
  if (pro.claim_status === 'claimed') out.push(`<span class="pp-badge pp-badge-claimed" title="This profile is managed by the professional">${ICON.check}<span>Claimed by owner</span></span>`);
  if (Number(pro.license_verified) > 0) out.push(`<span class="pp-badge pp-badge-license" title="License verified by Tovara">${ICON.check}<span>License verified</span></span>`);
  return out.join('');
}

function bookingBlock(pro, { bookingUrl, bookingHref, isOwn, websiteUrl, compact = false }) {
  if (isOwn) return `<a class="btn pp-book" href="/dashboard/pro/profile">Edit your profile</a>`;
  if (bookingUrl) {
    const platform = identifyBookingPlatform(bookingUrl);
    return `<a class="btn pp-book" href="${escapeHtml(bookingHref)}" rel="nofollow">Book appointment ${ICON.arrow}</a>${compact ? '' : `<p class="pp-book-note">You’ll book on ${platform ? escapeHtml(platform.name) : 'their own scheduling site'}.</p>`}`;
  }
  if (websiteUrl) return `<a class="btn secondary pp-book" href="${escapeHtml(websiteUrl)}" target="_blank" rel="noopener noreferrer nofollow">Visit website ${ICON.arrow}</a>`;
  return '';
}

function shareButton(pro, url, extraClass = '') {
  return `<button type="button" class="pp-icon-btn ${extraClass}" hidden data-share data-share-url="${escapeHtml(url)}" data-share-title="${escapeHtml(pro.business_name)} on Tovara" aria-label="Share ${escapeHtml(pro.business_name)}’s profile">${ICON.share}<span>Share</span></button>`;
}

function portfolioSection(portfolio, pro) {
  if (!portfolio.length) return '';
  // 1, 2, 3, 5 or 9 tiles: the layouts that never leave an empty cell.
  const n = portfolio.length; const take = n >= 9 ? 9 : n >= 5 ? 5 : n >= 3 ? 3 : n;
  const shown = portfolio.slice(0, take);
  const tiles = shown.map((item, i) => {
    const alt = item.caption ? item.caption : `Work by ${pro.business_name}, photo ${i + 1}`;
    return `<a class="pp-shot${i === 0 ? ' pp-shot-lead' : ''}" href="${escapeHtml(item.src)}" data-lightbox-index="${i}" aria-label="Open photo ${i + 1} of ${portfolio.length}${item.caption ? ': ' + escapeHtml(item.caption) : ''}"><img src="${escapeHtml(item.src)}" alt="${escapeHtml(alt)}" loading="${i < 3 ? 'eager' : 'lazy'}" decoding="async"${i === 0 ? ' fetchpriority="high"' : ''} width="600" height="600" onerror="this.closest('.pp-shot').remove()" />${i === shown.length - 1 && portfolio.length > shown.length ? `<span class="pp-shot-more">+${portfolio.length - shown.length}</span>` : ''}</a>`;
  }).join('');
  const data = portfolio.map((item) => ({ src: item.src, caption: item.caption || '' }));
  return `<section class="pp-section" id="work" aria-labelledby="pp-work-h">
    <div class="pp-section-head"><h2 id="pp-work-h">Work</h2>${portfolio.length > 1 ? `<button type="button" class="pp-text-btn" data-lightbox-index="0">${ICON.grid}<span>View all ${portfolio.length}</span></button>` : ''}</div>
    <div class="pp-gallery pp-gallery-${shown.length}">${tiles}</div>
    <script type="application/json" id="pp-gallery-data">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>
  </section>`;
}

function servicesSection(services, { bookingUrl, bookingHref, isOwn }) {
  if (!services.length) return '';
  return `<section class="pp-section" id="services" aria-labelledby="pp-services-h">
    <div class="pp-section-head"><h2 id="pp-services-h">Services</h2><span class="pp-section-meta">${services.length} service${services.length === 1 ? '' : 's'}</span></div>
    <ul class="pp-services">${services.map((s) => `<li><div><strong>${escapeHtml(s.name)}</strong>${duration(s.duration_minutes) ? `<span>${duration(s.duration_minutes)}</span>` : ''}</div><div class="pp-price">${Number(s.price) > 0 ? money(s.price) : ''}${!isOwn && bookingUrl ? `<a class="pp-mini-book" href="${escapeHtml(bookingHref)}" rel="nofollow" aria-label="Book ${escapeHtml(s.name)}">Book</a>` : ''}</div></li>`).join('')}</ul>
    <p class="pp-fineprint">Prices are set by the professional and may vary. Confirm when you book.</p>
  </section>`;
}

function aboutSection(pro, categories) {
  const bio = String(pro.bio || '').trim();
  const facts = [];
  if (Number(pro.years_experience) > 0) facts.push(['Experience', `${Number(pro.years_experience)} year${Number(pro.years_experience) === 1 ? '' : 's'}`]);
  if (categories.length) facts.push(['Specialties', categories.map(slugCategory).join(', ')]);
  if (Number(pro.license_verified) > 0) facts.push(['License', `Verified by Tovara${pro.license_state ? ' · ' + escapeHtml(pro.license_state) : ''}`]);
  else if (pro.claim_status === 'claimed' && pro.license_number) facts.push(['License', `Provided by the professional${pro.license_state ? ' · ' + escapeHtml(pro.license_state) : ''}`]);
  if (Number(pro.price_min) > 0 && Number(pro.price_max) >= Number(pro.price_min)) facts.push(['Typical price', `${money(pro.price_min)}–${money(pro.price_max)}`]);
  if (!bio && facts.length < 2) return '';
  const paragraphs = bio ? bio.split(/\n{2,}|\r\n\r\n/).map((p) => `<p>${escapeHtml(p.trim()).replace(/\n/g, '<br>')}</p>`).join('') : '';
  return `<section class="pp-section" id="about" aria-labelledby="pp-about-h"><h2 id="pp-about-h">About</h2>${paragraphs ? `<div class="pp-bio${bio.length > 420 ? ' is-long' : ''}" data-bio>${paragraphs}</div>${bio.length > 420 ? '<button type="button" class="pp-text-btn" data-bio-toggle aria-expanded="false">Read more</button>' : ''}` : ''}${facts.length ? `<dl class="pp-facts">${facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>` : ''}</section>`;
}

function reviewsSection(reviews) {
  if (!reviews.length) return '';
  const rating = avgRating(reviews);
  const counts = [5, 4, 3, 2, 1].map((n) => reviews.filter((r) => Math.round(Number(r.rating)) === n).length);
  return `<section class="pp-section" id="reviews" aria-labelledby="pp-reviews-h">
    <div class="pp-section-head"><h2 id="pp-reviews-h">Reviews</h2><span class="pp-section-meta">From Tovara customers</span></div>
    <div class="pp-rating-summary"><div class="pp-rating-big"><strong>${rating.toFixed(1)}</strong><span class="pp-stars" aria-label="${rating} out of 5">${'★'.repeat(Math.round(rating))}${'☆'.repeat(5 - Math.round(rating))}</span><span>${reviews.length} review${reviews.length === 1 ? '' : 's'}</span></div>
    <div class="pp-bars">${counts.map((c, i) => `<div><span>${5 - i}</span><i><b style="width:${reviews.length ? Math.round((c / reviews.length) * 100) : 0}%"></b></i></div>`).join('')}</div></div>
    <ul class="pp-reviews">${reviews.slice(0, 6).map((r) => `<li><div class="pp-review-top"><strong>${escapeHtml(firstNameInitial(r.customer_name))}</strong><span class="pp-stars" aria-label="${Number(r.rating)} out of 5">${'★'.repeat(Math.max(0, Math.min(5, Math.round(Number(r.rating)))))}</span></div>${r.comment ? `<p>${escapeHtml(r.comment)}</p>` : ''}</li>`).join('')}</ul>
  </section>`;
}

function locationSection(pro, business) {
  const street = [pro.street_address, pro.suite].filter(Boolean).join(', ');
  const place = [pro.city, [pro.state, pro.zip_code].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  if (!pro.workplace_name && !street && !place) return '';
  const destination = [pro.workplace_name, street, place].filter(Boolean).join(', ');
  const hasCoords = Number.isFinite(Number(pro.latitude)) && Number.isFinite(Number(pro.longitude)) && pro.latitude !== null && pro.longitude !== null;
  const directions = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(hasCoords && !street ? `${Number(pro.latitude)},${Number(pro.longitude)}` : destination)}`;
  const workplace = pro.workplace_name && pro.workplace_name !== pro.business_name
    ? (business ? `<a href="/shop/${Number(business.id)}">${escapeHtml(pro.workplace_name)}</a>` : escapeHtml(pro.workplace_name)) : '';
  return `<section class="pp-section" id="location" aria-labelledby="pp-location-h"><h2 id="pp-location-h">Location</h2>
    <div class="pp-location"><span class="pp-location-icon">${ICON.pin}</span><div>${workplace ? `<strong>${workplace}</strong>` : ''}<p>${escapeHtml([street, place].filter(Boolean).join(', '))}</p>
    ${street || hasCoords ? `<a class="pp-text-btn" href="${escapeHtml(directions)}" target="_blank" rel="noopener noreferrer">Get directions ${ICON.arrow}</a>` : ''}
    ${business ? `<a class="pp-text-btn" href="/shop/${Number(business.id)}">See the business ${ICON.arrow}</a>` : ''}</div></div>
  </section>`;
}

function socialSection(pro) {
  const links = [['Instagram', safeExternalUrl(pro.instagram_url)], ['TikTok', safeExternalUrl(pro.tiktok_url)], ['Facebook', safeExternalUrl(pro.facebook_url)], ['Website', safeExternalUrl(pro.website_url)]].filter(([, url]) => url);
  if (!links.length) return '';
  return `<div class="pp-links">${links.map(([label, url]) => `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer nofollow">${label} ${ICON.arrow}</a>`).join('')}</div>`;
}

function relatedSection(related, pro, categories) {
  if (!related.length) return '';
  const trade = slugCategory(categories[0] || pro.category);
  return `<section class="pp-section pp-related" aria-labelledby="pp-related-h"><div class="pp-section-head"><h2 id="pp-related-h">More ${escapeHtml(trade.toLowerCase())}s nearby</h2><a class="pp-text-btn" href="/search?category=${encodeURIComponent(categories[0] || pro.category)}&amp;city=${encodeURIComponent(pro.city + ', ' + pro.state)}">See all</a></div>
    <ul class="pp-related-list">${related.map((r) => {
      const photo = safeImageUrl(r.profile_photo_url);
      return `<li><a href="${escapeHtml(profilePath(r))}">${photo ? `<img src="${escapeHtml(photo)}" alt="" width="56" height="56" loading="lazy" decoding="async" onerror="this.remove()" />` : ''}<span><strong>${escapeHtml(r.business_name)}</strong><span>${escapeHtml([r.workplace_name && r.workplace_name !== r.business_name ? r.workplace_name : slugCategory(r.category), r.city].filter(Boolean).join(' · '))}</span></span></a></li>`;
    }).join('')}</ul></section>`;
}

function claimSection(pro) {
  if (pro.claim_status !== 'unclaimed') return '';
  return `<section class="pp-claim" aria-labelledby="pp-claim-h"><div><h2 id="pp-claim-h">Is this your profile?</h2><p>Claim it to add your photo, portfolio, services and prices, and see how many people view and book you. Claiming is free; Tovara Professional is $20/month after a 30-day free trial. Applicable taxes may be added.</p></div><a class="btn secondary" href="/pro/${Number(pro.id)}/claim" rel="nofollow">Claim this profile</a></section>`;
}

const { setupAllowsPublic } = require('./subscription');
function ownerPanel(pro, data, shareUrl) {
  const counts = { photos: data.portfolio.length, services: data.services.length, pricedServices: data.services.filter((s) => Number(s.price) > 0).length, featured: data.portfolio.some((p) => p.is_featured) };
  const c = completion(pro, counts);
  const next = c.next.slice(0, 3);
  return `<aside class="pp-owner" aria-label="Your profile tools">
    <div class="pp-owner-top"><div><strong>${pro.onboarding_completed ? 'This is your public profile' : setupAllowsPublic(pro) ? 'Your listing is public. Finish setup to complete it' : 'Private draft — only you can see this'}</strong><span>Profile ${c.percent}% complete</span></div><div class="pp-meter" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${c.percent}" aria-label="Profile completeness"><b style="width:${c.percent}%"></b></div></div>
    ${next.length ? `<ol class="pp-owner-next">${next.map((s) => `<li><a href="${s.href}"><strong>${escapeHtml(s.label)}</strong><span>${escapeHtml(s.why)}${s.detail ? ' · ' + escapeHtml(s.detail) : ''}</span></a></li>`).join('')}</ol>` : '<p class="pp-owner-done">Your profile is complete. Share it to get more bookings.</p>'}
    <div class="pp-owner-actions"><a class="btn secondary" href="/dashboard/pro/profile">Edit profile</a><a class="btn secondary" href="/dashboard/pro/portfolio">Manage photos</a>${pro.onboarding_completed ? `<button type="button" class="btn" hidden data-share data-share-url="${escapeHtml(shareUrl)}" data-share-title="${escapeHtml(pro.business_name)} on Tovara">Share my link</button>` : '<a class="btn" href="/dashboard/pro/onboarding?step=review">Review &amp; publish</a>'}</div>
    ${pro.onboarding_completed ? `<p class="pp-owner-link">Your link: <a href="${escapeHtml(shareUrl)}">${escapeHtml(shareUrl.replace(/^https?:\/\//, ''))}</a></p>` : ''}
  </aside>`;
}

function render(ctx, pro, { isOwn }) {
  const data = load(pro);
  const { categories, services, portfolio, reviews, slots, business, related } = data;
  const bookingUrl = directBookingUrl(pro.booking_url);
  const source = String(ctx.query.source || '').replace(/[^A-Za-z0-9._-]/g, '').slice(0, 80);
  const bookingHref = `/book/${Number(pro.id)}${source ? '?source=' + encodeURIComponent(source) : ''}`;
  const websiteUrl = safeExternalUrl(pro.website_url);
  const shareUrl = siteOrigin(ctx) + profilePath(pro);
  const featured = portfolio.find((p) => p.is_featured) || null;
  const headshot = safeImageUrl(pro.profile_photo_url);
  const rating = avgRating(reviews);
  const saved = isOwn ? false : favoriteIds(ctx, [pro]).has(Number(pro.id));
  const following = isOwn ? false : followIds(ctx, [pro]).has(Number(pro.id));
  const favorite = isOwn ? '' : favoriteControl(pro, ctx, saved);
  const follow = isOwn || pro.user_id == null ? '' : followControl(pro, ctx, following);
  const trades = categories.map(slugCategory);
  const workplaceLine = pro.workplace_name && pro.workplace_name !== pro.business_name
    ? (business ? `<a href="/shop/${Number(business.id)}">${escapeHtml(pro.workplace_name)}</a>` : escapeHtml(pro.workplace_name)) : '';
  const placeLine = [pro.city, pro.state].filter(Boolean).join(', ');
  const platform = bookingUrl ? identifyBookingPlatform(bookingUrl) : null;
  const chips = [
    rating != null ? `<a class="pp-chip" href="#reviews"><span class="pp-stars">★</span> ${rating.toFixed(1)} <span>(${reviews.length})</span></a>` : '',
    Number(pro.years_experience) > 0 ? `<span class="pp-chip">${Number(pro.years_experience)} yrs experience</span>` : '',
    services.length ? `<a class="pp-chip" href="#services">From ${money(Math.min(...services.map((s) => Number(s.price) || Infinity).filter(Number.isFinite)) || 0)}</a>` : '',
    platform ? `<span class="pp-chip">Books on ${escapeHtml(platform.name)}</span>` : '',
  ].filter((c) => c && !c.includes('From $0'));
  const opening = slots.length ? `<div class="pp-opening"><div><strong>${slots.length === 1 ? 'An appointment opened up today' : slots.length + ' openings today'}</strong><div class="pp-opening-times">${slots.map((t) => `<span>${escapeHtml(t)}</span>`).join('')}</div><p>Posted by this professional today. Confirm availability when you book.</p></div>${bookingUrl && !isOwn ? `<a class="btn" href="/book/${Number(pro.id)}?source=profile-opening" rel="nofollow">Book an opening</a>` : ''}</div>` : '';
  const updates = pro.user_id != null ? publicUpdates(pro.id) : [];
  const primary = bookingBlock(pro, { bookingUrl, bookingHref, isOwn, websiteUrl });
  const pending = pro.claim_status === 'claim_pending' && !isOwn ? '<p class="pp-pending">Tovara is verifying who manages this profile.</p>' : '';
  const sticky = !isOwn && (bookingUrl || websiteUrl);

  const body = `<div class="pp${sticky ? ' has-sticky' : ''}" data-profile>
  ${isOwn ? ownerPanel(pro, data, shareUrl) : ''}
  ${featured ? `<div class="pp-cover"><img src="${escapeHtml(featured.src)}" alt="" fetchpriority="high" decoding="async" onerror="this.parentNode.remove()" /></div>` : ''}
  <div class="pp-layout${featured ? ' has-cover' : ''}">
    <div class="pp-main">
      <header class="pp-hero${headshot ? ' has-photo' : ''}">
        ${headshot ? `<img class="pp-headshot" src="${escapeHtml(headshot)}" alt="${escapeHtml(pro.business_name)}" width="112" height="112" decoding="async" onerror="this.remove()" />` : ''}
        <div class="pp-id">
          ${trades.length ? `<p class="pp-trades">${escapeHtml(trades.join(' · '))}</p>` : ''}
          <h1>${escapeHtml(pro.business_name)}</h1>
          ${pro.professional_handle ? `<p class="pp-handle">@${escapeHtml(pro.professional_handle)}</p>` : ''}
          <p class="pp-where">${workplaceLine ? `${workplaceLine} <span aria-hidden="true">·</span> ` : ''}${escapeHtml(placeLine)}</p>
          ${badges(pro) ? `<div class="pp-badges">${badges(pro)}</div>` : ''}
        </div>
      </header>
      ${chips.length ? `<div class="pp-chips">${chips.join('')}</div>` : ''}
      ${opening}
      <div class="pp-actions-inline">${primary}<div class="pp-secondary">${favorite}${shareButton(pro, shareUrl)}</div>${follow && !updates.length ? `<div class="pp-follow">${follow}</div>` : ''}${pending}</div>
      ${portfolioSection(portfolio, pro)}
      ${servicesSection(services, { bookingUrl, bookingHref, isOwn })}
      ${aboutSection(pro, categories)}
      ${reviewsSection(reviews)}
      ${updates.length ? `<section class="pp-section" aria-labelledby="pp-updates-h"><div class="pp-section-head"><h2 id="pp-updates-h">Latest updates</h2>${follow}</div>${updates.map((u) => renderUpdate(u)).join('')}</section>` : ''}
      ${locationSection(pro, business)}
      ${socialSection(pro)}
      ${isOwn ? '' : claimSection(pro)}
      ${relatedSection(related, pro, categories)}
      ${isOwn ? '' : `<p class="pp-report"><a href="/report?type=pro&amp;id=${Number(pro.id)}" rel="nofollow">Report this listing</a></p>`}
    </div>
    <aside class="pp-side" aria-label="Book ${escapeHtml(pro.business_name)}">
      <div class="pp-card">
        <strong class="pp-card-name">${escapeHtml(pro.business_name)}</strong>
        ${trades.length ? `<span class="pp-card-trade">${escapeHtml(trades.join(' · '))}</span>` : ''}
        ${primary}
        <div class="pp-secondary">${favorite}${shareButton(pro, shareUrl)}</div>
        ${follow && !updates.length ? `<div class="pp-follow">${follow}</div>` : ''}
        ${pending}
        ${!isOwn && pro.claim_status === 'unclaimed' ? `<p class="pp-card-claim">Is this you? <a href="/pro/${Number(pro.id)}/claim" rel="nofollow">Claim this profile</a></p>` : ''}
      </div>
    </aside>
  </div>
  ${sticky ? `<div class="pp-sticky" role="region" aria-label="Book ${escapeHtml(pro.business_name)}"><div class="pp-sticky-id"><strong>${escapeHtml(pro.business_name)}</strong><span>${escapeHtml(trades[0] || placeLine)}</span></div>${favorite ? `<div class="pp-sticky-fav">${favorite}</div>` : ''}${bookingBlock(pro, { bookingUrl, bookingHref, isOwn, websiteUrl, compact: true })}</div>` : ''}
  ${portfolio.length ? `<dialog class="pp-lightbox" aria-label="Photos of ${escapeHtml(pro.business_name)}’s work" data-lightbox>
    <div class="pp-lb-bar"><span class="pp-lb-count" aria-live="polite"></span><button type="button" class="pp-lb-close" data-lb-close aria-label="Close">${ICON.close}</button></div>
    <figure class="pp-lb-stage"><img alt="" data-lb-img /><figcaption data-lb-caption></figcaption></figure>
    ${portfolio.length > 1 ? `<button type="button" class="pp-lb-nav pp-lb-prev" data-lb-prev aria-label="Previous photo">${ICON.prev}</button><button type="button" class="pp-lb-nav pp-lb-next" data-lb-next aria-label="Next photo">${ICON.next}</button>` : ''}
  </dialog>` : ''}
  <div class="pp-toast" role="status" aria-live="polite" hidden data-toast></div>
</div>
<script src="/profile.js?v=2" defer></script>`;
  return { body, data, bookingUrl, shareUrl, headshot, featured };
}

module.exports = { visibleSql, render, loadPro, load, profilePath, safeImageUrl, directBookingUrl, siteOrigin, slugify, duration, firstNameInitial };
